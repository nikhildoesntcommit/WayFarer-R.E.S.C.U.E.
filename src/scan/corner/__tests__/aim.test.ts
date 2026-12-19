import { describe, expect, it } from 'vitest';
import { SeededRandom } from '../../../utils/seeds';
import type { WorldPoint } from '../../../types';
import { ARM_M, cameraAim, computeCornerPosition } from '../../geometry';
import { squareFit, wallLengths } from '../model';

const R = Math.PI / 180;

/** The three angles a phone reports when its camera looks at a floor point with the phone rolled by `roll` degrees. */
function anglesFor(target: WorldPoint, h: number, roll: number): { alpha: number; beta: number; gamma: number } {
  const reach = Math.hypot(target.x, target.y) - ARM_M;
  const az = Math.atan2(target.x, target.y), below = Math.atan2(h, reach);
  // device axes in the world: z points back at the person, x to the phone's right, then rolled about the camera axis
  const back = [-Math.sin(az) * Math.cos(below), -Math.cos(az) * Math.cos(below), Math.sin(below)];
  const right0 = [Math.cos(az), -Math.sin(az), 0];
  const up0 = [back[1]! * right0[2]! - back[2]! * right0[1]!, back[2]! * right0[0]! - back[0]! * right0[2]!, back[0]! * right0[1]! - back[1]! * right0[0]!];
  const c = Math.cos(roll * R), s = Math.sin(roll * R);
  const X = right0.map((v, i) => v * c + up0[i]! * s), Y = right0.map((v, i) => -v * s + up0[i]! * c);
  // R = Rz(alpha) Rx(beta) Ry(gamma): its last row is (-cosB sinG, sinB, cosB cosG), its middle column (-sinA cosB, cosA cosB, sinB)
  const beta = Math.asin(Y[2]!), gamma = Math.atan2(-X[2]!, back[2]!), alpha = Math.atan2(-Y[0]!, Y[1]!);
  return { alpha: alpha / R, beta: beta / R, gamma: gamma / R };
}

const measure = (t: WorldPoint, h: number, roll: number, dAz = 0, dPitch = 0): WorldPoint => {
  const a = anglesFor(t, h, roll), aim = cameraAim(a.alpha, a.beta, a.gamma);
  const r = computeCornerPosition({ beta: 90 - aim.belowDeg + dPitch, headingDeg: aim.azimuthDeg + dAz, phoneHeightM: h, armM: ARM_M, videoWidth: 2, videoHeight: 2, tapX: 1, tapY: 1 });
  return { x: r.x, y: r.y };
};

/** the angle between two walls at each corner, degrees */
const corners = (p: WorldPoint[]): number[] => p.map((b, i) => {
  const a = p[(i - 1 + p.length) % p.length]!, c = p[(i + 1) % p.length]!;
  const t = Math.abs(Math.atan2(a.y - b.y, a.x - b.x) - Math.atan2(c.y - b.y, c.x - b.x)) / R;
  return t > 180 ? 360 - t : t;
});

const rect: WorldPoint[] = [{ x: -2.6, y: -1.7 }, { x: 3.4, y: -1.7 }, { x: 3.4, y: 2.3 }, { x: -2.6, y: 2.3 }]; // 6 m x 4 m, standing off centre
const ell: WorldPoint[] = [{ x: -3, y: -2 }, { x: 4, y: -2 }, { x: 4, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 4 }, { x: -3, y: 4 }];

describe('where the camera points', () => {
  it('is the plain compass direction and tilt when the phone is upright', () => {
    expect(cameraAim(0, 60, 0).azimuthDeg).toBeCloseTo(0, 6);
    expect(cameraAim(0, 60, 0).belowDeg).toBeCloseTo(30, 6);
    expect(cameraAim(270, 60, 0).azimuthDeg).toBeCloseTo(90, 6);
  });

  it('finds every corner exactly, however the phone is rolled in the hand', () => {
    for (const roll of [-25, -8, 0, 6, 20]) for (const t of rect) {
      const m = measure(t, 1.4, roll);
      expect(Math.hypot(m.x - t.x, m.y - t.y), `roll ${roll}`).toBeLessThan(1e-6);
    }
  });
});

describe('square rooms come out square', () => {
  const scan = (room: WorldPoint[], seed: number, azSd: number, pitchSd: number): WorldPoint[] => {
    const rng = new SeededRandom(seed);
    return room.map((t) => measure(t, 1.4, 12 * rng.normal(), azSd * rng.normal(), pitchSd * rng.normal()));
  };

  it('a rectangle aimed at by hand is a rectangle, to within a few centimetres on average', () => {
    const err: number[] = [];
    for (let seed = 1; seed <= 200; seed++) {
      const f = squareFit(scan(rect, seed, 2, 0.6));
      expect(f.squared).toBe(true);
      for (const a of corners(f.corners)) expect(a).toBeCloseTo(90, 6);
      const L = wallLengths(f.corners);
      err.push(Math.abs(L[0]! - 6), Math.abs(L[1]! - 4));
    }
    expect(err.reduce((a, b) => a + b, 0) / err.length).toBeLessThan(0.15);
  });

  it('still does so when the aim was poor, where it used to give up and leave a parallelogram', () => {
    let skewed = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const raw = scan(rect, seed, 6, 1.2);
      if (corners(raw).some((a) => Math.abs(a - 90) > 12)) skewed++;
      for (const a of corners(squareFit(raw).corners)) expect(a).toBeCloseTo(90, 6);
    }
    expect(skewed).toBeGreaterThan(10); // the case being tested does occur
  });

  it('squares an L-shaped room too', () => {
    for (let seed = 1; seed <= 100; seed++) {
      const f = squareFit(scan(ell, seed, 2, 0.6));
      expect(f.squared).toBe(true);
      for (const a of corners(f.corners)) expect(Math.abs(a - 90)).toBeLessThan(1e-6);
    }
  });

  it('keeps a wall that really runs at a slant, and squares the rest', () => {
    const cut: WorldPoint[] = [{ x: -3, y: -2 }, { x: 3, y: -2 }, { x: 3, y: 1 }, { x: 1, y: 3 }, { x: -3, y: 3 }];
    const f = squareFit(scan(cut, 4, 1, 0.3));
    const a = corners(f.corners);
    expect(a[0]).toBeCloseTo(90, 6);
    expect(a[1]).toBeCloseTo(90, 6);
    expect(a[2]).toBeGreaterThan(115);
    expect(a[3]).toBeGreaterThan(115);
  });

  it('leaves a triangle alone', () => {
    const t = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1, y: 3 }];
    expect(squareFit(t).corners).toBe(t);
  });
});
