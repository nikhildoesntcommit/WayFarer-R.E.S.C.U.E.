import { describe, expect, it } from 'vitest';
import { parsePlanFile, planFileText } from '../../model/load';
import { scalePlan } from '../../draw/tools';
import { buildCameraPlan, buildScannedPlan } from '../planBuilder';
import { Ingest } from '../room/evidence';
import { reconstructRoom } from '../room/reconstruct';
import { practiceRoom, simulateScan } from '../room/simulate';
import { describeDevice, scanInfoFromCorners, scanQualityRows, scanVerdict, withCalibration } from '../scanInfo';

function practiceScan() {
  const ing = new Ingest();
  const s = simulateScan(practiceRoom(), ing);
  while (!s.step(50)) { /* walk the whole loop */ }
  return reconstructRoom(ing.evidence, { squareUp: true });
}

describe('scan quality report (SCAN-09)', () => {
  it('describes the device by kind and browser only', () => {
    expect(describeDevice('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36')).toBe('Android phone, Chrome 131');
    expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('iPhone, Safari 18');
    expect(describeDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toBe('Windows computer, Edge 131');
    expect(describeDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Mac, Firefox 133');
    expect(describeDevice('something else')).toBe('Unknown device, unknown browser');
  });

  it('a room scan records method, sensor, coverage, scatter, walls, which were inferred, samples and squaring', () => {
    const result = practiceScan();
    expect(result.ok).toBe(true);
    const plan = buildScannedPlan(result, { doors: result.openings.map(() => true), furniture: true, method: 'Practice scan (simulated room)', sensor: 'simulated', samples: 1234 });
    const info = plan.scanInfo!;
    expect(info.method).toBe('Practice scan (simulated room)');
    expect(info.sensor).toBe('simulated');
    expect(info.samples).toBe(1234);
    expect(info.walls).toBe(result.edges.length);
    expect(info.inferredWalls).toEqual(result.edges.flatMap((e, i) => (e.inferred ? [i + 1] : [])));
    expect(info.wallSupport).toBeCloseTo(result.quality.measuredShare, 9);
    expect(info.rmsM).toBeCloseTo(result.quality.rmsM, 9);
    expect(info.squared).toBe(true);
    expect(info.device).toBeUndefined(); // a simulated scan names no device
  });

  it('is saved in the plan file and read back unchanged', () => {
    const result = practiceScan();
    let plan = buildScannedPlan(result, { doors: [], furniture: false, method: 'Trace from one spot', sensor: 'orientation', samples: 900 });
    plan = { ...plan, scanInfo: { ...withCalibration(plan.scanInfo!, 4.8, 5), device: 'iPhone, Safari 18' } };
    const text = planFileText(plan);
    const back = parsePlanFile(text).plan;
    // numbers are kept at the file's precision (a millionth), everything else exactly; a second save changes nothing
    const { rmsM, wallSupport, calibration, ...rest } = plan.scanInfo!;
    expect(back.scanInfo).toMatchObject(rest);
    expect(back.scanInfo!.rmsM).toBeCloseTo(rmsM!, 6);
    expect(back.scanInfo!.wallSupport).toBeCloseTo(wallSupport!, 6);
    expect(back.scanInfo!.calibration!.scale).toBeCloseTo(calibration!.scale, 6);
    expect(planFileText(back)).toBe(text);
  });

  it('calibration is recorded, scales the scatter, and two calibrations multiply', () => {
    const info = { ...scanInfoFromCorners('Walk along the walls', 'motion', 4), rmsM: 0.04 };
    const once = withCalibration(info, 4.8, 5);
    expect(once.calibration).toEqual({ measuredM: 4.8, trueM: 5, scale: 5 / 4.8 });
    expect(once.rmsM).toBeCloseTo(0.04 * (5 / 4.8), 12);
    const twice = withCalibration(once, 5, 5.5);
    expect(twice.calibration!.scale).toBeCloseTo((5 / 4.8) * (5.5 / 5), 12);
    // scaling the plan keeps the record
    const plan = buildCameraPlan([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }, { x: 0, y: 3 }], 'Room', info);
    expect(scalePlan(plan, 1.1).scanInfo?.method).toBe('Walk along the walls');
  });

  it('the report says it in words, flags what needs checking, and leaves out what was not recorded', () => {
    const rows = (i: Parameters<typeof scanQualityRows>[0]) => Object.fromEntries(scanQualityRows(i).map((r) => [r.label, r]));
    const good = rows({ method: 'AR room scan', capturedAt: Date.UTC(2026, 11, 7, 10, 30), sensor: 'depth', device: 'Android phone, Chrome 131', wallSupport: 0.93, rmsM: 0.021, walls: 6, inferredWalls: [], squared: true, samples: 52000 });
    expect(good.Captured!.value).toBe('2026-12-07 10:30 UTC');
    expect(good.Coverage!.value).toBe('93 % of the outline is backed by wall measurements');
    expect(good.Coverage!.warn).toBe(false);
    expect(good['Wall scatter']!.value).toMatch(/^2\.1 cm/);
    expect(good['Inferred walls']!.value).toBe('none: all 6 walls were measured');
    expect(good.Calibration!.value).toBe('none: the scale is as the sensor measured it');
    const weak = rows({ method: 'Trace from one spot', capturedAt: 0, sensor: 'orientation', wallSupport: 0.55, rmsM: 0.09, walls: 5, inferredWalls: [2, 4] });
    expect(weak.Coverage!.warn).toBe(true);
    expect(weak['Wall scatter']!.warn).toBe(true);
    expect(weak['Inferred walls']!.value).toBe('walls 2 and 4 of 5 were drawn without measurements behind them: check them on site');
    expect(weak.Calibration!.warn).toBe(true); // a one-spot trace is only as true to scale as the typed phone height
    expect(rows({ method: 'Practice', capturedAt: 0, sensor: 'simulated' })['Measured by']!.warn).toBe(true);
    const typed = rows(scanInfoFromCorners('Type the size', 'typed', 4));
    expect(Object.keys(typed)).toEqual(['In short', 'Method', 'Measured by', 'Captured', 'Walls', 'Calibration']);
    expect(typed.Calibration!.value).toMatch(/not needed/);
  });

  it('opens with one plain sentence on how far to trust the plan', () => {
    const base = { method: 'AR room scan', capturedAt: 0, sensor: 'depth' as const, walls: 6 };
    expect(scanVerdict({ ...base, wallSupport: 0.95, rmsM: 0.02, inferredWalls: [] })).toEqual({ trust: 'good', text: 'Good: all 6 walls were measured. Check one wall with a tape: the scanner has not yet been tried against a tape on real phones.' });
    expect(scanVerdict({ ...base, wallSupport: 0.9, inferredWalls: [3] }).text).toBe('Usable with a check: wall 3 was guessed, not measured. Check that wall with a tape on site.');
    expect(scanVerdict({ ...base, wallSupport: 0.9, rmsM: 0.08, inferredWalls: [] }).text).toMatch(/^Usable with a check: the wall measurements were scattered \(8 cm\)/);
    expect(scanVerdict({ ...base, wallSupport: 0.7, inferredWalls: [2, 5] }).text).toBe('Rough: walls 2 and 5 were guessed, not measured. Measure them with a tape, or scan again, before relying on this plan.');
    expect(scanVerdict({ ...base, sensor: 'orientation' }).trust).toBe('rough');
    expect(scanVerdict({ ...base, sensor: 'orientation', calibration: { measuredM: 4, trueM: 4.1, scale: 1.025 }, wallSupport: 0.95, inferredWalls: [] }).text).toMatch(/^Good: .*checked with a tape\. Spot-check a doorway/);
    expect(scanVerdict({ ...base, sensor: 'simulated' }).trust).toBe('practice');
    expect(scanVerdict({ method: 'Type the size', capturedAt: 0, sensor: 'typed' }).trust).toBe('good');
  });
});
