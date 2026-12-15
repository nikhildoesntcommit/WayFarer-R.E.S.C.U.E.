import { describe, expect, it } from 'vitest';
import { polygonArea } from '../../../utils/geo';
import { Ingest } from '../../room/evidence';
import { practiceRoom, rect, simulateScan, type SimRoom } from '../../room/simulate';
import { RoomPlanFormatError } from '../capture';
import { convertCapture, readScan } from '../convert';
import { withoutSpikes } from '../net';

// SYNTHETIC scans as the app writes them when it nets a room with the camera alone: what was seen from where, in centimetres.
// The simulated phone's noise is ten times the AR scan's: about 4 cm at 1 m and 9 cm at 1.5 m before fusing.
type Look = { at: number[]; hits: number[] };
class Recorder extends Ingest {
  looks: Look[] = [];
  constructor(private dx = 0) { super(Infinity); }
  private cm = (v: number) => Math.round(v * 100);
  override pose(x: number, z: number) { this.looks.push({ at: [this.cm(x + this.dx), 140, this.cm(z)], hits: [] }); }
  override point(_x: number, _y: number, _z: number, px: number, py: number, pz: number) { this.looks[this.looks.length - 1]!.hits.push(this.cm(px + this.dx), this.cm(py), this.cm(pz)); }
  override settleFloor() { /* the file's reader does it */ }
}
const scan = (room: SimRoom, dx = 0, noise = 0.012): Look[] => { const r = new Recorder(dx), s = simulateScan(room, r, { noise }); while (!s.step(50)); return r.looks; };
const file = (rooms: Look[][], more: Record<string, unknown> = {}) => ({ format: 'wayfarer-net', version: 1, capturedAt: 1, device: 'Synthetic', rooms: rooms.map((looks) => ({ looks })), ...more });
const open = (raw: unknown) => convertCapture(readScan(raw));
const areaOf = (cap: ReturnType<typeof readScan>) => polygonArea(cap.rooms[0]!.floor!.map(([x, , z]) => ({ x, y: -z })));

describe('a room netted with the camera alone', () => {
  const L = scan(practiceRoom());

  it('an L-shaped room: its walls, height and furniture, with no corner marked', () => {
    const raw = file([L]), { plan, report } = open(raw);
    expect(report).toMatchObject({ rooms: 1, walls: 6, furniture: 2 });
    expect(areaOf(readScan(raw))).toBeGreaterThan(54 * 0.97);
    expect(areaOf(readScan(raw))).toBeLessThan(54 * 1.03);
    expect(plan.container!.heightM).toBeCloseTo(2.9, 1);
    for (const h of plan.obstacleHeights!) expect(Math.abs(h! - 0.75)).toBeLessThan(0.1);
    expect(plan.scanInfo!.note).toContain('the camera alone');
    // only the capture is kept with the plan, not every look
    expect(plan.scanEvidence!.length).toBeLessThan(20_000);
  });

  it('a gap in the net is only a question; a way out marked there is certain', () => {
    const [gap] = open(file([L])).report.doorChecks;
    expect(gap).toMatchObject({ verdict: 'ask', isExit: true });
    expect(gap!.why).toContain('tall window');
    expect(Math.abs(gap!.widthM - 1)).toBeLessThan(0.16);
    const marked = open(file([L], { doors: [{ id: 'mine', a: [6.62, 0, 0.02], b: [7.6, 0, -0.03], exit: true }] })).report.doorChecks;
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatchObject({ id: 'mine', verdict: 'door', isExit: true });
  });

  it('carried through a wall there is a doorway, even if it was never seen open', () => {
    const shut = { polygon: rect(5, 4), wallHeightM: 2.6, doors: [], boxes: [] };
    const looks = scan(shut);
    expect(open(file([looks])).report.doorChecks).toHaveLength(0);
    const out = [3.4, 3.8, 4.4, 4.8, 5.3, 5.9].map((x) => ({ at: [Math.round(x * 100), 140, -200], hits: [] }));
    const [door] = open(file([[...looks, ...out]])).report.doorChecks;
    expect(door).toMatchObject({ verdict: 'door', why: 'The phone was carried through it.', widthM: 0.9 });
  });

  it('a sofa and a table in an L stay two blocks, with the floor between them free', () => {
    const room: SimRoom = { polygon: rect(7, 6), wallHeightM: 2.6, doors: [], boxes: [{ x0: 1.8, y0: 1.8, x1: 4.6, y1: 2.6, h: 0.8 }, { x0: 1.8, y0: 2.7, x1: 2.6, y1: 4.4, h: 0.8 }] };
    const { plan } = open(file([scan(room)]));
    const covered = plan.obstaclesWorld.reduce((s, o) => s + polygonArea(o), 0);
    expect(plan.obstaclesWorld.length).toBeGreaterThanOrEqual(2);
    expect(covered).toBeLessThan(5.5); // 3.6 m² of furniture; one box round both would be 7.3 m²
  });

  it('a needle in the outline is left out; real corners stay', () => {
    const L6 = practiceRoom().polygon;
    expect(withoutSpikes(L6)).toEqual(L6);
    expect(withoutSpikes([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 4 }, { x: 3, y: 4 }, { x: 2.8, y: 1.5 }, { x: 2.6, y: 4 }, { x: 0, y: 4 }])).toHaveLength(6);
  });

  it('two rooms, one after the other: the wall between them is one wall, its door an inside one', () => {
    const a: SimRoom = { polygon: rect(5, 4), wallHeightM: 2.6, doors: [{ edge: 1, from: 1.5, to: 2.5 }], boxes: [] };
    const b: SimRoom = { polygon: rect(4, 4), wallHeightM: 2.6, doors: [{ edge: 3, from: 1.5, to: 2.5 }], boxes: [] };
    const { plan, report } = open(file([scan(a), scan(b, 5.1)]));
    expect(report).toMatchObject({ rooms: 2, walls: 7 });
    expect(plan.doors).toHaveLength(1);
    expect(plan.doors[0]!.isExit).toBe(false);
    expect(report.doorChecks[0]!.verdict).toBe('door');
  });

  it('says what is wrong with a scan that saw too little, or a file that is not one', () => {
    expect(() => readScan(file([L.slice(0, 3)]))).toThrow(RoomPlanFormatError);
    expect(() => readScan(file([]))).toThrow(/too little/);
    expect(() => readScan({ ...file([L]), version: 2 })).toThrow(/format 2/);
    expect(() => readScan(file([[{ at: ['x', 1, 2], hits: [1] } as unknown as Look]]))).toThrow(RoomPlanFormatError);
  });
});
