/**
 * Tests to carry out with real people in real rooms, each set up so that the app can be asked the same question. The
 * figures under `predicted` in field-tests.json are the app's own answers (`npm run field:predict` writes them); nothing in
 * this file is a measurement.
 */
import { RESPONSE_PRESETS, UNCERTAINTY } from '../constants';
import { buildSimContext } from '../engine/agents';
import { roomReactionS } from '../engine/reaction';
import { runTrial } from '../engine/pipeline';
import { buildFromSpec, type TemplateSpec } from '../templates/catalogue';
import type { GroupMix, Plan } from '../types';
import { percentileSorted } from '../utils/stats';
import PREDICTED from './field-tests.json';

export interface FieldTest {
  id: 'walk' | 'door' | 'class' | 'class-two' | 'reaction' | 'scan' | 'scout';
  title: string;
  /** what has to be there before starting */
  need: string;
  steps: string[];
  /** what is written down, and its unit */
  record: string;
  unit: string;
  repeats: number;
}

export const FIELD_TESTS: FieldTest[] = [
  {
    id: 'walk', title: 'Walking speed', unit: 's', repeats: 5,
    need: 'A clear corridor, a tape measure, two strips of tape 10 m apart, a stopwatch.',
    steps: ['Start each walker 2 m before the first strip, so that they cross it at full pace.', 'Ask for an ordinary walk to the next lesson, not a race.', 'Time from the first strip to the second. Use five different people.'],
    record: 'Time for 10 m',
  },
  {
    id: 'door', title: 'Flow through one door', unit: 's', repeats: 3,
    need: '30 pupils, a door with 0.90 m clear width, a phone filming the door from the side.',
    steps: ['Gather everyone on one side, filling about 4 × 4 m in front of the door.', 'At a hand signal everyone walks out. Nobody pushes or holds the door.', 'From the film, time from the first person crossing the door line to the thirtieth.'],
    record: 'First person to thirtieth',
  },
  {
    id: 'class', title: 'A class leaves by one door', unit: 's', repeats: 3,
    need: 'A classroom of about 8 × 6 m with its desks, 40 pupils seated, one 0.90 m door open, the bell.',
    steps: ['Lock or guard any second door.', 'Ring the bell during a lesson. Bags stay behind.', 'Time from the bell to the last person crossing the door line.'],
    record: 'Bell to last person',
  },
  {
    id: 'class-two', title: 'The same class with two doors', unit: 's', repeats: 3,
    need: 'The room and class of the test above, with a second 0.90 m door open.',
    steps: ['Change nothing but the second door.', 'Alternate with the one-door test, so that practice does not favour either.', 'Time from the bell to the last person out of either door.'],
    record: 'Bell to last person',
  },
  {
    id: 'reaction', title: 'Reaction to an unexpected bell', unit: 's', repeats: 5,
    need: 'Permission from the school, one observer in each of five classrooms, the alarm bell.',
    steps: ['Tell the staff that a drill will come this week, but not when. Tell the pupils nothing.', 'Each observer starts a stopwatch at the bell and stops it when the first pupil walks towards the door.', 'Record one time for each room.'],
    record: 'Bell to first step towards the door',
  },
  {
    id: 'scan', title: 'Accuracy of a scan', unit: 'm', repeats: 5,
    need: 'A phone, a tape measure, five rooms of different sizes.',
    steps: ['Tape the longest wall, and the height of the phone above the floor.', 'Scan the room without correcting anything.', 'Record the scanned length less the taped length for each room.'],
    record: 'Scan minus tape, longest wall',
  },
  {
    id: 'scout', title: 'Accuracy of S.C.O.U.T.', unit: 'people', repeats: 3,
    need: 'The sensor in a doorway, 50 crossings at an ordinary pace, one person counting by hand.',
    steps: ['Walk through one at a time for the first run.', 'For the second and third, walk in a line at arm\'s length.', 'Record the number S.C.O.U.T. counted out of 50.'],
    record: 'Counted, of 50',
  },
];

export interface Prediction { typical: number; low: number; high: number }
export const PREDICTIONS = PREDICTED as Record<FieldTest['id'], Prediction>;

const PUPILS: GroupMix = { adult: 1, child: 0, elderly: 0, wheelchair: 0 };
/** A classroom of 8 × 6 m: four rows of desks with a centre aisle, clear at the front and the back. */
function classroom(twoDoors: boolean): Plan {
  const desks = [1.5, 2.5, 3.5, 4.5].flatMap((y, i) => [
    { label: `Desks ${i + 1}a`, rect: [0.9, y, 3.4, y + 0.4] as [number, number, number, number] },
    { label: `Desks ${i + 1}b`, rect: [4.6, y, 7.1, y + 0.4] as [number, number, number, number] },
  ]);
  const doors: TemplateSpec['doors'] = [{ id: 'front', wall: 's', at: [7.2, 0], width: 0.9 }];
  if (twoDoors) doors.push({ id: 'back', wall: 'n', at: [7.2, 6], width: 0.9 });
  return buildFromSpec('Classroom', {
    walls: { s: [0, 0, 8, 0], e: [8, 0, 8, 6], n: [8, 6, 0, 6], w: [0, 6, 0, 0] }, doors, obstacles: desks, response: 'typical',
    areas: [{ label: 'Class', rect: [0.9, 1.4, 7.1, 5.6], people: 40 }],
  }, PUPILS);
}
function crowdAtDoor(): Plan {
  return buildFromSpec('Door', {
    walls: { s: [0, 0, 8, 0], e: [8, 0, 8, 6], n: [8, 6, 0, 6], w: [0, 6, 0, 0] }, doors: [{ id: 'door', wall: 's', at: [4, 0], width: 0.9 }], response: 'immediate',
    areas: [{ label: 'Crowd', rect: [2, 0.5, 6, 4.5], people: 30 }],
  }, PUPILS);
}

const band = (v: number[]): Prediction => {
  const s = Float64Array.from(v).sort();
  const r = (x: number) => Math.round(x * 10) / 10;
  return { typical: r(percentileSorted(s, 50)), low: r(percentileSorted(s, 5)), high: r(percentileSorted(s, 95)) };
};

/** The app's answers: for each test a typical value and the range that holds nine results in ten. */
export function predict(trials = 200): Record<FieldTest['id'], Prediction> {
  const times = (plan: Plan, f: (t: number[]) => number) => { const ctx = buildSimContext(plan); return band(Array.from({ length: trials }, (_, k) => f([...runTrial(ctx, plan.masterSeed, k, { trace: false }).evacuationTimes].sort((a, b) => a - b)))); };
  // walking: 10 m at a speed drawn from the adult distribution (mean 1.34, sd 0.26 m/s); reaction: the "typical"
  // delay of the classroom above, with the spread between rooms and between buildings together
  const z = 1.645, r = (x: number) => Math.round(x * 10) / 10, spread = Math.exp(z * Math.hypot(RESPONSE_PRESETS.typical.sigma, UNCERTAINTY.preMovementSigma)), room = roomReactionS('typical', 48);
  return {
    walk: { typical: r(10 / 1.34), low: r(10 / (1.34 + z * 0.26)), high: r(10 / (1.34 - z * 0.26)) },
    door: times(crowdAtDoor(), (t) => t[t.length - 1]! - t[0]!),
    class: times(classroom(false), (t) => t[t.length - 1]!),
    'class-two': times(classroom(true), (t) => t[t.length - 1]!),
    reaction: { typical: r(room), low: r(room / spread), high: r(room * spread) },
    // an aim one degree out, phone 1.4 m up, corner 4 m away: (h² + d²)/h × 1° = 0.22 m at each end of the wall
    scan: { typical: 0, low: -0.3, high: 0.3 },
    // not a forecast: a perfect count
    scout: { typical: 50, low: 50, high: 50 },
  };
}
