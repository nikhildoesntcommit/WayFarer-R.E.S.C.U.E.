import { describe, expect, it, vi } from 'vitest';
import { LineSplitter, parseScoutLine } from '../protocol';
import { analyseDrill } from '../drill';
import { DEFAULT_ROOM, floorLimit, mostThatFit, peopleIn, quickRun, roomPlan, safeOccupancy, withPeople } from '../occupancy';
import { TEMPLATES } from '../../templates/catalogue';
import { connectManual } from '../sources';
import type { ScoutMessage } from '../protocol';
import { useScout } from '../store';

describe('S.C.O.U.T. line protocol', () => {
  it('reads a crossing', () => {
    const m = parseScoutLine('{"scout":1,"id":"SCOUT-1","ev":"in","seq":12,"ms":53120,"occ":7,"in":10,"out":3,"cap":30}');
    expect(m).toMatchObject({ id: 'SCOUT-1', ev: 'in', seq: 12, occ: 7, in: 10, out: 3, cap: 30, dA: null });
  });
  it('ignores boot noise, debug text and other JSON', () => {
    expect(parseScoutLine('ets Jan  8 2013,rst cause:2, boot mode:(3,6)')).toBeNull();
    expect(parseScoutLine('{"scout":2,"ev":"in"}')).toBeNull();
    expect(parseScoutLine('{"scout":1,"ev":"jump"}')).toBeNull();
    expect(parseScoutLine('{"scout":1,"ev":"in"')).toBeNull();
    expect(parseScoutLine('[1,2]')).toBeNull();
  });
  it('never reports a negative count', () => {
    expect(parseScoutLine('{"scout":1,"ev":"hb","occ":-3}')!.occ).toBe(0);
  });
  it('joins lines cut across serial chunks', () => {
    const s = new LineSplitter();
    expect(s.push('{"scout":1,"ev":"in",')).toEqual([]);
    expect(s.push('"occ":1}\r\n{"scout":1,"ev":"out","occ":0}\n{"sc')).toEqual(['{"scout":1,"ev":"in","occ":1}', '{"scout":1,"ev":"out","occ":0}']);
    expect(s.push('out":1,"ev":"hb"}\n')).toEqual(['{"scout":1,"ev":"hb"}']);
  });
});

describe('a timed drill', () => {
  it('measures first and last out, flow and door use', () => {
    // 11 people out, one every 2 s from 20 s after the alarm, through a 0.9 m door
    const exits = Array.from({ length: 11 }, (_, k) => 1000 + 20_000 + k * 2000);
    const r = analyseDrill({ startMs: 1000, exitTimesMs: exits, occupantsAtStart: 12, doorWidthM: 0.9 });
    expect(r.people).toBe(11);
    expect(r.leftInside).toBe(1);
    expect(r.firstOutS).toBeCloseTo(20);
    expect(r.lastOutS).toBeCloseTo(40);
    expect(r.meanFlowPps).toBeCloseTo(0.5);
    expect(r.peakFlowPps).toBeCloseTo(0.5); // 5 people in any 10 s
    expect(r.modelDoorPps).toBeCloseTo(0.78); // (0.9 − 0.3) × 1.3
    expect(r.peakSpecificFlow).toBeCloseTo(0.5 / 0.6);
    expect(r.curve[r.curve.length - 1]).toEqual([40, 11]);
  });
  it('ignores crossings before the alarm and copes with nobody leaving', () => {
    const r = analyseDrill({ startMs: 5000, exitTimesMs: [1000, 2000], occupantsAtStart: 3, doorWidthM: 1 });
    expect(r.people).toBe(0);
    expect(r.firstOutS).toBeNull();
    expect(r.meanFlowPps).toBeNull();
    expect(r.leftInside).toBe(3);
  });
});

describe('from a head count to an estimate', () => {
  it('builds a valid one-door room and puts exactly n people in it', () => {
    const p = roomPlan(DEFAULT_ROOM, 20);
    expect(p.doors.length).toBe(1);
    expect(peopleIn(withPeople(p, 37))).toBe(37);
    expect(peopleIn(withPeople(p, 0))).toBe(0);
  });
  it('spreads a count over several areas in proportion', () => {
    const t = TEMPLATES.find((x) => x.id === 'classroom-block')!.build();
    const q = withPeople(t, 50);
    expect(peopleIn(q)).toBe(50);
    expect(q.clusters.every((c) => c.people >= 12 && c.people <= 13)).toBe(true);
  });
  it('more people take longer, a second door helps, and drilled people leave sooner', () => {
    const one = roomPlan({ ...DEFAULT_ROOM, response: 'typical' });
    const two = roomPlan({ ...DEFAULT_ROOM, response: 'typical', secondDoorWidthM: 1.2 });
    const drilled = roomPlan({ ...DEFAULT_ROOM, response: 'drilled' });
    const a = quickRun(one, 10, 16)!;
    const b = quickRun(one, 80, 16)!;
    expect(b.p50).toBeGreaterThan(a.p50);
    expect(quickRun(two, 80, 16)!.p50).toBeLessThan(b.p50);
    expect(quickRun(drilled, 10, 16)!.p95).toBeLessThan(a.p95);
    expect(quickRun(one, 0)).toBeNull();
  });
  it('finds the largest crowd that gets out in time', () => {
    const p = roomPlan({ ...DEFAULT_ROOM, response: 'drilled' });
    const safe = safeOccupancy(p, 150, 12, 120)!;
    expect(safe).toBeGreaterThan(5);
    expect(quickRun(p, safe, 12)!.p95).toBeLessThanOrEqual(150);
    expect(safeOccupancy(p, 4, 12, 120)).toBeNull();
  });
  it('limits the safe number by floor space', () => {
    expect(floorLimit({ ...DEFAULT_ROOM, widthM: 8, depthM: 6, areaPerPersonM2: 1 })).toBe(35); // 7 × 5 m of floor
    expect(floorLimit({ ...DEFAULT_ROOM, areaPerPersonM2: 2 })).toBe(17);
  });
});

describe('a count that cannot be right', () => {
  it('knows how many people can stand in the room at all', () => {
    expect(mostThatFit(roomPlan({ ...DEFAULT_ROOM, widthM: 8, depthM: 6 }))).toBe(189); // 35 m² at 5.4 people per m²
  });
  it('a typed count that goes down in a drill is that many people out', async () => {
    vi.useFakeTimers();
    try {
      await useScout.getState().connect('manual', '20');
      vi.advanceTimersByTime(1);
      useScout.getState().startDrill();
      await useScout.getState().send('set 12');
      expect(useScout.getState().drill!.exits).toHaveLength(8);
      expect(useScout.getState().crossings).toHaveLength(2);
      await useScout.getState().disconnect();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('the typed-in count', () => {
  it('is one entry, not a crowd walking in within the same second', async () => {
    vi.useFakeTimers();
    try {
      const got: ScoutMessage[] = [];
      const link = connectManual({ onMessage: (m) => got.push(m), onClosed: () => {} }, 5);
      vi.advanceTimersByTime(1);
      expect(got.filter((m) => m.ev === 'set')).toHaveLength(1);
      expect(got[got.length - 1]).toMatchObject({ ev: 'set', occ: 5, in: 0 });
      await link.send('set 2');
      expect(got.filter((m) => m.ev === 'in' || m.ev === 'out')).toHaveLength(0);
      expect(got[got.length - 1]).toMatchObject({ ev: 'set', occ: 2 });
      await link.send('sim out');
      expect(got[got.length - 1]).toMatchObject({ ev: 'out', occ: 1, out: 1 });
      await link.send('set 99999');
      expect(got[got.length - 1]!.occ).toBe(999);
      await link.send('reset');
      expect(got[got.length - 1]).toMatchObject({ ev: 'reset', occ: 0 });
      await link.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
