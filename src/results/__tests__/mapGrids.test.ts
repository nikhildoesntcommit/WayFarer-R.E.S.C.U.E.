import { describe, expect, it } from 'vitest';
import { runMonteCarloSync } from '../../engine/pipeline';
import { rectWalls, vvPlan } from '../../engine/vv/build';
import { readZip } from '../../model/zip';
import { asciiGrid, gridFrame, mapField, mapGridsZip, readAsciiGrid } from '../mapGrids';

describe('maps as grids (RES-11)', () => {
  it('a grid is written north row first and reads back cell for cell, with no-value cells marked', () => {
    // 3 columns, 2 rows; row 0 is the south row
    const f = Float32Array.from([1, 2, 3, NaN, 5, 6.25]);
    const text = asciiGrid(f, { x0: -1.5, y0: 2, cell: 0.25, cols: 3 }, 2);
    const lines = text.trim().split('\n');
    expect(lines.slice(0, 6)).toEqual(['ncols 3', 'nrows 2', 'xllcorner -1.5', 'yllcorner 2', 'cellsize 0.25', 'NODATA_value -9999']);
    expect(lines[6]).toBe('-9999 5 6.25'); // north row first
    expect(lines[7]).toBe('1 2 3');
    const back = readAsciiGrid(text);
    expect(back.cols).toBe(3);
    expect(back.rows).toBe(2);
    expect(Array.from(back.values).map((v) => (Number.isNaN(v) ? 'x' : v))).toEqual([1, 2, 3, 'x', 5, 6.25]);
  });

  it('every map of a result goes into one zip that reads back to the same values', () => {
    const plan = vvPlan({
      walls: rectWalls(0, 0, 12, 8),
      doors: [{ id: 'a', wall: 'w-right', at: [12, 4], width: 1.0 }],
      areas: [{ id: 'room', label: 'Room', rect: [1, 1, 9, 7], people: 40 }],
    });
    const { result } = runMonteCarloSync(plan, 4, 5);
    const files = readZip(mapGridsZip(plan, result));
    const names = files.map((f) => f.name);
    expect(names[0]).toBe('README.txt');
    expect(names).toContain('density-while-in-use.asc');
    expect(names).toContain('time-lost-here.asc');
    expect(names).not.toContain('level-of-service.asc');
    const dec = new TextDecoder();
    const g = readAsciiGrid(dec.decode(files.find((f) => f.name === 'time-lost-here.asc')!.data));
    const field = mapField(result, 'delay')!;
    const frame = gridFrame(plan, result);
    expect(g.cols).toBe(frame.cols);
    expect(g.cols * g.rows).toBe(field.length);
    expect(g.x0).toBe(frame.x0);
    for (let i = 0; i < field.length; i++) expect(Math.abs(g.values[i]! - field[i]!)).toBeLessThanOrEqual(0.005001); // the file holds two decimals
    expect(dec.decode(files[0]!.data)).toContain('person-s');
  });
});
