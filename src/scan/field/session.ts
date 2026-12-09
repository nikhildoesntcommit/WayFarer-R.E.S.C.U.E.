/**
 * SCAN-01. What a field session produces, turned into results: a room's reference sheet, the scans made in it (plan
 * files from any scan method, or raw recordings of the walk-round AR scan), each compared with the sheet, and the
 * tables of `docs/scan/field-results.md`. The field page of the app and `npm run field:results` both use this, so the
 * numbers on the phone and in the repository are computed the same way.
 */
import { parsePlanFile } from '../../model/load';
import type { Plan, ScanInfo } from '../../types';
import { innerOutline } from '../planBuilder';
import { compareScan, judge, referenceOutline, REFERENCE_FORMAT, TARGETS, type Comparison, type FieldReference, type ScannedRoom, type TargetClass, type Verdict } from './compare';
import { decodeRecording, RECORDING_FORMAT, replayRecording } from './recording';

export class FieldFileError extends Error {}

const num = (v: unknown, what: string, min: number, max: number): number => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) throw new FieldFileError(`${what} must be a number from ${min} to ${max}.`);
  return v;
};

/** A reference sheet from its file, checked. */
export function parseReference(text: string): FieldReference {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text) as Record<string, unknown>; } catch { throw new FieldFileError('This reference sheet is not readable (it is not JSON).'); }
  if (o.format !== REFERENCE_FORMAT) throw new FieldFileError('This is not a room reference sheet.');
  if (o.version !== 1) throw new FieldFileError(`Reference sheet version ${String(o.version)} is newer than this app understands.`);
  if (typeof o.room !== 'string' || !o.room.trim()) throw new FieldFileError('The reference sheet does not name its room.');
  if (!Array.isArray(o.walls) || o.walls.length < 3 || o.walls.length > 60) throw new FieldFileError('A room needs from 3 to 60 walls.');
  const n = o.walls.length;
  const walls = (o.walls as Record<string, unknown>[]).map((w, i) => ({
    lengthM: num(w.lengthM, `Wall ${i + 1}'s length`, 0.05, 500),
    ...(w.cornerDeg === undefined ? {} : { cornerDeg: num(w.cornerDeg, `The angle at the end of wall ${i + 1}`, 1, 359) }),
  }));
  const diagonals = Array.isArray(o.diagonals) ? (o.diagonals as Record<string, unknown>[]).map((d, i) => ({ from: num(d.from, `Diagonal ${i + 1}'s first corner`, 0, n - 1), to: num(d.to, `Diagonal ${i + 1}'s second corner`, 0, n - 1), lengthM: num(d.lengthM, `Diagonal ${i + 1}`, 0.05, 1000) })) : undefined;
  const doors = Array.isArray(o.doors) ? (o.doors as Record<string, unknown>[]).map((d, i) => {
    const wall = num(d.wall, `Door ${i + 1}'s wall`, 0, n - 1);
    const widthM = num(d.widthM, `Door ${i + 1}'s width`, 0.3, 20);
    const fromCornerM = num(d.fromCornerM, `Door ${i + 1}'s distance from the corner`, 0, walls[wall]!.lengthM);
    if (fromCornerM + widthM > walls[wall]!.lengthM + 0.01) throw new FieldFileError(`Door ${i + 1} does not fit on its wall.`);
    return { wall, fromCornerM, widthM };
  }) : undefined;
  const ceilingM = Array.isArray(o.ceilingM) ? o.ceilingM.map((c, i) => num(c, `Ceiling reading ${i + 1}`, 1.5, 40)) : undefined;
  return { format: REFERENCE_FORMAT, version: 1, room: o.room.trim(), walls, ...(diagonals ? { diagonals } : {}), ...(doors ? { doors } : {}), ...(ceilingM ? { ceilingM } : {}), ...(typeof o.notes === 'string' ? { notes: o.notes } : {}) };
}

/** The target a scan is held to, from what measured it. */
export function targetClassOf(sensor: ScanInfo['sensor'] | 'lidar' | undefined): TargetClass {
  if (sensor === 'lidar') return 'lidar';
  return sensor === 'depth' || sensor === 'rays' || sensor === 'simulated' ? 'depth' : 'no-ar';
}

export interface FieldScan {
  file: string;
  /** the scan method as the scan menu names it */
  method: string;
  sensor?: ScanInfo['sensor'];
  device?: string;
  /** the phone's model, from a recording or from the file name room-method-phone-repeat */
  phone: string;
  cls: TargetClass;
  /** a raw recording replayed by this version, rather than a plan saved at the time */
  replayed: boolean;
  calibrated: boolean;
  scanned?: ScannedRoom;
  problem?: string;
}

/** The scanned room in a plan file, as the scan left it. */
export function scannedFromPlan(plan: Plan): ScannedRoom {
  return {
    outline: innerOutline(plan),
    doors: plan.doors.map((d) => ({ a: d.startWorld, b: d.endWorld })),
    inferredWalls: (plan.scanInfo?.inferredWalls ?? []).map((w) => w - 1),
  };
}

const phoneFromName = (file: string): string => {
  const parts = file.replace(/^.*\//, '').replace(/(\.wfscan)?\.json$/i, '').split('-');
  return parts.length >= 4 ? parts[parts.length - 2]! : '';
};

/** One file a field session produced: a plan file or a raw recording. */
export async function readScanFile(file: string, text: string): Promise<FieldScan> {
  let head: { format?: unknown } = {};
  try { head = JSON.parse(text) as { format?: unknown }; } catch { /* reported below by the plan reader */ }
  if (head.format === RECORDING_FORMAT) {
    const rec = await decodeRecording(text);
    const sensor: ScanInfo['sensor'] = rec.frames.some((f) => f.depth) ? 'depth' : 'rays';
    const base = { file, method: rec.method, sensor, device: rec.device, phone: rec.phone || phoneFromName(file), cls: targetClassOf(sensor), replayed: true, calibrated: false };
    const r = replayRecording(rec);
    return r.ok ? { ...base, scanned: scannedFromPlan(r.plan) } : { ...base, problem: r.problem };
  }
  const plan = parsePlanFile(text).plan;
  const info = plan.scanInfo;
  const base = { file, method: info?.method ?? 'Drawn by hand', sensor: info?.sensor, device: info?.device, phone: phoneFromName(file), cls: targetClassOf(info?.sensor), replayed: false, calibrated: !!info?.calibration };
  if (!info) return { ...base, problem: 'This plan was not made by a scan.' };
  return { ...base, scanned: scannedFromPlan(plan) };
}

export interface FieldRow { room: string; scan: FieldScan; comparison?: Comparison; verdict?: Verdict }

export function compareAll(reference: FieldReference, scans: FieldScan[]): FieldRow[] {
  return scans.map((scan) => {
    if (!scan.scanned) return { room: reference.room, scan };
    const comparison = compareScan(scan.scanned, reference);
    return { room: reference.room, scan, comparison, verdict: judge(comparison, scan.cls) };
  });
}

// ---- tables ----------------------------------------------------------------------------------------------------------

/** nearest-rank percentile of |values| */
const pct = (v: number[], p: number): number => {
  if (!v.length) return NaN;
  const s = v.map(Math.abs).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!;
};
const cm = (m: number) => (Number.isFinite(m) ? `${(m * 100).toFixed(1)} cm` : '–');
const pc = (r: number) => (Number.isFinite(r) ? `${(r * 100).toFixed(1)} %` : '–');
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export interface GroupSummary {
  room: string; method: string; phone: string; cls: TargetClass; mode: string; repeats: number; failedToRead: number;
  lengthMedianM: number; length95M: number; lengthMedianRel: number; length95Rel: number;
  areaMedianRel: number; areaWorstRel: number; doorsFound: number; doorsTotal: number; inventedDoors: number; met: number;
}

export function summarise(rows: FieldRow[]): GroupSummary[] {
  const groups = new Map<string, FieldRow[]>();
  for (const r of rows) {
    const k = [r.room, r.scan.method, r.scan.phone || r.scan.device || '?', r.scan.cls, r.scan.sensor ?? ''].join('\u0000');
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((g) => {
    const ok = g.filter((r) => r.comparison);
    const walls = ok.flatMap((r) => r.comparison!.walls);
    const areas = ok.map((r) => r.comparison!.area.relative);
    const s = g[0]!.scan;
    return {
      room: g[0]!.room, method: s.method, phone: s.phone || s.device || '?', cls: s.cls, mode: s.sensor ?? '', repeats: g.length, failedToRead: g.length - ok.length,
      lengthMedianM: pct(walls.map((w) => w.errorM), 0.5), length95M: pct(walls.map((w) => w.errorM), 0.95),
      lengthMedianRel: pct(walls.map((w) => w.relative), 0.5), length95Rel: pct(walls.map((w) => w.relative), 0.95),
      areaMedianRel: pct(areas, 0.5), areaWorstRel: pct(areas, 1),
      doorsFound: ok.reduce((n, r) => n + r.comparison!.doors.found.length, 0),
      doorsTotal: ok.reduce((n, r) => n + r.comparison!.doors.found.length + r.comparison!.doors.missed.length, 0),
      inventedDoors: ok.reduce((n, r) => n + r.comparison!.doors.invented, 0),
      met: g.filter((r) => r.verdict?.met).length,
    };
  }).sort((a, b) => a.cls.localeCompare(b.cls) || a.room.localeCompare(b.room) || a.method.localeCompare(b.method) || a.phone.localeCompare(b.phone));
}

/** The results document: reference checks, one table per kind of target, and every scan. */
export function resultsMarkdown(references: FieldReference[], rows: FieldRow[], o: { appVersion: string; generatedBy: string }): string {
  const out: string[] = ['# Field results of the room scan', ''];
  out.push(`Generated by \`${o.generatedBy}\` with WayFarer ${o.appVersion} from the reference sheets, plan files and recordings in \`docs/scan/field/\` (see \`field-protocol.md\`). Do not edit by hand: change the data or the code and generate it again. Recordings are replayed through this version's reconstruction; plan files are compared as they were saved.`, '');
  if (!rows.length) {
    out.push('**No field measurement has been made yet.** The protocol needs real phones, a laser distance meter and five rooms, which is work only the project owner can do. Until there are results here:', '');
    out.push('- every accuracy figure for scanning in this repository comes from a simulated depth camera with an assumed noise model;');
    out.push('- the app says so on the scan screens and in Help;');
    out.push('- SCAN-03 (re-tuning on real data), SCAN-17 (measuring the older methods), SCAN-19 (retiring methods that miss the target), SCAN-20 (per-device accuracy tables) and SCAN-21 (re-fitting the simulator) cannot be completed.', '');
  }
  out.push('## Reference sheets', '', 'How well the hand measurements agree with themselves: the outline built from the walls and corner angles should close, and should give the measured diagonals.', '');
  out.push('| Room | Walls | Closure gap | Worst diagonal disagreement | Area from the measurements |', '|---|---|---|---|---|');
  for (const ref of references) {
    const o2 = referenceOutline(ref);
    const c = compareScan({ outline: o2.corners, doors: [] }, ref);
    const diag = c.reference.diagonals.length ? cm(Math.max(...c.reference.diagonals.map((d) => Math.abs(d.fromWallsM - d.measuredM)))) : 'none measured';
    out.push(`| ${cell(ref.room)} | ${ref.walls.length} | ${cm(o2.closureM)} | ${diag} | ${c.reference.areaM2.toFixed(2)} m² |`);
  }
  if (!references.length) out.push('| | | | | |');
  out.push('');
  for (const cls of ['depth', 'no-ar', 'lidar'] as TargetClass[]) {
    const T = TARGETS[cls];
    const g = summarise(rows).filter((s) => s.cls === cls);
    out.push(`## ${T.label}`, '');
    out.push(`Target: ${cls === 'lidar' ? '95 % of' : 'all'} wall lengths within ${T.lengthAbsM ? `the larger of ${(T.lengthAbsM * 100).toFixed(0)} cm or ` : ''}${(T.lengthRel * 100).toFixed(1).replace(/\.0$/, '')} %; area within ${(T.area * 100).toFixed(0)} %${T.doorsFound ? `; at least ${(T.doorsFound * 100).toFixed(0)} % of doors found` : ''}${T.doorWidthM ? `, widths within ${(T.doorWidthM * 100).toFixed(0)} cm` : ''}.`, '');
    out.push('| Room | Method | Phone | Mode | Repeats | Length error, median / 95th percentile | Area error, median / worst | Doors found | Invented doors | Repeats meeting the target |', '|---|---|---|---|---|---|---|---|---|---|');
    for (const s of g) out.push(`| ${cell(s.room)} | ${cell(s.method)} | ${cell(s.phone)} | ${s.mode} | ${s.repeats}${s.failedToRead ? ` (${s.failedToRead} gave no room)` : ''} | ${cm(s.lengthMedianM)} / ${cm(s.length95M)} (${pc(s.lengthMedianRel)} / ${pc(s.length95Rel)}) | ${pc(s.areaMedianRel)} / ${pc(s.areaWorstRel)} | ${s.doorsTotal ? `${s.doorsFound} of ${s.doorsTotal}` : '–'} | ${s.inventedDoors} | ${s.met} of ${s.repeats} |`);
    if (!g.length) out.push('| | | | | | | | | | |');
    out.push('');
  }
  out.push('## Every scan', '');
  out.push('| File | Room | Walls within tolerance | Missing walls | Corner fit (RMS) | Area error | Doors | Ceiling | Target | Why not |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const c = r.comparison;
    const v = r.verdict;
    if (!c || !v) { out.push(`| ${cell(r.scan.file)} | ${cell(r.room)} | – | – | – | – | – | – | not met | ${cell(r.scan.problem ?? 'no room')} |`); continue; }
    out.push(`| ${cell(r.scan.file)}${r.scan.replayed ? ' (replayed)' : ''} | ${cell(r.room)} | ${v.lengths.within} of ${v.lengths.total} | ${c.missingWalls.join(', ') || '–'} | ${cm(c.fit.rmsM)} | ${pc(c.area.relative)} | ${c.doors.found.length} found, ${c.doors.missed.length} missed, ${c.doors.invented} invented | ${c.ceiling ? cm(c.ceiling.errorM) : '–'} | ${v.met ? 'met' : 'not met'} | ${cell(v.reasons.join('; ') || '–')} |`);
  }
  if (!rows.length) out.push('| | | | | | | | | | |');
  out.push('');
  return out.join('\n');
}
