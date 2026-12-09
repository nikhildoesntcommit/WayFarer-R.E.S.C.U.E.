/**
 * SYNTHETIC RoomPlan captures for the converter's tests, written as the plug-in writes them (capture.ts), in RoomPlan's
 * frame (metres, y up), turned and moved the way a phone's world frame is, with a few centimetres of disagreement
 * between walls. They are not recordings from a phone: recordings replace or join them once the owner has captured
 * real rooms (internal/notes/device-tests.md, "SCAN-23"). Run `npx vite-node scripts/roomplan-fixtures.ts` to write
 * the JSON files again.
 */
import type { RoomPlanCapture, RPObject, RPRoom, RPSurface } from '../../capture';

type P = [number, number];

/** a small seeded generator, so the files are the same every time */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

class Maker {
  private r: () => number;
  readonly cap: RoomPlanCapture;
  constructor(seed: number, private turnDeg: number, private move: [number, number, number], private noise = 0.02, device = 'Synthetic test capture (not a phone)') {
    this.r = rng(seed);
    this.cap = { format: 'wayfarer-roomplan', version: 1, capturedAt: Date.UTC(2026, 11, 9, 10, 0, 0), device, rooms: [], walls: [], doors: [], windows: [], openings: [], objects: [] };
  }
  uuid(): string {
    const h = () => Math.floor(this.r() * 16).toString(16).toUpperCase();
    const g = (n: number) => Array.from({ length: n }, h).join('');
    return `${g(8)}-${g(4)}-4${g(3)}-A${g(3)}-${g(12)}`;
  }
  private jit(s = this.noise) { return (this.r() * 2 - 1) * s; }
  /** plan (x, y) -> RoomPlan world (x, z), turned and moved like the phone's frame */
  private world(p: P): [number, number] {
    const a = (this.turnDeg * Math.PI) / 180;
    const x = p[0], z = -p[1];
    return [x * Math.cos(a) - z * Math.sin(a) + this.move[0], x * Math.sin(a) + z * Math.cos(a) + this.move[2]];
  }
  private tf(c: P, dir: P, y: number, tilt = 0): number[] {
    const [wx, wz] = this.world(c);
    const o = this.world([0, 0]);
    const d = this.world([dir[0], dir[1]]);
    let ux = d[0] - o[0], uz = d[1] - o[1];
    const a = (tilt * Math.PI) / 180;
    [ux, uz] = [ux * Math.cos(a) - uz * Math.sin(a), ux * Math.sin(a) + uz * Math.cos(a)];
    const L = Math.hypot(ux, uz);
    ux /= L; uz /= L;
    // column 1 = up; column 2 = column 0 x column 1 (the surface's normal)
    const nx = -uz, nz = ux;
    const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
    return [ux, 0, uz, 0, 0, 1, 0, 0, nx, 0, nz, 0, wx, this.move[1] + y, wz, 1].map(r6);
  }
  room(story: number, label: string | undefined, floor: P[] | null): string {
    const id = this.uuid();
    const r: RPRoom = { id, story, ...(label ? { label } : {}) };
    if (floor) r.floor = floor.map((p) => { const [x, z] = this.world(p); return [Math.round(x * 1e4) / 1e4, this.move[1], Math.round(z * 1e4) / 1e4]; });
    this.cap.rooms.push(r);
    return id;
  }
  /** a wall's face from a to b, `h` high, standing on the floor */
  wall(a: P, b: P, h: number, room?: string, story = 0, base = 0): string {
    const n = this.noise;
    const a2: P = [a[0] + this.jit(n), a[1] + this.jit(n)], b2: P = [b[0] + this.jit(n), b[1] + this.jit(n)];
    const c: P = [(a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2];
    const w = Math.hypot(b2[0] - a2[0], b2[1] - a2[1]);
    const id = this.uuid();
    const s: RPSurface = { id, w: Math.round(w * 1e4) / 1e4, h, d: 0, t: this.tf(c, [b2[0] - a2[0], b2[1] - a2[1]], base + h / 2), confidence: 'high', story, ...(room ? { room } : {}) };
    this.cap.walls.push(s);
    return id;
  }
  /** a door, window or opening `w` wide in wall `parent` (null: no parent recorded), centred on c */
  opening(kind: 'doors' | 'windows' | 'openings', parent: string | null, c: P, along: P, w: number, h: number, bottom: number, room?: string, story = 0): string {
    const id = this.uuid();
    const s: RPSurface = { id, w, h, d: 0, t: this.tf([c[0] + this.jit(0.01), c[1] + this.jit(0.01)], along, bottom + h / 2), confidence: 'high', story, ...(parent ? { parent } : {}), ...(room ? { room } : {}), ...(kind === 'doors' ? { isOpen: false } : {}) };
    this.cap[kind].push(s);
    return id;
  }
  object(category: string, c: P, along: P, w: number, h: number, d: number, room?: string, story = 0): string {
    const id = this.uuid();
    const o: RPObject = { id, category, w, h, d, t: this.tf(c, along, h / 2, this.jit(1)), confidence: 'medium', story, ...(room ? { room } : {}) };
    this.cap.objects.push(o);
    return id;
  }
}

const X: P = [1, 0], Y: P = [0, 1];

/** One room as a phone on iOS 16 gives it: no floor outline, no parent walls, no room ids. 5.2 x 4.1 m inside, 2.6 m high. */
export function singleRoom(): RoomPlanCapture {
  const m = new Maker(7, 23, [1.3, -1.45, -2.2]);
  const W = 5.2, D = 4.1, H = 2.6;
  m.wall([0, 0], [W, 0], H); m.wall([W, 0], [W, D], H); m.wall([W, D], [0, D], H); m.wall([0, D], [0, 0], H);
  m.opening('doors', null, [1.2, D], X, 0.92, 2.05, 0);
  m.opening('windows', null, [W, 2.0], Y, 1.4, 1.2, 0.9);
  m.object('table', [2.6, 2.0], X, 1.6, 0.75, 0.9);
  m.object('chair', [2.6, 1.2], X, 0.5, 0.9, 0.5);
  m.object('chair', [2.6, 2.8], X, 0.5, 0.9, 0.5);
  m.object('sofa', [4.4, 3.2], Y, 1.9, 0.8, 0.85);
  return m.cap;
}

/** Two rooms side by side, merged by StructureBuilder: the partition once, on its centre; floors and room labels (iOS 17). */
export function flatTwoRooms(): RoomPlanCapture {
  const m = new Maker(11, -8, [-4.0, -1.38, 3.1]);
  const H = 2.7, P = 0.12;
  const live: P[] = [[0, 0], [6, 0], [6, 4.5], [0, 4.5]], bed: P[] = [[6 + P, 0], [10 + P, 0], [10 + P, 4.5], [6 + P, 4.5]];
  const L = m.room(0, 'livingRoom', live), B = m.room(0, 'bedroom', bed);
  m.wall([0, 0], [6, 0], H, L); m.wall([0, 4.5], [0, 0], H, L);
  const south = m.wall([6, 4.5], [0, 4.5], H, L);
  m.wall([6 + P, 0], [10 + P, 0], H, B); m.wall([10 + P, 0], [10 + P, 4.5], H, B); m.wall([10 + P, 4.5], [6 + P, 4.5], H, B);
  const mid = m.wall([6 + P / 2, 0], [6 + P / 2, 4.5], H);
  m.opening('doors', south, [1.5, 4.5], X, 0.9, 2.05, 0, L);
  m.opening('doors', mid, [6 + P / 2, 3.6], Y, 0.8, 2.05, 0, L);
  m.opening('windows', m.cap.walls[1]!.id, [0, 2.25], Y, 1.2, 1.2, 0.9, L);
  m.opening('windows', m.cap.walls[4]!.id, [10 + P, 2.25], Y, 1.0, 1.1, 1.0, B);
  m.object('sofa', [3, 0.6], X, 2.1, 0.8, 0.9, L);
  m.object('table', [3, 2.5], X, 1.2, 0.75, 0.8, L);
  m.object('television', [3, 4.35], X, 1.2, 0.7, 0.1, L);
  m.object('bed', [8.1, 1.2], X, 1.6, 0.5, 2.0, B);
  m.object('storage', [9.7, 3.6], Y, 1.2, 2.0, 0.6, B);
  return m.cap;
}

/**
 * Two rooms captured one after the other and merged without joining the partition: it comes as two faces 14 cm apart,
 * each with the same doorway. A flight of stairs in the corridor, and a room on the floor above (story 1).
 */
export function officeTwoFaces(): RoomPlanCapture {
  const m = new Maker(23, 61, [0.4, -1.5, 0.2], 0.03);
  const H = 3.0, P = 0.14;
  const off: P[] = [[0, 0], [5, 0], [5, 4], [0, 4]], cor: P[] = [[5 + P, 0], [7 + P, 0], [7 + P, 4], [5 + P, 4]];
  const O = m.room(0, undefined, off), C = m.room(0, undefined, cor);
  m.wall([0, 0], [5, 0], H, O); m.wall([0, 4], [0, 0], H, O); m.wall([5, 4], [0, 4], H, O);
  const faceO = m.wall([5, 0], [5, 4], H, O);
  const faceC = m.wall([5 + P, 4], [5 + P, 0], H, C);
  m.wall([5 + P, 0], [7 + P, 0], H, C); m.wall([7 + P, 0], [7 + P, 4], H, C); m.wall([7 + P, 4], [5 + P, 4], H, C);
  m.opening('doors', faceO, [5, 1.0], Y, 0.9, 2.1, 0, O);
  m.opening('doors', faceC, [5 + P, 1.02], Y, 0.88, 2.1, 0, C);
  m.opening('openings', m.cap.walls[m.cap.walls.length - 1]!.id, [6 + P, 4], X, 1.4, 2.3, 0, C);
  m.object('table', [2.5, 2], X, 1.8, 0.75, 0.9, O);
  m.object('storage', [0.35, 2], Y, 1.8, 1.9, 0.5, O);
  m.object('stairs', [6.1, 1.4], Y, 2.4, 3.0, 1.0, C);
  const U = m.room(1, undefined, [[0, 0], [3, 0], [3, 3], [0, 3]]);
  for (const [a, b] of [[[0, 0], [3, 0]], [[3, 0], [3, 3]], [[3, 3], [0, 3]], [[0, 3], [0, 0]]] as [P, P][]) m.wall(a, b, 2.8, U, 1, 3.2);
  return m.cap;
}

export const FIXTURES = { 'single-room-ios16': singleRoom, 'flat-two-rooms': flatTwoRooms, 'office-two-faces': officeTwoFaces };
