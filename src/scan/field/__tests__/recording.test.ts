import { describe, expect, it } from 'vitest';
import { buildScannedPlan, innerOutline } from '../../planBuilder';
import { Ingest } from '../../room/evidence';
import { reconstructRoom } from '../../room/reconstruct';
import { DEPTH_GRID, ingestFrame, type ScanFrame } from '../../room/xr';
import { compareScan, judge, REFERENCE_FORMAT, type FieldReference } from '../compare';
import { decodeRecording, encodeRecording, RECORDING_FORMAT, replayRecording, type ScanRecording } from '../recording';

/**
 * A synthetic depth camera, the same as the browser test's: 1.4 m above the floor in the middle of a 6 m (x) by 4 m (z)
 * room, 2.8 m high, turning on the spot at three tilts. WebXR convention: y up, the camera looks along its -z.
 */
function frames(): ScanFrame[] {
  const f = 1 / Math.tan(Math.PI / 6);
  const P = [f / 0.75, 0, 0, 0, 0, f, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
  const out: ScanFrame[] = [];
  let t = 0;
  for (const tilt of [0.1, 0.35, 0.6]) {
    for (let yaw = 0; yaw < 2 * Math.PI + 0.3; yaw += 0.09) {
      const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
      // rotation: yaw about +y, then pitch down by tilt about the camera's x axis; columns = right, up, back
      const right = [cy, 0, -sy];
      const up = [sy * st, ct, cy * st];
      const back = [sy * ct, -st, cy * ct];
      const M = [...right, 0, ...up, 0, ...back, 0, 0, 1.4, 0, 1];
      const depth = new Float32Array(DEPTH_GRID.cols * DEPTH_GRID.rows);
      for (let r = 0; r < DEPTH_GRID.rows; r++)
        for (let c = 0; c < DEPTH_GRID.cols; c++) {
          const dx = (2 * ((c + 0.5) / DEPTH_GRID.cols) - 1) / P[0]!;
          const dy = (1 - 2 * ((r + 0.5) / DEPTH_GRID.rows)) / P[5]!;
          // world direction of the camera-space ray (dx, dy, -1)
          const wx = right[0]! * dx + up[0]! * dy - back[0]!;
          const wy = right[1]! * dx + up[1]! * dy - back[1]!;
          const wz = right[2]! * dx + up[2]! * dy - back[2]!;
          let s = Infinity;
          if (Math.abs(wx) > 1e-9) s = Math.min(s, 3 / Math.abs(wx));
          if (Math.abs(wz) > 1e-9) s = Math.min(s, 2 / Math.abs(wz));
          if (wy < -1e-9) s = Math.min(s, 1.4 / -wy);
          if (wy > 1e-9 && 1.4 + wy * s > 2.8) s = Math.min(s, 1.4 / wy);
          depth[r * DEPTH_GRID.cols + c] = 1.4 + wy * s >= 2.79 ? 0 : s; // depth along the forward axis = s
        }
      out.push({ t: (t += 120), cam: [0, 1.4, 0], M, P, depth });
    }
  }
  return out;
}

const reference: FieldReference = { format: REFERENCE_FORMAT, version: 1, room: 'synthetic 6 x 4', walls: [{ lengthM: 6 }, { lengthM: 4 }, { lengthM: 6 }, { lengthM: 4 }] };

describe('scan recordings (SCAN-01, SCAN-03)', () => {
  it('a recording replays to exactly the plan the live scan drew, and that plan meets the depth target in its room', async () => {
    const fr = frames();
    // live: frames as they arrive
    const ingest = new Ingest(1200);
    for (const f of fr) ingestFrame(f, ingest);
    ingest.settleFloor();
    const live = reconstructRoom(ingest.evidence, { squareUp: true });
    expect(live.ok).toBe(true);
    const livePlan = buildScannedPlan(live, { doors: live.openings.map(() => true), furniture: true, method: 'AR room scan' });

    const rec: ScanRecording = { format: RECORDING_FORMAT, version: 1, app: 'test', method: 'AR room scan', device: 'test', phone: 'Synthetic', startedAt: '2026-12-07T10:00:00Z', grid: DEPTH_GRID, frames: fr };
    const text = await encodeRecording(rec);
    const back = await decodeRecording(text);
    expect(back.frames).toHaveLength(fr.length);
    const replayed = replayRecording(back);
    expect(replayed.ok).toBe(true);
    if (!replayed.ok) return;
    expect(replayed.plan.buildingPerimeterWorld).toEqual(livePlan.buildingPerimeterWorld);

    const c = compareScan({ outline: innerOutline(replayed.plan), doors: [] }, reference);
    expect(c.walls).toHaveLength(4);
    for (const w of c.walls) expect(Math.abs(w.errorM)).toBeLessThan(0.08);
    expect(judge(c, 'depth').met).toBe(true);
  });

  it('keeps the phone’s light estimate, once a second, for setting the too-dark threshold from real rooms', async () => {
    const fr = frames().slice(0, 40).map((f, i) => ({ ...f, light: 0.3 + i * 0.001 }));
    const rec: ScanRecording = { format: RECORDING_FORMAT, version: 1, app: 'test', method: 'AR room scan', device: 'test', startedAt: '2026-12-07T10:00:00Z', grid: DEPTH_GRID, frames: fr };
    const text = await encodeRecording(rec);
    expect((JSON.parse(text) as { light: unknown[] }).light).toHaveLength(5); // 40 frames 120 ms apart: 4.8 s
    const back = await decodeRecording(text);
    const lit = back.frames.filter((f) => f.light !== undefined);
    expect(lit.map((f) => f.t)).toEqual([120, 1200, 2280, 3360, 4440]);
    expect(lit[1]!.light).toBeCloseTo(0.309, 4);
    // a recording without it reads as before
    expect((await decodeRecording(await encodeRecording({ ...rec, frames: frames().slice(0, 5) }))).frames.every((f) => f.light === undefined)).toBe(true);
  });

  it('refuses what it cannot read', async () => {
    await expect(decodeRecording('not json')).rejects.toThrow('not a scan recording');
    await expect(decodeRecording(JSON.stringify({ format: RECORDING_FORMAT, version: 9 }))).rejects.toThrow('newer');
  });
});
