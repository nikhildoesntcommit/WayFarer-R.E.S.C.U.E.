/**
 * SCAN-02. A room scan's evidence, kept with the plan, so that the room can be rebuilt later from what was actually
 * measured (after the reconstruction improves, or to check a plan against its scan). It holds only the aggregated
 * evidence grids (where walls, low surfaces, floor and empty space were seen, and the route the phone took), never a
 * picture: see `CameraPrivacy.tsx`.
 *
 * Text format, version 1 (JSON): grids as flat number arrays of cell indices and values, rounded to a tenth of a
 * millimetre or a ten-thousandth of a weight, which changes no reconstructed corner by more than a millimetre.
 */
import { cellKey, EV, Evidence, keyX, keyY } from './evidence';

export const EVIDENCE_FORMAT = 'wayfarer-scan-evidence';
export const EVIDENCE_VERSION = 1;

interface EvidenceFileV1 {
  format: typeof EVIDENCE_FORMAT;
  version: 1;
  cellM: number;
  freeCellM: number;
  samples: number;
  /** [ix, iy, weight, mean x, mean y, ...] */
  wall: number[];
  /** the same, above door height (absent in evidence stored before 4.5.0) */
  high?: number[];
  /** [ix, iy, weight, ...] */
  low: number[];
  floor: number[];
  free: number[];
  /** [x, y, ...] */
  path: number[];
}

export class EvidenceFormatError extends Error {}

const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

export function serializeEvidence(ev: Evidence): string {
  const counts = (m: Map<number, number>): number[] => [...m].flatMap(([k, v]) => [keyX(k), keyY(k), r4(v)]);
  const cells = (m: Evidence['wall']): number[] => [...m].flatMap(([k, c]) => [keyX(k), keyY(k), r4(c.n), r4(c.sx / c.n), r4(c.sy / c.n)]);
  const file: EvidenceFileV1 = {
    format: EVIDENCE_FORMAT,
    version: EVIDENCE_VERSION,
    cellM: EV.cellM,
    freeCellM: EV.freeCellM,
    samples: ev.samples,
    wall: cells(ev.wall),
    high: cells(ev.high),
    low: counts(ev.low),
    floor: counts(ev.floor),
    free: counts(ev.free),
    path: ev.path.flatMap((p) => [r4(p.x), r4(p.y)]),
  };
  return JSON.stringify(file);
}

const isNums = (a: unknown, stride: number): a is number[] => Array.isArray(a) && a.length % stride === 0 && a.every((v) => typeof v === 'number' && Number.isFinite(v));

/** Evidence back from its text. Anything malformed is refused with a reason, never half-read. */
export function parseEvidence(text: string): Evidence {
  let raw: Partial<EvidenceFileV1>;
  try {
    raw = JSON.parse(text) as Partial<EvidenceFileV1>;
  } catch {
    throw new EvidenceFormatError('The stored scan evidence is not readable.');
  }
  if (raw.format !== EVIDENCE_FORMAT) throw new EvidenceFormatError('This is not scan evidence.');
  if (typeof raw.version !== 'number' || raw.version > EVIDENCE_VERSION) throw new EvidenceFormatError('The scan evidence was stored by a newer version of the app. Update the app to reprocess it.');
  // the grid is part of the evidence: a scan binned on another grid cannot be read into this one without loss
  if (raw.cellM !== EV.cellM || raw.freeCellM !== EV.freeCellM) throw new EvidenceFormatError(`The scan evidence uses a ${raw.cellM} m grid; this version of the app reads ${EV.cellM} m.`);
  if (!isNums(raw.wall, 5) || (raw.high !== undefined && !isNums(raw.high, 5)) || !isNums(raw.low, 3) || !isNums(raw.floor, 3) || !isNums(raw.free, 3) || !isNums(raw.path, 2) || typeof raw.samples !== 'number') {
    throw new EvidenceFormatError('The stored scan evidence is damaged.');
  }
  const ev = new Evidence();
  ev.samples = raw.samples;
  const fillCells = (m: Evidence['wall'], w: number[]) => {
    for (let i = 0; i < w.length; i += 5) {
      const [ix, iy, n, mx, my] = [w[i]!, w[i + 1]!, w[i + 2]!, w[i + 3]!, w[i + 4]!];
      m.set(cellKey(ix, iy), { n, sx: mx * n, sy: my * n });
      ev.minX = Math.min(ev.minX, mx); ev.maxX = Math.max(ev.maxX, mx);
      ev.minY = Math.min(ev.minY, my); ev.maxY = Math.max(ev.maxY, my);
    }
  };
  fillCells(ev.wall, raw.wall);
  fillCells(ev.high, raw.high ?? []);
  const fill = (m: Map<number, number>, a: number[], bounds: boolean) => {
    for (let i = 0; i < a.length; i += 3) {
      m.set(cellKey(a[i]!, a[i + 1]!), a[i + 2]!);
      if (bounds) {
        const x = (a[i]! + 0.5) * EV.cellM, y = (a[i + 1]! + 0.5) * EV.cellM;
        ev.minX = Math.min(ev.minX, x); ev.maxX = Math.max(ev.maxX, x);
        ev.minY = Math.min(ev.minY, y); ev.maxY = Math.max(ev.maxY, y);
      }
    }
  };
  fill(ev.low, raw.low, true);
  fill(ev.floor, raw.floor, true);
  fill(ev.free, raw.free, false);
  for (let i = 0; i < raw.path.length; i += 2) ev.path.push({ x: raw.path[i]!, y: raw.path[i + 1]! });
  return ev;
}
