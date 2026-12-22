import { MAP } from '../constants';
import { COLOURS } from '../theme';
import type { IndiaGrid, MapAnalysis } from '../types';
import { chainSegments, contourSegments } from '../utils/contour';

export interface Overlay {
  cells: GeoJSON.FeatureCollection<GeoJSON.Polygon>;
  contours: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  legend: { title: string; items: { label: string; colour: string }[] };
}

/** Mixes two '#RRGGBB' colours; `t` = 0 gives the first. */
function mix(a: string, b: string, t: number): string {
  const c = (h: string, k: number) => parseInt(h.slice(1 + 2 * k, 3 + 2 * k), 16);
  return `#${[0, 1, 2].map((k) => Math.round(c(a, k) + (c(b, k) - c(a, k)) * t).toString(16).padStart(2, '0')).join('')}`;
}
/** Light to dark in one hue, `n` steps through the given colour: the darker, the worse. */
function ramp(hue: string, n: number): string[] {
  return Array.from({ length: n }, (_, k) => { const t = k / (n - 1); return t < 0.6 ? mix('#FFFFFF', hue, 0.22 + (0.78 * t) / 0.6) : mix(hue, '#1A0508', (0.62 * (t - 0.6)) / 0.4); });
}
/** Danger in the palette's own red (orange when it is colour-blind-safe), water in blue. */
export const hazardColours = () => ({ quake: ramp(COLOURS.vermillion, 6), wind: ramp(COLOURS.vermillion, 4), water: ['#C5DBF7', '#86B4F0', '#3F7FE0', '#1D4FA3'] });
export const FLOOD_DEPTH_LEVELS_M = [0.5, 1, 2, 4];

function square(grid: IndiaGrid, i: number): GeoJSON.Position[] {
  const r = (i / grid.cols) | 0;
  const c = i - r * grid.cols;
  const x0 = grid.minLon + c * grid.resDeg;
  const y0 = grid.minLat + r * grid.resDeg;
  const x1 = x0 + grid.resDeg;
  const y1 = y0 + grid.resDeg;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
}

function bandOf(v: number, levels: readonly number[]): number {
  let b = 0;
  for (const l of levels) if (v >= l) b++;
  return b;
}

/** Contour lines of `field` at `levels`, restricted to the window where the field reaches the lowest level. */
function contours(grid: IndiaGrid, field: Float32Array, levels: readonly number[]): GeoJSON.Feature<GeoJSON.LineString>[] {
  const lo = levels[0]!;
  let r0 = grid.rows, r1 = -1, c0 = grid.cols, c1 = -1;
  for (let i = 0; i < field.length; i++) {
    if (field[i]! < lo) continue;
    const r = (i / grid.cols) | 0;
    const c = i - r * grid.cols;
    if (r < r0) r0 = r;
    if (r > r1) r1 = r;
    if (c < c0) c0 = c;
    if (c > c1) c1 = c;
  }
  if (r1 < 0) return [];
  r0 = Math.max(0, r0 - 1); r1 = Math.min(grid.rows - 1, r1 + 1);
  c0 = Math.max(0, c0 - 1); c1 = Math.min(grid.cols - 1, c1 + 1);
  const rows = r1 - r0 + 1;
  const cols = c1 - c0 + 1;
  const sub = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) sub[r * cols + c] = field[(r0 + r) * grid.cols + c0 + c]!;
  const out: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  for (const level of levels) {
    for (const line of chainSegments(contourSegments(sub, rows, cols, level))) {
      if (line.length < 3) continue;
      out.push({
        type: 'Feature',
        properties: { level },
        geometry: {
          type: 'LineString',
          coordinates: line.map(([x, y]) => [grid.minLon + (c0 + x + 0.5) * grid.resDeg, grid.minLat + (r0 + y + 0.5) * grid.resDeg]),
        },
      });
    }
  }
  return out;
}

export function buildOverlay(a: MapAnalysis, grid: IndiaGrid): Overlay {
  const kind = a.scenario.disasterKind;
  // `t`: seconds after the alert at which the hazard reaches the cell; the animated replay reveals cells in this order
  const arrive = (i: number): number => {
    const v = a.arrivalTimeByCell?.[i];
    return v !== undefined && Number.isFinite(v) ? v : 0;
  };
  const surge = new Set(a.surgeCellIndices);
  const { quake, wind, water } = hazardColours();
  const cells: GeoJSON.Feature<GeoJSON.Polygon>[] = [];
  let lines: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  let legend: Overlay['legend'];

  if (kind === 'earthquake') {
    const levels = MAP.earthquake.pgaThresholdsG;
    for (const i of a.affectedCellIndices) {
      const v = a.fieldByCell?.[i] ?? 0;
      cells.push({ type: 'Feature', properties: { band: Math.max(0, bandOf(v, levels) - 1), v, t: arrive(i) }, geometry: { type: 'Polygon', coordinates: [square(grid, i)] } });
    }
    if (a.fieldByCell) lines = contours(grid, a.fieldByCell, levels);
    legend = { title: 'Shaking, as a share of gravity (g)', items: levels.map((l, k) => ({ label: String(l), colour: quake[k]! })) };
  } else if (kind === 'flood') {
    for (const i of a.affectedCellIndices) {
      const v = a.depthByCell?.[i] ?? 0;
      cells.push({ type: 'Feature', properties: { band: bandOf(v, FLOOD_DEPTH_LEVELS_M), v, t: arrive(i) }, geometry: { type: 'Polygon', coordinates: [square(grid, i)] } });
    }
    legend = { title: 'Water depth in metres', items: [{ label: 'under 1', colour: water[0]! }, ...FLOOD_DEPTH_LEVELS_M.slice(1).map((l, k) => ({ label: `${l} and more`, colour: water[k + 1]! }))] };
  } else {
    const levels = MAP.cyclone.windContoursMS;
    for (const i of a.affectedCellIndices) {
      const v = a.fieldByCell?.[i] ?? 0;
      cells.push({ type: 'Feature', properties: { band: surge.has(i) ? 10 : Math.max(0, bandOf(v, levels) - 1), v, t: arrive(i) }, geometry: { type: 'Polygon', coordinates: [square(grid, i)] } });
    }
    if (a.fieldByCell) lines = contours(grid, a.fieldByCell, levels);
    legend = {
      title: 'Wind in metres a second',
      items: [...levels.map((l, k) => ({ label: String(l), colour: wind[k]! })), { label: 'storm surge', colour: water[2]! }],
    };
  }
  return { cells: { type: 'FeatureCollection', features: cells }, contours: { type: 'FeatureCollection', features: lines }, legend };
}
