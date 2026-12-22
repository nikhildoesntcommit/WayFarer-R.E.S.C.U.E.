/**
 * MODEL-10. Curated starting projects. Each is a plausible building of its kind with a worked scenario: who is in it,
 * how quickly they react, and what is worth testing next. Dimensions are typical, not taken from a real building, and
 * head counts are illustrative (the code packs will supply occupant loads, CODE-05). Every template is built by code,
 * so it is always valid for the current file format, and each one is simulated in the tests.
 *
 * The twelfth template the plan names, a multi-storey school, needs levels and stairs (VERT-01, VERT-02) and is added
 * with them.
 */
import { SEEDS } from '../constants';
import { deriveGeometry, emptyPlan, placeDoor, rebuildPlan } from '../draw/tools';
import type { GroupMix, Hazard, Plan, SpeedZone, WorldPolygon } from '../types';
import { deriveExits } from '../utils/exits';

type Seg = [number, number, number, number];
type Rect = [number, number, number, number];

export interface TemplateSpec {
  walls: Record<string, Seg>;
  doors: { id: string; wall: string; at: [number, number]; width: number }[];
  areas: { label: string; rect?: Rect; poly?: [number, number][]; people: number; mix?: Partial<GroupMix> }[];
  hotspots?: { label: string; at: [number, number]; people: number; radiusM: number; mix?: Partial<GroupMix> }[];
  obstacles?: { label: string; rect: Rect }[];
  zones?: { label: string; kind: SpeedZone['kind']; rect: Rect; speedFactor: number }[];
  response?: Plan['response'];
  exitKnowledge?: Plan['exitKnowledge'];
  alarmS?: number;
  hazards?: Hazard[];
}

export interface Template {
  id: string;
  name: string;
  /** what the building is, in one or two sentences */
  description: string;
  /** the scenario as set, and what to try next with it */
  scenario: string;
  /** who it is mostly for (Part 1.3 of the plan) */
  forWhom: string;
  build: () => Plan;
}

const ADULTS: GroupMix = { adult: 0.95, child: 0, elderly: 0.04, wheelchair: 0.01 };
/** one teacher to thirty pupils */
const PUPILS: GroupMix = { adult: 1 / 31, child: 30 / 31, elderly: 0, wheelchair: 0 };
const PUBLIC: GroupMix = { adult: 0.7, child: 0.15, elderly: 0.13, wheelchair: 0.02 };
const rectPoly = ([x0, y0, x1, y1]: Rect): WorldPolygon => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const box = (x0: number, y0: number, x1: number, y1: number, p: string): Record<string, Seg> => ({
  [`${p}-s`]: [x0, y0, x1, y0], [`${p}-e`]: [x1, y0, x1, y1], [`${p}-n`]: [x1, y1, x0, y1], [`${p}-w`]: [x0, y1, x0, y0],
});

let n = 0;
const sid = (p: string) => `${p}-${(++n).toString(36)}`;

export function buildFromSpec(name: string, spec: TemplateSpec, base: GroupMix = ADULTS): Plan {
  let plan = emptyPlan(name, 'draw');
  plan.wallSegments = Object.entries(spec.walls).map(([id, s]) => ({ id, a: { x: s[0], y: s[1] }, b: { x: s[2], y: s[3] } }));
  plan = deriveGeometry(plan);
  for (const d of spec.doors) {
    const door = placeDoor(plan, d.wall, { x: d.at[0], y: d.at[1] }, d.width);
    if (!door) throw new Error(`template "${name}": door ${d.id} does not fit on wall ${d.wall}`);
    door.id = d.id;
    plan.doors.push(door);
  }
  plan.obstaclesWorld = (spec.obstacles ?? []).map((o) => rectPoly(o.rect));
  plan.obstacleLabels = (spec.obstacles ?? []).map((o) => o.label);
  plan.obstacleIds = (spec.obstacles ?? []).map(() => sid('obstacle'));
  plan = deriveExits(rebuildPlan(plan));
  plan.clusters = spec.areas.map((a) => ({
    id: sid('area'), label: a.label, people: a.people, groupMix: { ...base, ...a.mix },
    polygonWorld: a.poly ? a.poly.map(([x, y]) => ({ x, y })) : rectPoly(a.rect!),
  }));
  plan.hotspots = (spec.hotspots ?? []).map((h) => ({ id: sid('hotspot'), label: h.label, at: { x: h.at[0], y: h.at[1] }, people: h.people, radiusM: h.radiusM, groupMix: { ...base, ...h.mix } }));
  plan.zones = (spec.zones ?? []).map((z) => ({ id: sid('zone'), kind: z.kind, label: z.label, polygonWorld: rectPoly(z.rect), speedFactor: z.speedFactor }));
  plan.response = spec.response ?? 'typical';
  if (spec.exitKnowledge) plan.exitKnowledge = spec.exitKnowledge;
  plan.alarmTimeSeconds = spec.alarmS ?? 0;
  plan.hazards = spec.hazards ?? [];
  plan.masterSeed = SEEDS.master;
  plan.name = name;
  plan.origin = 'drawn';
  // ENG-10: an assembly area south of the building, 5 m clear of it, deep enough for everyone at 2 people per m²
  const xs = plan.wallSegments!.flatMap((w) => [w.a.x, w.b.x]);
  const ys = plan.wallSegments!.flatMap((w) => [w.a.y, w.b.y]);
  const x0 = Math.min(...xs); const x1 = Math.max(...xs); const y0 = Math.min(...ys);
  const total = plan.clusters.reduce((s, c) => s + c.people, 0) + plan.hotspots.reduce((s, h) => s + h.people, 0);
  const depth = Math.max(8, Math.ceil((1.2 * total) / (2 * (x1 - x0))));
  plan.assemblyAreas = [{ id: sid('assembly'), label: 'Assembly point', polygonWorld: rectPoly([x0, y0 - 5 - depth, x1, y0 - 5]) }];
  return plan;
}

/** Rows of furniture (desks, seats, shelves) as obstacles: `count` bars of `depth` across [x0, x1], `pitch` apart from y0. */
function rows(label: string, x0: number, x1: number, y0: number, count: number, depth: number, pitch: number): { label: string; rect: Rect }[] {
  return Array.from({ length: count }, (_, k) => ({ label: `${label} ${k + 1}`, rect: [x0, y0 + k * pitch, x1, y0 + k * pitch + depth] as Rect }));
}

export const TEMPLATES: Template[] = [
  {
    id: 'classroom-block', name: 'Classroom block', forWhom: 'School safety officer',
    description: 'Four classrooms of 7 m × 7 m off a 2.4 m corridor, with an exit at each end of the corridor.',
    scenario: '30 pupils and a teacher in each room, drilled response. Try: block one corridor exit, or move a class to the far room.',
    build: () => buildFromSpec('Classroom block', {
      walls: { ...box(0, 0, 30, 9.4, 'o'), c1: [0, 7, 30, 7], r1: [7.5, 0, 7.5, 7], r2: [15, 0, 15, 7], r3: [22.5, 0, 22.5, 7] },
      doors: [
        { id: 'room-1', wall: 'c1', at: [5.5, 7], width: 0.9 }, { id: 'room-2', wall: 'c1', at: [13, 7], width: 0.9 },
        { id: 'room-3', wall: 'c1', at: [20.5, 7], width: 0.9 }, { id: 'room-4', wall: 'c1', at: [28, 7], width: 0.9 },
        { id: 'exit-west', wall: 'o-w', at: [0, 8.2], width: 1.2 }, { id: 'exit-east', wall: 'o-e', at: [30, 8.2], width: 1.2 },
      ],
      areas: [1, 2, 3, 4].map((k) => ({ label: `Class ${k}`, rect: [(k - 1) * 7.5 + 0.6, 0.6, k * 7.5 - 0.6, 6.4] as Rect, people: 31, mix: PUPILS })),
      response: 'drilled',
    }, PUPILS),
  },
  {
    id: 'assembly-hall', name: 'Assembly hall', forWhom: 'School safety officer, facility manager',
    description: 'A 24 m × 16 m hall with rows of benches, a stage at one end and three exits.',
    scenario: '300 people seated for an assembly. Try: the stage-side exit blocked, or a fire by the main doors.',
    build: () => buildFromSpec('Assembly hall', {
      walls: box(0, 0, 24, 16, 'o'),
      doors: [{ id: 'main', wall: 'o-s', at: [12, 0], width: 2.4 }, { id: 'side-w', wall: 'o-w', at: [0, 11], width: 1.2 }, { id: 'side-e', wall: 'o-e', at: [24, 11], width: 1.2 }],
      obstacles: [{ label: 'Stage', rect: [6, 13.5, 18, 16] }, ...rows('Bench row', 2, 10.8, 2, 10, 0.4, 1.1), ...rows('Bench row', 13.2, 22, 2, 10, 0.4, 1.1)],
      areas: [{ label: 'Seated audience west', rect: [2, 1.5, 10.8, 13], people: 150 }, { label: 'Seated audience east', rect: [13.2, 1.5, 22, 13], people: 150 }],
      zones: [{ label: 'Benches', kind: 'seating', rect: [2, 2, 22, 13], speedFactor: 0.6 }],
    }, PUBLIC),
  },
  {
    id: 'office-floor', name: 'Office floor', forWhom: 'Facility manager, fire engineer',
    description: 'A 36 m × 18 m open-plan floor round a central core, with two exits to the stair cores at opposite corners.',
    scenario: '140 staff at desks, typical response. Try: one stair exit lost, or a late alarm.',
    build: () => buildFromSpec('Office floor', {
      walls: box(0, 0, 36, 18, 'o'),
      doors: [{ id: 'stair-sw', wall: 'o-s', at: [3, 0], width: 1.1 }, { id: 'stair-ne', wall: 'o-n', at: [33, 18], width: 1.1 }],
      obstacles: [{ label: 'Core (lifts, toilets)', rect: [14, 6, 22, 12] }, ...rows('Desk bank', 2, 12, 2, 6, 1.6, 2.6), ...rows('Desk bank', 24, 34, 2, 6, 1.6, 2.6)],
      areas: [{ label: 'West desks', rect: [1, 1, 13, 17], people: 70 }, { label: 'East desks', rect: [23, 1, 35, 17], people: 70 }],
    }, ADULTS),
  },
  {
    id: 'hostel', name: 'Hostel corridor', forWhom: 'Facility manager, school safety officer',
    description: 'Ten bedrooms of 3 m × 4 m either side of a 1.5 m corridor, with an exit at each end.',
    scenario: 'Two residents per room, asleep when the alarm sounds. Try: one end blocked by smoke.',
    build: () => buildFromSpec('Hostel corridor', {
      walls: {
        ...box(0, 0, 15, 9.5, 'o'), cs: [0, 4, 15, 4], cn: [0, 5.5, 15, 5.5],
        ...Object.fromEntries([3, 6, 9, 12].flatMap((x) => [[`s${x}`, [x, 0, x, 4]], [`n${x}`, [x, 5.5, x, 9.5]]])),
      },
      exitKnowledge: 'regular',
      doors: [
        ...[0, 1, 2, 3, 4].flatMap((k) => [{ id: `s-room-${k + 1}`, wall: 'cs', at: [k * 3 + 1.5, 4] as [number, number], width: 0.8 }, { id: `n-room-${k + 1}`, wall: 'cn', at: [k * 3 + 1.5, 5.5] as [number, number], width: 0.8 }]),
        { id: 'exit-w', wall: 'o-w', at: [0, 4.75], width: 1.0 }, { id: 'exit-e', wall: 'o-e', at: [15, 4.75], width: 1.0 },
      ],
      areas: [0, 1, 2, 3, 4].flatMap((k) => [
        { label: `Room ${k + 1}`, rect: [k * 3 + 0.4, 0.4, k * 3 + 2.6, 3.6] as Rect, people: 2 },
        { label: `Room ${k + 6}`, rect: [k * 3 + 0.4, 5.9, k * 3 + 2.6, 9.1] as Rect, people: 2 },
      ]),
      response: 'asleep',
    }, ADULTS),
  },
  {
    id: 'clinic', name: 'Clinic', forWhom: 'Facility manager',
    description: 'A waiting room with six consulting rooms along a corridor; one main entrance and a rear exit.',
    scenario: 'Patients with more older adults and wheelchair users than usual. Try: what the 0.8 m consulting-room doors do to wheelchair users.',
    build: () => buildFromSpec('Clinic', {
      walls: { ...box(0, 0, 30, 14, 'o'), wr: [12, 0, 12, 14], c1: [12, 5, 30, 5], c2: [12, 8, 30, 8], ...Object.fromEntries([18, 24].flatMap((x) => [[`a${x}`, [x, 0, x, 5]], [`b${x}`, [x, 8, x, 14]]])) },
      exitKnowledge: 'visitors',
      doors: [
        { id: 'entrance', wall: 'o-w', at: [0, 7], width: 1.8 }, { id: 'rear', wall: 'o-e', at: [30, 6.5], width: 1.0 }, { id: 'to-corridor', wall: 'wr', at: [12, 6.5], width: 1.5 },
        ...[0, 1, 2].flatMap((k) => [{ id: `c-${k + 1}`, wall: 'c1', at: [15 + k * 6, 5] as [number, number], width: 0.8 }, { id: `c-${k + 4}`, wall: 'c2', at: [15 + k * 6, 8] as [number, number], width: 0.8 }]),
      ],
      areas: [
        { label: 'Waiting room', rect: [1, 1, 11, 13], people: 40 },
        ...[0, 1, 2].flatMap((k) => [{ label: `Consulting room ${k + 1}`, rect: [12.5 + k * 6, 0.5, 17.5 + k * 6, 4.5] as Rect, people: 3 }, { label: `Consulting room ${k + 4}`, rect: [12.5 + k * 6, 8.5, 17.5 + k * 6, 13.5] as Rect, people: 3 }]),
      ],
    }, { adult: 0.6, child: 0.08, elderly: 0.25, wheelchair: 0.07 }),
  },
  {
    id: 'cinema', name: 'Cinema auditorium', forWhom: 'Facility manager, fire engineer',
    description: 'A 16 m × 22 m auditorium with stepped seating, two exits beside the screen and one at the rear.',
    scenario: '220 seated, typical response in the dark. Try: the rear exit blocked, or people who react slowly.',
    build: () => buildFromSpec('Cinema auditorium', {
      walls: box(0, 0, 16, 22, 'o'),
      exitKnowledge: 'visitors',
      doors: [{ id: 'front-l', wall: 'o-w', at: [0, 2], width: 1.5 }, { id: 'front-r', wall: 'o-e', at: [16, 2], width: 1.5 }, { id: 'rear', wall: 'o-n', at: [8, 22], width: 1.8 }],
      obstacles: [{ label: 'Screen', rect: [2, 0, 14, 1] }, ...rows('Seat row', 1.5, 14.5, 5, 14, 0.5, 1.1)],
      areas: [{ label: 'Audience', rect: [1.2, 4.5, 14.8, 20.5], people: 220 }],
      zones: [{ label: 'Stepped seating', kind: 'seating', rect: [1, 4.5, 15, 20.5], speedFactor: 0.6 }],
    }, PUBLIC),
  },
  {
    id: 'place-of-worship', name: 'Place of worship', forWhom: 'Facility manager, community volunteer',
    description: 'A 26 m × 18 m hall with a 3 m main door and two 1.2 m side doors.',
    scenario: '420 people at a festival service, many older adults and children. Many will leave by the main door, the way they came. Try: people who know every exit, or the main door blocked.',
    build: () => buildFromSpec('Place of worship', {
      walls: box(0, 0, 26, 18, 'o'),
      exitKnowledge: 'visitors',
      doors: [{ id: 'main', wall: 'o-s', at: [13, 0], width: 3.0 }, { id: 'side-w', wall: 'o-w', at: [0, 13], width: 1.2 }, { id: 'side-e', wall: 'o-e', at: [26, 13], width: 1.2 }],
      obstacles: [{ label: 'Platform', rect: [9, 15.5, 17, 18] }],
      areas: [{ label: 'Congregation', rect: [1, 1, 25, 15], people: 420 }],
    }, { adult: 0.6, child: 0.2, elderly: 0.18, wheelchair: 0.02 }),
  },
  {
    id: 'wedding-hall', name: 'Wedding hall', forWhom: 'Event manager',
    description: 'A 30 m × 20 m banquet hall with round tables (drawn as squares), a stage and a buffet line.',
    scenario: '480 guests, a crowd at the buffet and in front of the stage. Try: a fire in the kitchen corner.',
    build: () => buildFromSpec('Wedding hall', {
      walls: box(0, 0, 30, 20, 'o'),
      exitKnowledge: 'visitors',
      doors: [{ id: 'main', wall: 'o-s', at: [15, 0], width: 2.4 }, { id: 'garden', wall: 'o-e', at: [30, 10], width: 1.8 }, { id: 'service', wall: 'o-n', at: [4, 20], width: 1.0 }],
      obstacles: [
        { label: 'Stage', rect: [10, 17, 20, 20] }, { label: 'Buffet', rect: [1, 8, 2.5, 16] },
        ...[0, 1, 2, 3, 4].flatMap((i) => [0, 1, 2].map((j) => ({ label: `Table ${i * 3 + j + 1}`, rect: [5 + i * 4.6, 3 + j * 4.4, 6.6 + i * 4.6, 4.6 + j * 4.4] as Rect }))),
      ],
      areas: [{ label: 'Guests at tables', rect: [3.5, 1.5, 28.5, 15.5], people: 380 }],
      hotspots: [{ label: 'Buffet queue', at: [4, 12], people: 50, radiusM: 4 }, { label: 'In front of the stage', at: [15, 15], people: 50, radiusM: 4 }],
    }, PUBLIC),
  },
  {
    id: 'shop-floor', name: 'Shop floor', forWhom: 'Facility manager',
    description: 'A 28 m × 20 m store with aisles of shelving, checkouts at the front and a rear fire exit.',
    scenario: '160 shoppers on a busy afternoon. Try: the main entrance blocked by a delivery.',
    build: () => buildFromSpec('Shop floor', {
      walls: box(0, 0, 28, 20, 'o'),
      exitKnowledge: 'visitors',
      doors: [{ id: 'entrance', wall: 'o-s', at: [6, 0], width: 3.0 }, { id: 'fire-exit', wall: 'o-n', at: [24, 20], width: 1.2 }],
      obstacles: [...Array.from({ length: 6 }, (_, k) => ({ label: `Shelving ${k + 1}`, rect: [4 + k * 3.6, 6, 5.2 + k * 3.6, 18] as Rect })), ...Array.from({ length: 4 }, (_, k) => ({ label: `Checkout ${k + 1}`, rect: [12 + k * 3, 2, 13.2 + k * 3, 3.6] as Rect }))],
      areas: [{ label: 'Shoppers', rect: [1, 4.5, 27, 19], people: 140 }, { label: 'At the checkouts', rect: [11, 0.5, 26, 4.2], people: 20 }],
    }, PUBLIC),
  },
  {
    id: 'stadium-stand', name: 'Stadium stand section', forWhom: 'Event manager, fire engineer',
    description: 'One section of a stand, 32 m wide and 14 m deep, with stepped seating and two 2.4 m vomitories at the back.',
    scenario: '760 spectators after the final whistle, drilled-style prompt response. Try: one vomitory closed.',
    build: () => buildFromSpec('Stadium stand section', {
      walls: box(0, 0, 32, 14, 'o'),
      doors: [{ id: 'vom-w', wall: 'o-n', at: [8, 14], width: 2.4 }, { id: 'vom-e', wall: 'o-n', at: [24, 14], width: 2.4 }],
      areas: [{ label: 'Spectators', rect: [0.6, 0.6, 31.4, 12.5], people: 760 }],
      zones: [{ label: 'Stepped seating', kind: 'seating', rect: [0.5, 0.5, 31.5, 12.6], speedFactor: 0.6 }],
      response: 'drilled',
    }, { adult: 0.82, child: 0.12, elderly: 0.05, wheelchair: 0.01 }),
  },
  {
    id: 'metro-concourse', name: 'Metro concourse', forWhom: 'Facility manager, fire engineer',
    description: 'A 48 m × 18 m concourse with a line of ticket gates across it and four exits to the street.',
    scenario: '600 people, mostly on the platform side of the gates. Try: gate line as the bottleneck; open the wide service gate.',
    build: () => buildFromSpec('Metro concourse', {
      walls: box(0, 0, 48, 18, 'o'),
      exitKnowledge: 'visitors',
      doors: [{ id: 'street-1', wall: 'o-s', at: [8, 0], width: 3.0 }, { id: 'street-2', wall: 'o-s', at: [40, 0], width: 3.0 }, { id: 'street-3', wall: 'o-w', at: [0, 4], width: 2.0 }, { id: 'street-4', wall: 'o-e', at: [48, 4], width: 2.0 }],
      // a gate line at y = 8 to 9: 14 cabinets with 0.6 m passages, and a wider service gate
      obstacles: [{ label: 'Gate line west wall', rect: [0, 8, 12, 9] }, ...Array.from({ length: 14 }, (_, k) => ({ label: `Gate ${k + 1}`, rect: [12.6 + k * 1.2, 8, 13.2 + k * 1.2, 9] as Rect })), { label: 'Gate line east wall', rect: [30.6, 8, 48, 9] }],
      areas: [{ label: 'Platform side', rect: [1, 10, 47, 17], people: 520 }, { label: 'Street side', rect: [1, 1, 47, 7], people: 80 }],
    }, ADULTS),
  },
];
