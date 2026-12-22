/**
 * Builds the training set for the estimator model: random rooms and buildings, each run through the real simulator.
 * usage: npx vite-node scripts/surrogate/generate.ts <seed> <count> <out.jsonl> [big|school|rooms|examples] [part/parts]
 *   (none)    single rooms, small and large        big       crowds of hundreds to thousands
 *   school    rooms of children or older people    rooms     rooms off a corridor
 *   examples  the app's example buildings with other crowds, door widths and reactions
 * The last argument shares a set out over processes: `big 0/4` runs every fourth building starting with the first.
 * The set in data/training-set.jsonl is 400 + 400 of the first (seeds 1 and 11), the first 52 + 39 of 110 big ones (2, 12), 330 school (3),
 * 560 rooms (4) and 110 + 110 + 110 examples (5, 15, 25), one after the other.
 */
import { appendFileSync, writeFileSync } from 'node:fs';
import { makeRoomPlan, type Side } from '../../src/engine/vv/rooms';
import { runMonteCarloSync } from '../../src/engine/pipeline';
import { planFeatures } from '../../src/ai/surrogateFeatures';
import { SeededRandom } from '../../src/utils/seeds';
import { buildFromSpec, TEMPLATES, type TemplateSpec } from '../../src/templates/catalogue';
import { applyAction } from '../../src/ai/findings';
import { validatePlan } from '../../src/marking/validation';
import type { Plan } from '../../src/types';

const [seedArg, countArg, out, mode, partArg] = process.argv.slice(2);
const [part, parts] = (partArg ?? '0/1').split('/').map(Number) as [number, number];
const big = mode === 'big'; // crowds of hundreds to thousands (halls, venues)
const school = mode === 'school'; // ordinary rooms, most of the people in them children or older people
const rng = new SeededRandom(Number(seedArg));
const count = Number(countArg);
writeFileSync(out!, '');
const sides: Side[] = ['bottom', 'right', 'top', 'left'];
const u = (a: number, b: number) => a + (b - a) * rng.next();
let made = 0;
let tries = 0;
const KNOWS = [undefined, undefined, 'all', 'regular', 'visitors'] as const; // undefined: follows from the reaction
const RESPONSES = ['immediate', 'drilled', 'typical', 'typical', 'slow', 'asleep'] as const;
const crowdMix = () => {
  const kids = rng.next() < 0.45 ? u(0, 1) : 0; const eld = rng.next() < 0.4 ? u(0, 0.4) * (1 - kids) : 0; const whl = rng.next() < 0.25 ? u(0, 0.07) * (1 - kids - eld) : 0;
  return { adult: 1 - kids - eld - whl, child: kids, elderly: eld, wheelchair: whl };
};
/** rooms on one or both sides of a corridor with an exit at one or both ends */
function corridorBuilding(): Plan {
  const k = 1 + rng.int(6), two = rng.next() < 0.6, w = u(3, 9), depth = u(3, 8), hall = u(1.5, 3.2), L = k * w;
  const y1 = depth, y2 = depth + hall, H = two ? y2 + depth : y2;
  const walls: TemplateSpec['walls'] = { 'o-s': [0, 0, L, 0], 'o-e': [L, 0, L, H], 'o-n': [L, H, 0, H], 'o-w': [0, H, 0, 0], c1: [0, y1, L, y1], ...(two ? { c2: [0, y2, L, y2] as [number, number, number, number] } : {}) };
  const doors: TemplateSpec['doors'] = []; const areas: TemplateSpec['areas'] = [];
  const inner = u(0.8, 1.2), dens = Math.exp(u(Math.log(0.08), Math.log(1.4))), mix = crowdMix();
  for (let i = 0; i < k; i++) for (const side of two ? [1, 2] : [1]) {
    const x0 = i * w, lo = side === 1 ? 0 : y2;
    if (i > 0) walls[`p${side}-${i}`] = [x0, lo, x0, lo + depth];
    doors.push({ id: `r${side}-${i}`, wall: `c${side}`, at: [x0 + w * u(0.3, 0.7), side === 1 ? y1 : y2], width: inner });
    const people = Math.round((w - 1) * (depth - 1) * dens * u(0.6, 1.2));
    if (people > 0) areas.push({ label: `R${side}${i}`, rect: [x0 + 0.5, lo + 0.5, x0 + w - 0.5, lo + depth - 0.5], people, mix });
  }
  const ew = Math.min(hall - 0.5, u(0.9, 2.2));
  doors.push({ id: 'west', wall: 'o-w', at: [0, (y1 + y2) / 2], width: ew });
  if (rng.next() < 0.65) doors.push({ id: 'east', wall: 'o-e', at: [L, (y1 + y2) / 2], width: ew });
  return buildFromSpec('corridor', { walls, doors, areas });
}
/** one of the app's examples, with another crowd, other exit widths and another reaction */
function exampleBuilding(): Plan {
  let plan = TEMPLATES[rng.int(TEMPLATES.length)]!.build();
  const f = u(0.35, 1.15);
  plan = { ...plan, clusters: plan.clusters.map((c) => ({ ...c, people: Math.max(1, Math.round(c.people * f)) })), hotspots: (plan.hotspots ?? []).map((h) => ({ ...h, people: Math.max(1, Math.round(h.people * f)) })) };
  for (const d of plan.doors.filter((q) => q.isExit)) if (rng.next() < 0.5) plan = applyAction(plan, { kind: 'widen_exit', doorId: d.id, newWidthM: Math.round(d.widthM * u(0.8, 1.5) * 100) / 100 }) ?? plan;
  return plan;
}
/** what they know, and in one plan in eight an exit that turns out to be blocked */
function people(plan: Plan): void {
  const k = KNOWS[rng.int(5)];
  if (k) plan.exitKnowledge = k;
  const exits = plan.doors.filter((d) => d.isExit);
  if (exits.length > 1 && rng.next() < 0.125) plan.hazards = [...plan.hazards, { id: 'b', kind: 'blocked_exit', doorId: exits[rng.int(exits.length)]!.id, activeAtSeconds: 0 }];
}
while (mode === 'rooms' || mode === 'examples' ? made < count && tries < count * 4 : false) {
  tries++;
  try {
    const plan = mode === 'rooms' ? corridorBuilding() : exampleBuilding();
    plan.alarmTimeSeconds = rng.next() < 0.7 ? 0 : [15, 30, 60][rng.int(3)]!;
    if (mode === 'rooms' || rng.next() < 0.5) plan.response = RESPONSES[rng.int(RESPONSES.length)]!;
    people(plan);
    const v = validatePlan(plan);
    if (!v.canSimulate || v.unreachableZones.length) continue;
    const f = planFeatures(plan);
    if (!f) continue;
    if (made % parts !== part) { made++; continue; }
    const r = runMonteCarloSync(plan, plan.clusters.reduce((s, c) => s + c.people, 0) > 250 ? 16 : 40, 1000 + made).result;
    appendFileSync(out!, JSON.stringify({ f, p50: r.p50, p95: r.p95, lost: (r.casualties + r.remaining) / (r.runs * r.totalPeople!) }) + '\n');
    made++;
  } catch { /* a door that does not fit: skipped */ }
}
while (mode !== 'rooms' && mode !== 'examples' && made < count && tries < count * 4) {
  tries++;
  const little = !big && rng.next() < 0.35; // a classroom, an office, a bedroom
  let w = little ? u(3, 12) : u(8, 60);
  let h = little ? u(3, 9) : u(6, 40);
  let bigClusters: { rect: [number, number, number, number]; people: number; mix: { adult: number; child: number; elderly: number; wheelchair: number } }[] | null = null;
  if (big) {
    const T = Math.exp(u(Math.log(250), Math.log(1800)));
    const nC = 1 + rng.int(3);
    const parts = Array.from({ length: nC }, () => rng.next() + 0.3);
    const sum = parts.reduce((a, b) => a + b, 0);
    const spec = parts.map((p) => ({ people: Math.round((T * p) / sum), dens: Math.exp(u(Math.log(0.15), Math.log(3))) }));
    const areas = spec.map((c) => c.people / c.dens);
    const roomArea = Math.max(300, areas.reduce((a, b) => a + b, 0) * u(1.5, 3));
    const aspect = u(0.4, 1);
    w = Math.sqrt(roomArea / aspect); h = w * aspect;
    bigClusters = spec.map((c, i) => {
      const a = areas[i]!;
      const cw = Math.min(w - 2, Math.sqrt(a) * u(0.7, 1.4));
      const ch = Math.min(h - 2, a / cw);
      const x0 = 1 + rng.next() * Math.max(0, w - 2 - cw); const y0 = 1 + rng.next() * Math.max(0, h - 2 - ch);
      const kids = rng.next() < 0.4 ? u(0, rng.next() < 0.4 ? 1 : 0.3) : 0; const eld = rng.next() < 0.4 ? u(0, 0.3) * (1 - kids) : 0; const whl = rng.next() < 0.2 ? u(0, 0.05) * (1 - kids - eld) : 0;
      return { rect: [x0, y0, x0 + cw, y0 + ch] as [number, number, number, number], people: c.people, mix: { adult: 1 - kids - eld - whl, child: kids, elderly: eld, wheelchair: whl } };
    });
  }
  const nEx = big ? 1 + rng.int(6) : little ? 1 + rng.int(2) : 1 + rng.int(4);
  const exits = Array.from({ length: nEx }, () => {
    const side = sides[rng.int(4)]!;
    const len = side === 'bottom' || side === 'top' ? w : h;
    return { side, width: Math.round(u(0.8, little ? 1.6 : 3.0) * 10) / 10, at: u(1.5, len - 1.5) };
  });
  // two exits on one wall must not overlap
  const bad = exits.some((a, i) => exits.some((b, j) => j > i && a.side === b.side && Math.abs((a.at ?? 0) - (b.at ?? 0)) < (a.width + b.width) / 2 + 0.3));
  if (bad) continue;
  const nCl = little ? 1 : 1 + rng.int(3);
  const clusters = bigClusters ?? Array.from({ length: nCl }, () => {
    const edge = little ? 0.4 : 1;
    const x0 = u(edge, w * (little ? 0.25 : 0.6)); const y0 = u(edge, h * (little ? 0.25 : 0.6));
    const x1 = Math.min(w - edge, x0 + u(2, Math.max(2, w * (little ? 0.9 : 0.5)))); const y1 = Math.min(h - edge, y0 + u(2, Math.max(2, h * (little ? 0.9 : 0.5))));
    const area = (x1 - x0) * (y1 - y0);
    const dens = Math.exp(u(Math.log(0.05), Math.log(2.2)));
    const kids = school ? (rng.next() < 0.8 ? u(0.3, 1) : 0) : rng.next() < 0.4 ? u(0, 0.3) : 0;
    const eld = school ? (kids ? 0 : u(0.3, 1)) : rng.next() < 0.4 ? u(0, 0.3) : 0;
    const whl = rng.next() < 0.2 ? u(0, 0.05) * (1 - kids - eld) : 0;
    return { rect: [x0, y0, x1, y1] as [number, number, number, number], people: Math.max(little ? 1 : 5, Math.round(area * dens)), mix: { adult: 1 - kids - eld - whl, child: kids, elderly: eld, wheelchair: whl } };
  });
  const hazards = rng.next() < 0.3 ? [{ id: 'f', kind: 'fire_origin' as const, polygonWorld: [{ x: u(1, w - 1), y: u(1, h - 1) }], activeAtSeconds: 0 }] : [];
  try {
    const plan = makeRoomPlan({ w, h, exits, clusters, hazards, metresPerCell: Math.max(0.3, Math.sqrt((w * h) / 6000)) });
    plan.alarmTimeSeconds = [0, 15, 30, 60][rng.int(4)]!;
    plan.response = RESPONSES[rng.int(RESPONSES.length)]!;
    people(plan);
    const f = planFeatures(plan);
    if (!f) continue;
    const total = clusters.reduce((s, c) => s + c.people, 0);
    if (total > 4200) continue;
    if (made % parts !== part) { made++; continue; }
    const r = runMonteCarloSync(plan, big ? 10 : 40, 1000 + made).result;
    const lost = (r.casualties + r.remaining) / (r.runs * r.totalPeople!);
    appendFileSync(out!, JSON.stringify({ f, p50: r.p50, p95: r.p95, lost }) + '\n');
    made++;
  } catch {
    // an invalid random room (door does not fit etc.) is simply skipped
  }
}
console.log('done', made, 'of', tries, 'tries');
