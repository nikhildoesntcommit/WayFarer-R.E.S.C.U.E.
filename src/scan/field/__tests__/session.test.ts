import { describe, expect, it } from 'vitest';
import { placeDoor, rebuildPlan } from '../../../draw/tools';
import { planFileText } from '../../../model/load';
import { buildCameraPlan } from '../../planBuilder';
import { scanInfoFromCorners } from '../../scanInfo';
import { REFERENCE_FORMAT, type FieldReference } from '../compare';
import { compareAll, FieldFileError, parseReference, readScanFile, resultsMarkdown, summarise, targetClassOf } from '../session';

const reference: FieldReference = { format: REFERENCE_FORMAT, version: 1, room: 'Room 12', walls: [{ lengthM: 6 }, { lengthM: 4 }, { lengthM: 6 }, { lengthM: 4 }], doors: [{ wall: 1, fromCornerM: 0.5, widthM: 0.9 }], diagonals: [{ from: 0, to: 2, lengthM: 7.215 }], ceilingM: [2.8, 2.8] };

/** a plan file as the typed-size method would save it: the room 2 % too long one way, one door */
function planFile(k: number): string {
  // the reference walks A (0,0) east 6 m to B, then south: the scan is the same room seen from above with y up
  const corners = [{ x: 0, y: 0 }, { x: 6 * k, y: 0 }, { x: 6 * k, y: 4 }, { x: 0, y: 4 }];
  let plan = buildCameraPlan(corners, 'Room 12', scanInfoFromCorners('Type the size', 'typed', 4));
  // reference wall BC is the east wall, B its north end: the door's centre is 0.5 + 0.45 m south of (6k, 4)
  const seg = plan.wallSegments!.find((s) => Math.abs(s.a.x - s.b.x) < 1e-9 && s.a.x > 1)!;
  const d = placeDoor(plan, seg.id, { x: seg.a.x, y: 4 - 0.95 }, 0.9)!;
  plan = rebuildPlan({ ...plan, doors: [...plan.doors, d] });
  return planFileText(plan);
}

describe('a field session turned into results (SCAN-01)', () => {
  it('reads a reference sheet, and says plainly what is wrong with a bad one', () => {
    expect(parseReference(JSON.stringify(reference))).toEqual(reference);
    expect(() => parseReference('{')).toThrow(FieldFileError);
    expect(() => parseReference(JSON.stringify({ ...reference, walls: [{ lengthM: 3 }, { lengthM: 3 }] }))).toThrow('from 3 to 60 walls');
    expect(() => parseReference(JSON.stringify({ ...reference, walls: [{ lengthM: -1 }, { lengthM: 3 }, { lengthM: 3 }] }))).toThrow("Wall 1's length");
    expect(() => parseReference(JSON.stringify({ ...reference, doors: [{ wall: 1, fromCornerM: 3.5, widthM: 0.9 }] }))).toThrow('does not fit');
  });

  it('holds each scan to the target of its kind of method', () => {
    expect(targetClassOf('depth')).toBe('depth');
    expect(targetClassOf('rays')).toBe('depth');
    expect(targetClassOf('orientation')).toBe('no-ar');
    expect(targetClassOf('typed')).toBe('no-ar');
    expect(targetClassOf('lidar')).toBe('lidar');
  });

  it('a saved plan file is compared as it was saved, and the tables say what it scored', async () => {
    const good = await readScanFile('room-12/room12-typed-pixel7-1.json', planFile(1.02));
    expect(good.phone).toBe('pixel7');
    expect(good.cls).toBe('no-ar');
    const bad = await readScanFile('room-12/room12-typed-pixel7-2.json', planFile(1.09));
    const notScan = await readScanFile('room-12/room12-typed-pixel7-3.json', '{"nonsense":1}').catch((e: Error) => e);
    expect(notScan).toBeInstanceOf(Error);
    const rows = compareAll(reference, [good, bad]);
    expect(rows[0]!.comparison!.walls.find((w) => w.wall === 'AB')!.relative).toBeCloseTo(0.02, 6);
    expect(rows[0]!.comparison!.doors.found).toHaveLength(1);
    expect(rows[0]!.verdict!.met).toBe(true);
    expect(rows[1]!.verdict!.met).toBe(false);
    const [g] = summarise(rows);
    expect(g).toMatchObject({ room: 'Room 12', method: 'Type the size', phone: 'pixel7', repeats: 2, met: 1, doorsFound: 2, doorsTotal: 2 });
    const md = resultsMarkdown([reference], rows, { appVersion: 'test', generatedBy: 'test' });
    expect(md).not.toContain('No field measurement has been made yet');
    expect(md).toContain('| Room 12 | Type the size | pixel7 | typed | 2 |');
    expect(md).toContain('1 of 2 |');
    expect(md).toContain('room-12/room12-typed-pixel7-2.json');
  });

  it('with no data the document says so', () => {
    expect(resultsMarkdown([], [], { appVersion: 'test', generatedBy: 'test' })).toContain('No field measurement has been made yet');
  });
});
