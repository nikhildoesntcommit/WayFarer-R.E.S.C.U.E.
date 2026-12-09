/**
 * SCAN-01, SCAN-03, SCAN-21. A raw recording of a room scan: every frame's camera position and what it measured, before
 * any reconstruction. Replayed through the current code it gives the plan this version would draw from that scan, so a
 * set of field recordings becomes a regression test, and the depth noise of a real phone can be measured from them.
 * It holds no picture: depths at a 28 x 21 grid of points, and hit points.
 *
 * File format, version 1: JSON with the frames packed as little-endian float32 numbers, deflated and base64-encoded.
 * Per frame: t, cx, cy, cz, kind (0 = nothing, 1 = depth, 2 = hits); depth: 16 view, 16 projection, then the grid;
 * hits: their count, then x y z for each.
 */
import { buildScannedPlan } from '../planBuilder';
import { Ingest } from '../room/evidence';
import { reconstructRoom } from '../room/reconstruct';
import { DEPTH_GRID, ingestFrame, type ScanFrame } from '../room/xr';
import { serializeEvidence } from '../room/evidenceFile';
import { deflate, inflate } from '../../report/pdf/font';
import type { Plan } from '../../types';

export const RECORDING_FORMAT = 'wayfarer-scan-recording';

export interface ScanRecording {
  format: typeof RECORDING_FORMAT;
  version: 1;
  /** app version that recorded it */
  app: string;
  method: string;
  /** the browser's own description, e.g. "Android phone, Chrome 131" */
  device: string;
  /** whatever the person typed for the phone (exact model) */
  phone?: string;
  startedAt: string;
  grid: { cols: number; rows: number };
  frames: ScanFrame[];
}

/** The light estimates, once a second at most, kept beside the frames as [t, light] pairs (still version 1). */
function lightTrack(frames: ScanFrame[]): [number, number][] {
  const out: [number, number][] = [];
  for (const f of frames) if (f.light !== undefined && (!out.length || f.t - out[out.length - 1]![0] >= 1000)) out.push([f.t, Math.round(f.light * 1e4) / 1e4]);
  return out;
}

const toB64 = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = (s: string): Uint8Array => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function encodeRecording(r: ScanRecording): Promise<string> {
  const { cols, rows } = r.grid;
  let n = 0;
  for (const f of r.frames) n += 5 + (f.depth ? 32 + cols * rows : f.hits ? 1 + f.hits.length : 0);
  const a = new Float32Array(n);
  let i = 0;
  for (const f of r.frames) {
    a[i++] = f.t; a[i++] = f.cam[0]; a[i++] = f.cam[1]; a[i++] = f.cam[2];
    if (f.depth && f.M && f.P) {
      a[i++] = 1;
      for (let k = 0; k < 16; k++) a[i++] = f.M[k]!;
      for (let k = 0; k < 16; k++) a[i++] = f.P[k]!;
      a.set(f.depth, i); i += cols * rows;
    } else if (f.hits) {
      a[i++] = 2; a[i++] = f.hits.length / 3;
      for (const v of f.hits) a[i++] = v;
    } else a[i++] = 0;
  }
  const bytes = new Uint8Array(a.buffer); // float32 is little-endian on every platform the app runs on
  const { frames: _frames, ...head } = r;
  void _frames;
  const light = lightTrack(r.frames);
  return JSON.stringify({ ...head, frameCount: r.frames.length, ...(light.length ? { light } : {}), data: toB64(await deflate(bytes)) });
}

export class RecordingFormatError extends Error {}

export async function decodeRecording(text: string): Promise<ScanRecording> {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { throw new RecordingFormatError('This is not a scan recording (it is not JSON).'); }
  if (o.format !== RECORDING_FORMAT) throw new RecordingFormatError('This is not a scan recording.');
  if (o.version !== 1) throw new RecordingFormatError(`Scan recording version ${String(o.version)} is newer than this app understands.`);
  const grid = o.grid as { cols: number; rows: number };
  const raw = await inflate(fromB64(String(o.data)));
  const a = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const frames: ScanFrame[] = [];
  let i = 0;
  while (i < a.length) {
    const f: ScanFrame = { t: a[i++]!, cam: [a[i++]!, a[i++]!, a[i++]!] };
    const kind = a[i++]!;
    if (kind === 1) {
      f.M = Array.from(a.subarray(i, i + 16)); i += 16;
      f.P = Array.from(a.subarray(i, i + 16)); i += 16;
      f.depth = a.slice(i, i + grid.cols * grid.rows); i += grid.cols * grid.rows;
    } else if (kind === 2) {
      const n = a[i++]!;
      f.hits = Array.from(a.subarray(i, i + 3 * n)); i += 3 * n;
    }
    frames.push(f);
  }
  if (frames.length !== o.frameCount) throw new RecordingFormatError('The scan recording is damaged (frames missing).');
  if (Array.isArray(o.light)) {
    // back onto the frames they were taken from (times are stored as float32 in the frames: match to within 1 ms)
    let k = 0;
    for (const [t, v] of o.light as [number, number][]) {
      while (k < frames.length && frames[k]!.t < t - 1) k++;
      if (k < frames.length && Math.abs(frames[k]!.t - t) <= 1) frames[k]!.light = v;
    }
  }
  return { format: RECORDING_FORMAT, version: 1, app: String(o.app), method: String(o.method), device: String(o.device), phone: o.phone === undefined ? undefined : String(o.phone), startedAt: String(o.startedAt), grid, frames };
}

/**
 * The plan this version of the app draws from a recording, choosing what the review screen offers by default (corners
 * squared, every doorway kept, furniture kept): what a scan gives when nothing is corrected, as the field protocol asks.
 */
export function replayRecording(r: ScanRecording): { ok: true; plan: Plan } | { ok: false; problem: string } {
  if (r.grid.cols !== DEPTH_GRID.cols || r.grid.rows !== DEPTH_GRID.rows) return { ok: false, problem: `Recorded with a ${r.grid.cols} x ${r.grid.rows} depth grid; this version reads ${DEPTH_GRID.cols} x ${DEPTH_GRID.rows}.` };
  const ingest = new Ingest(1200);
  for (const f of r.frames) ingestFrame(f, ingest);
  ingest.settleFloor();
  const result = reconstructRoom(ingest.evidence, { squareUp: true });
  if (!result.ok) return { ok: false, problem: result.problem ?? 'The room could not be reconstructed from this recording.' };
  const sensor = r.frames.some((f) => f.depth) ? 'depth' : 'rays';
  const plan = buildScannedPlan(result, { doors: result.openings.map(() => true), furniture: true, method: r.method, name: 'Replayed scan', sensor, samples: ingest.evidence.samples, evidence: serializeEvidence(ingest.evidence) });
  return { ok: true, plan };
}
