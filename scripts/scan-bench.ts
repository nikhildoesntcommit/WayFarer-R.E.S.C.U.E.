/**
 * SCAN-03, SCAN-05. How accurate the room scan is on simulated rooms, measured the way the field protocol measures real
 * ones: each room is walked by the simulated phone with several seeds and two noise levels, reconstructed, turned into a
 * plan exactly as the app does, and compared with the room's true measurements (src/scan/field/compare.ts).
 * These are simulated rooms with an assumed noise model: they show whether a change to the scanner helps or hurts, not
 * how accurate a real phone is (that is SCAN-01).
 *
 * usage: npm run scan:bench [-- --write] [-- --room=classroom] [-- --seeds=3]
 */
import { writeFileSync } from 'node:fs';
import { compareScan, judge, REFERENCE_FORMAT, type Comparison, type FieldReference } from '../src/scan/field/compare';
import { scannedFromPlan } from '../src/scan/field/session';
import { buildScannedPlan } from '../src/scan/planBuilder';
import { Ingest } from '../src/scan/room/evidence';
import { guide } from '../src/scan/room/guide';
import { reconstructRoom } from '../src/scan/room/reconstruct';
import { practiceRoom, rect, simulateAlong, simulateLook, simulateScan, simulateTurn, type SimRoom } from '../src/scan/room/simulate';
import type { WorldPolygon } from '../src/types';

const arg = (k: string) => process.argv.find((a) => a.startsWith(`--${k}`))?.split('=')[1] ?? (process.argv.includes(`--${k}`) ? '' : undefined);
const SEEDS = Number(arg('seeds') ?? 5);
const NOISES = [0.004, 0.008];

const box = (x0: number, y0: number, x1: number, y1: number, h: number) => ({ x0, y0, x1, y1, h });
const turn = (p: WorldPolygon, deg: number): WorldPolygon => { const a = (deg * Math.PI) / 180; return p.map((q) => ({ x: q.x * Math.cos(a) - q.y * Math.sin(a), y: q.x * Math.sin(a) + q.y * Math.cos(a) })); };

/** The benchmark rooms: what a school or office scan meets. */
export const BENCH_ROOMS: { id: string; label: string; room: SimRoom; inset?: number }[] = [
  { id: 'small', label: 'Small room 3.5 x 3 m, one door near a corner (walked 0.7 m from the walls)', inset: 0.7, room: { polygon: rect(3.5, 3), wallHeightM: 2.6, doors: [{ edge: 0, from: 0.3, to: 1.15 }], boxes: [box(2.4, 2.2, 3.4, 2.9, 0.75)] } },
  { id: 'practice', label: 'Practice L-shaped classroom 9 x 7 m', room: practiceRoom() },
  {
    id: 'classroom', label: 'Classroom 8 x 6 m, 12 desks, cupboards against two walls, two doors',
    room: {
      polygon: rect(8, 6), wallHeightM: 3.0,
      doors: [{ edge: 0, from: 0.6, to: 1.6 }, { edge: 0, from: 6.4, to: 7.4 }],
      boxes: [
        ...[1.6, 3.4, 5.2].flatMap((x) => [1.6, 2.6, 3.6, 4.6].map((y) => box(x, y, x + 1.2, y + 0.5, 0.75))),
        box(0.05, 1.5, 0.6, 4.5, 2.0), // tall cupboards along the west wall
        box(2.5, 5.45, 6.0, 5.95, 1.1), // low shelves along the north wall
        box(6.9, 2.4, 7.7, 3.4, 0.75), // teacher's desk
      ],
    },
  },
  { id: 'l-office', label: 'L-shaped office 10 x 8 m, sofa and desks', room: { polygon: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 3.5 }, { x: 4.5, y: 3.5 }, { x: 4.5, y: 8 }, { x: 0, y: 8 }], wallHeightM: 2.7, doors: [{ edge: 5, from: 1.0, to: 1.9 }, { edge: 1, from: 1.2, to: 2.2 }], boxes: [box(6, 0.1, 9.5, 0.9, 0.75), box(0.1, 3.8, 0.95, 5.6, 0.45), box(1.5, 1.5, 3.0, 2.3, 0.75)] } },
  { id: 'hall', label: 'Hall 16 x 9 m, rows of chairs, two double doors', room: { polygon: rect(16, 9), wallHeightM: 4.5, doors: [{ edge: 0, from: 2, to: 3.8 }, { edge: 2, from: 2, to: 3.8 }], boxes: [2, 3.5, 5].map((y) => box(4, y, 12, y + 0.5, 0.45)) } },
  { id: 'turned', label: 'Room 7 x 5 m not lined up with the phone (23 degrees)', room: { polygon: turn(rect(7, 5), 23), wallHeightM: 2.8, doors: [{ edge: 1, from: 2, to: 2.9 }], boxes: [] } },
  { id: 'skewed', label: 'Room with a slanted wall (no right angle at two corners)', room: { polygon: [{ x: 0, y: 0 }, { x: 7, y: 0 }, { x: 7, y: 5 }, { x: 1.5, y: 6 }, { x: 0, y: 6 }], wallHeightM: 2.8, doors: [{ edge: 0, from: 1, to: 1.9 }], boxes: [] } },
  { id: 'corridor', label: 'Corridor 14 x 2.4 m (walked down the middle)', inset: 1.2, room: { polygon: rect(14, 2.4), wallHeightM: 2.7, doors: [{ edge: 3, from: 0.7, to: 1.7 }], boxes: [] } },
];

/** A simulated room's true measurements as a field reference sheet (letters clockwise from the first corner). */
export function simReference(id: string, room: SimRoom): FieldReference {
  const P = room.polygon; // counter-clockwise
  const n = P.length;
  const R = [...P].reverse(); // clockwise
  const len = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);
  const inside = (i: number) => {
    const a = R[(i - 1 + n) % n]!, b = R[i]!, c = R[(i + 1) % n]!;
    // clockwise outline: inside angle measured the other way round
    let d = ((Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x)) * 180) / Math.PI;
    while (d < 0) d += 360;
    return d;
  };
  const walls = R.map((a, j) => ({ lengthM: len(a, R[(j + 1) % n]!), cornerDeg: inside((j + 1) % n) }));
  // counter-clockwise edge e runs P[e] -> P[e+1]; clockwise wall n-2-e runs the other way
  const doors = room.doors.map((d) => { const j = (n - 2 - d.edge + n) % n; return { wall: j, fromCornerM: walls[j]!.lengthM - d.to, widthM: d.to - d.from }; });
  return { format: REFERENCE_FORMAT, version: 1, room: id, walls, doors };
}

interface Run { room: string; noise: number; seed: number; c?: Comparison; met: boolean; problem?: string; ms: number }

/** With --guided: after the walk, do what the guidance says, up to three times, until it says the room is done. */
const GUIDED = arg('guided') !== undefined;
/** With --turn: instead of the walk, stand in the middle of the room's bounding box (or the nearest point inside) and turn round. */
const TURN_ARG = arg('turn') !== undefined;
/** How many times the simulated person does what the screen says, at most (--looks=N, default 6). */
const LOOKS = Number(arg('looks') ?? 6);

function standHere(room: SimRoom): { x: number; y: number } {
  const xs = room.polygon.map((p) => p.x), ys = room.polygon.map((p) => p.y);
  const c = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const inside = (p: { x: number; y: number }) => { let k = false; const P = room.polygon; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i]!.y > p.y) !== (P[j]!.y > p.y) && p.x < ((P[j]!.x - P[i]!.x) * (p.y - P[i]!.y)) / (P[j]!.y - P[i]!.y) + P[i]!.x) k = !k; return k; };
  if (inside(c)) return c;
  // an L: the mean of the corners, pulled in until inside
  let m = { x: xs.reduce((a, b) => a + b, 0) / xs.length, y: ys.reduce((a, b) => a + b, 0) / ys.length };
  for (let k = 0; k < 20 && !inside(m); k++) m = { x: (m.x + room.polygon[0]!.x) / 2 + 0.5, y: (m.y + room.polygon[0]!.y) / 2 + 0.5 };
  return m;
}

function runOne(id: string, room: SimRoom, noise: number, seed: number, inset?: number, guided = GUIDED, turn = TURN_ARG): Run {
  const t0 = performance.now();
  const ing = new Ingest();
  let at: { x: number; y: number };
  if (turn) at = simulateTurn(room, ing, standHere(room), { seed, noise });
  else {
    const s = simulateScan(room, ing, { seed, noise, ...(inset ? { inset } : {}) });
    while (!s.step(50)) { /* the whole loop */ }
    at = s.pose();
  }
  ing.settleFloor();
  if (guided) {
    for (let k = 0; k < LOOKS; k++) {
      const g = guide({ live: reconstructRoom(ing.evidence, { squareUp: true, outlineOnly: true }), ev: ing.evidence, pose: { ...at, heading: 0 }, tracking: true });
      if (g.tone === 'done' || !g.target) break;
      at = g.along ? simulateAlong(room, ing, g.along[0], g.along[1], { seed: seed * 10 + k, noise }) : simulateLook(room, ing, at, g.target, { seed: seed * 10 + k, noise });
    }
  }
  const res = reconstructRoom(ing.evidence, { squareUp: true });
  if (!res.ok) return { room: id, noise, seed, met: false, problem: res.problem, ms: performance.now() - t0 };
  const plan = buildScannedPlan(res, { doors: res.openings.map(() => true), furniture: true, method: 'simulated', sensor: 'simulated' });
  const c = compareScan(scannedFromPlan(plan), simReference(id, room));
  return { room: id, noise, seed, c, met: judge(c, 'depth').met, ms: performance.now() - t0 };
}

const q = (v: number[], p: number) => { if (!v.length) return NaN; const s = v.map(Math.abs).sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]!; };
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : '–');

function summary(runs: Run[]) {
  const ok = runs.filter((r) => r.c);
  const walls = ok.flatMap((r) => r.c!.walls);
  const angles = ok.flatMap((r) => r.c!.corners.map((c) => c.angleErrorDeg)).filter(Number.isFinite);
  const doorsTotal = ok.reduce((n, r) => n + r.c!.doors.found.length + r.c!.doors.missed.length, 0);
  const found = ok.flatMap((r) => r.c!.doors.found);
  return {
    runs: runs.length, failed: runs.length - ok.length,
    wallMedCm: 100 * q(walls.map((w) => w.errorM), 0.5), wall95Cm: 100 * q(walls.map((w) => w.errorM), 0.95), wallMaxCm: 100 * q(walls.map((w) => w.errorM), 1),
    missingWalls: ok.reduce((n, r) => n + r.c!.missingWalls.length, 0),
    areaMedPct: 100 * q(ok.map((r) => r.c!.area.relative), 0.5), area95Pct: 100 * q(ok.map((r) => r.c!.area.relative), 0.95),
    angleMedDeg: q(angles, 0.5), angle95Deg: q(angles, 0.95),
    doorsFound: found.length, doorsTotal, invented: ok.reduce((n, r) => n + r.c!.doors.invented, 0),
    doorWidthMedCm: 100 * q(found.map((d) => d.widthErrorM), 0.5), doorPos95Cm: 100 * q(found.map((d) => d.positionErrorM), 0.95),
    met: runs.filter((r) => r.met).length, ms: runs.reduce((s, r) => s + r.ms, 0) / runs.length,
  };
}

const only = arg('room');
const rooms = BENCH_ROOMS.filter((r) => !only || r.id === only);
const runs: Run[] = [];
for (const r of rooms) for (const noise of NOISES) for (let seed = 1; seed <= SEEDS; seed++) runs.push(runOne(r.id, r.room, noise, seed, r.inset));

const head = '| Room | Scans | No room | Wall error median / 95 % / worst (cm) | Missing walls | Area error median / 95 % | Corner angle median / 95 % (deg) | Doors found | Invented doors | Door width error median (cm) | Door position 95 % (cm) | Depth target met |';
const sep = '|---|---|---|---|---|---|---|---|---|---|---|---|';
const row = (label: string, s: ReturnType<typeof summary>) => `| ${label} | ${s.runs} | ${s.failed} | ${f1(s.wallMedCm)} / ${f1(s.wall95Cm)} / ${f1(s.wallMaxCm)} | ${s.missingWalls} | ${f1(s.areaMedPct)} % / ${f1(s.area95Pct)} % | ${f1(s.angleMedDeg)} / ${f1(s.angle95Deg)} | ${s.doorsFound} of ${s.doorsTotal} | ${s.invented} | ${f1(s.doorWidthMedCm)} | ${f1(s.doorPos95Cm)} | ${s.met} of ${s.runs} |`;
const lines = [head, sep, ...rooms.map((r) => row(r.id, summary(runs.filter((x) => x.room === r.id)))), row('**all**', summary(runs))];
console.log(lines.join('\n'));
if (arg('widths') !== undefined) { const w = runs.flatMap((r) => r.c?.doors.found.map((d) => Math.round(d.widthErrorM * 100)) ?? []); const h = new Map<number, number>(); for (const v of w) h.set(v, (h.get(v) ?? 0) + 1); console.log('door width error (cm): count', JSON.stringify([...h].sort((a, b) => a[0] - b[0]))); }
if (arg('fails') !== undefined) for (const r of runs.filter((x) => x.c && !x.met)) console.log(`not met: ${r.room} noise ${r.noise} seed ${r.seed}: walls ${r.c!.walls.map((w) => `${w.wall} ${(w.errorM * 100).toFixed(0)}`).join(', ')}; missing ${r.c!.missingWalls.join(',') || '-'}; doors ${r.c!.doors.found.length}/${r.c!.doors.found.length + r.c!.doors.missed.length}`);
for (const r of runs.filter((x) => !x.c)) console.log(`no room: ${r.room} noise ${r.noise} seed ${r.seed}: ${r.problem}`);
console.log(`mean time per scan (simulation + reconstruction + plan): ${summary(runs).ms.toFixed(0)} ms`);

if (arg('write') !== undefined) {
  const table = (guided: boolean, turn: boolean) => {
    const rs: Run[] = [];
    for (const r of rooms) for (const noise of NOISES) for (let seed = 1; seed <= SEEDS; seed++) rs.push(runOne(r.id, r.room, noise, seed, r.inset, guided, turn));
    return [head, sep, ...rooms.map((r) => row(r.id, summary(rs.filter((x) => x.room === r.id)))), row('**all**', summary(rs))];
  };
  const walkLines = table(false, false), gLines = table(true, false), tLines = table(false, true), tgLines = table(true, true);
  const md = ['# Room scan accuracy on simulated rooms', '',
    'Generated by `npm run scan:bench -- --write`. Each room is walked by the simulated phone with seeds 1 to ' + SEEDS + ' at two depth-noise levels (sigma = 0.004 and 0.008 times distance squared: about 4 and 7 cm at 3 m), reconstructed, made into a plan exactly as the app does, and compared with the true room the way the field protocol compares a real scan (`src/scan/field/compare.ts`), against the target for a depth camera without LiDAR.', '',
    '**These are simulated rooms with an assumed noise model.** They show whether a change to the scanner helps or hurts; they say nothing about how accurate a real phone is, which only the field measurements (`field-results.md`) can.', '',
    ...rooms.map((r) => `- \`${r.id}\`: ${r.label}`), '', '## The walk round the room alone', '', ...walkLines, '',
    '## The walk, then doing what the scan screen says', '',
    `After the walk the simulated person does what the guidance on the scan screen (\`src/scan/room/guide.ts\`) says, up to ${LOOKS} times, until it says the room is done: walks towards the wall or doorway it points at, to about 1.5 m, with the camera on it, or walks along the wall it names. This is the scan as it is meant to be used.`, '', ...gLines, '',
    '## Standing in one spot and turning round', '',
    'No walk: the person stands in the middle of the room (in an L, in its larger part) and turns round once with the camera on the walls, as someone told only to "point the phone round the room" would. From the middle of the hall the walls are beyond the 6.5 m the simulated depth camera measures.', '', ...tLines, '',
    '## Standing and turning, then doing what the scan screen says', '', ...tgLines, ''];
  writeFileSync('docs/scan/simulated-accuracy.md', md.join('\n'));
}
