import { describe, expect, it } from 'vitest';
import { boundingBox, pointInPolygon, polygonArea } from '../../utils/geo';
import { arrange, FURNITURE } from '../furniture';

const item = (id: string) => FURNITURE.find((f) => f.id === id)!;
const overlaps = (a: { x: number; y: number }[], b: { x: number; y: number }[]) => {
  const A = boundingBox(a); const B = boundingBox(b);
  return A.minX < B.maxX - 1e-9 && B.minX < A.maxX - 1e-9 && A.minY < B.maxY - 1e-9 && B.minY < A.maxY - 1e-9;
};

describe('the furniture library and its arrangements (EDIT-16)', () => {
  it('400 auditorium seats in four aisled blocks, each row of a block one fixed strip', () => {
    const it400 = arrange({ x: 0, y: 0 }, { x: 24, y: 10 }, { item: item('auditorium'), w: 0.5, d: 0.5, blocks: 4, aisleM: 1.2, rows: 10, perRow: 10, stagger: false });
    expect(it400.fits).toBe(true);
    expect(it400.count).toBe(400);
    expect(it400.pieces.length).toBe(40); // 10 rows x 4 blocks, each a strip of 10 seats
    for (const p of it400.pieces) expect(Math.abs(polygonArea(p))).toBeCloseTo(10 * 0.5 * 0.5, 9);
    // the aisles between blocks are at least as wide as asked, and nothing overlaps
    const firstRow = it400.pieces.filter((p) => Math.abs(boundingBox(p).minY - boundingBox(it400.pieces[0]!).minY) < 1e-9).map((p) => boundingBox(p)).sort((a, b) => a.minX - b.minX);
    for (let k = 1; k < firstRow.length; k++) expect(firstRow[k]!.minX - firstRow[k - 1]!.maxX).toBeGreaterThanOrEqual(1.2 - 1e-9);
    for (let i = 0; i < it400.pieces.length; i++) for (let j = i + 1; j < it400.pieces.length; j++) expect(overlaps(it400.pieces[i]!, it400.pieces[j]!)).toBe(false);
  });

  it('as many as fit, all inside the box; too many does not fit', () => {
    const L = arrange({ x: 2, y: 1 }, { x: 10, y: 7 }, { item: item('desk'), w: 1.2, d: 0.6, blocks: 1, aisleM: 1, stagger: false });
    expect(L.perRow).toBe(4); // 4 x 1.2 + 3 x 0.6 = 6.6 <= 8
    expect(L.rows).toBe(4); // 4 x 0.6 + 3 x 0.9 = 5.1 <= 6
    for (const p of L.pieces) for (const q of p) expect(q.x >= 2 - 1e-9 && q.x <= 10 + 1e-9 && q.y >= 1 - 1e-9 && q.y <= 7 + 1e-9).toBe(true);
    expect(arrange({ x: 0, y: 0 }, { x: 8, y: 6 }, { item: item('desk'), w: 1.2, d: 0.6, blocks: 1, aisleM: 1, rows: 9, stagger: false }).fits).toBe(false);
  });

  it('staggered rows shift every other row by half a piece; round tables are circles', () => {
    const L = arrange({ x: 0, y: 0 }, { x: 10, y: 6 }, { item: item('bench'), w: 1.8, d: 0.4, blocks: 1, aisleM: 1, stagger: true });
    const x0 = boundingBox(L.pieces[0]!).minX;
    const second = L.pieces.find((p) => boundingBox(p).minY > boundingBox(L.pieces[0]!).maxY)!;
    expect(boundingBox(second).minX - x0).toBeCloseTo((1.8 + 0.6) / 2, 9);
    const T = arrange({ x: 0, y: 0 }, { x: 6, y: 6 }, { item: item('round-table'), w: 1.5, d: 1.5, blocks: 1, aisleM: 1, stagger: false });
    expect(T.pieces[0]!.length).toBe(16);
    expect(Math.abs(polygonArea(T.pieces[0]!))).toBeCloseTo(Math.PI * 0.75 * 0.75, 1);
    expect(pointInPolygon({ x: boundingBox(T.pieces[0]!).minX + 0.75, y: boundingBox(T.pieces[0]!).minY + 0.75 }, T.pieces[0]!)).toBe(true);
  });
});
