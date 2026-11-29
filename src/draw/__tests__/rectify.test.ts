import { describe, expect, it } from 'vitest';
import { applyH, homography, rectify, rectifiedSize } from '../rectify';

describe('squaring up a photographed plan (EDIT-18)', () => {
  it('the transform takes each corner exactly where it should go', () => {
    const from = [{ x: 12, y: 30 }, { x: 180, y: 8 }, { x: 196, y: 170 }, { x: 4, y: 150 }];
    const to = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 160 }, { x: 0, y: 160 }];
    const H = homography(from, to)!;
    from.forEach((p, i) => { const q = applyH(H, p); expect(q.x).toBeCloseTo(to[i]!.x, 6); expect(q.y).toBeCloseTo(to[i]!.y, 6); });
  });

  it('a grid photographed at an angle comes out square: its lines straight and evenly spaced again', () => {
    // a 10 x 10 checkerboard of 20-pixel squares, seen through a known perspective, then squared up
    const W = 240; const Hh = 240;
    const board = (x: number, y: number) => ((Math.floor(x / 20) + Math.floor(y / 20)) % 2 ? 255 : 0);
    const quad = [{ x: 30, y: 20 }, { x: 210, y: 45 }, { x: 225, y: 215 }, { x: 15, y: 195 }];
    const toBoard = homography(quad, [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 200 }, { x: 0, y: 200 }])!;
    const photo = new Uint8ClampedArray(W * Hh * 4);
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      const b = applyH(toBoard, { x, y });
      const inside = b.x >= 0 && b.y >= 0 && b.x < 200 && b.y < 200;
      const g = inside ? board(b.x, b.y) : 128;
      const o = (y * W + x) * 4;
      photo[o] = photo[o + 1] = photo[o + 2] = g; photo[o + 3] = 255;
    }
    const size = rectifiedSize(quad);
    const out = rectify(photo, W, Hh, quad, 200, 200);
    expect(size.w).toBeGreaterThan(150);
    // sample the centre of every square: it has the board's colour again
    let wrong = 0;
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
      const x = i * 20 + 10; const y = j * 20 + 10;
      if (Math.abs(out[(y * 200 + x) * 4]! - board(x, y)) > 60) wrong++;
    }
    expect(wrong).toBe(0);
  });
});

describe('several pictures, turned and cropped (EDIT-18)', () => {
  it('are saved and read back; removing the main one promotes the next; calibration scales them all', async () => {
    const { parsePlanFile, planFileText } = await import('../../model/load');
    const { rectWalls, vvPlan } = await import('../../engine/vv/build');
    const { addPicture, pictureCount, removePicture, insidePicture, pictureCorners } = await import('../pictures');
    const { scalePlan } = await import('../tools');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    let p = vvPlan({ walls: rectWalls(0, 0, 10, 8), doors: [{ id: 'd', wall: 'w-right', at: [10, 4], width: 1 }], areas: [{ rect: [1, 1, 8, 7], people: 5 }] });
    p = addPicture(p, { dataUrl: png, x: 0, y: 0, widthM: 10, heightM: 8, opacity: 0.5 }).plan;
    p = addPicture(p, { dataUrl: png, x: 12, y: 0, widthM: 4, heightM: 3, opacity: 0.7, rotationDeg: 30, crop: { left: 0.1, right: 0, top: 0.05, bottom: 0 } }).plan;
    expect(pictureCount(p)).toBe(2);
    const back = parsePlanFile(planFileText(p)).plan;
    expect(back.moreUnderlays![0]!.rotationDeg).toBe(30);
    expect(back.moreUnderlays![0]!.crop).toEqual({ left: 0.1, right: 0, top: 0.05, bottom: 0 });
    const turned = back.moreUnderlays![0]!;
    // the turned picture's own corners are inside it, a point far outside is not
    const c = pictureCorners(turned);
    expect(insidePicture(turned, { x: (c[0]!.x + c[2]!.x) / 2, y: (c[0]!.y + c[2]!.y) / 2 })).toBe(true);
    expect(insidePicture(turned, { x: 30, y: 30 })).toBe(false);
    const scaled = scalePlan(back, 2);
    expect(scaled.moreUnderlays![0]!.widthM).toBe(8);
    expect(scaled.underlay!.heightM).toBe(16);
    const one = removePicture(back, 0);
    expect(pictureCount(one)).toBe(1);
    expect(one.underlay!.rotationDeg).toBe(30);
  });
});
