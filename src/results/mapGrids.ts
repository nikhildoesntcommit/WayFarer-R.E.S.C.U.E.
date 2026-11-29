/**
 * RES-05 and RES-11: the maps a result carries, described once (label, unit, what it shows), and written as grids in
 * the ESRI ASCII grid form (`.asc`) that GIS and analysis tools read: a short header, then one line per row of cells
 * from north to south. Cells with no value are -9999. Pure functions, so the export is exactly what is on screen.
 */
import { CROWD } from '../constants';
import { writeZip } from '../model/zip';
import type { Plan, SimulationResult } from '../types';
import { boundingBox } from '../utils/geo';

export type MapId = 'peak' | 'mean' | 'los' | 'congested' | 'crush' | 'pressure' | 'shear' | 'delay' | 'travel' | 'usage' | 'speed';

export interface MapDef { id: MapId; label: string; unit: string; what: string; digits: number }

export const MAPS: MapDef[] = [
  { id: 'mean', label: 'Density while in use', unit: 'people/m²', digits: 1, what: 'Average crowd density at each place over the seconds it was in use, mean of all trials (Voronoi density, clipped at walls).' },
  { id: 'peak', label: 'Highest density', unit: 'people/m²', digits: 1, what: 'The highest density each place reached, averaged over trials.' },
  { id: 'los', label: 'Level of service', unit: 'band A–F', digits: 0, what: 'The walkway level of service (Fruin) of the density while in use: A is free walking, F is a jam.' },
  { id: 'congested', label: 'Time congested', unit: 's', digits: 0, what: 'Seconds each place spent at level of service E or worse, mean per trial.' },
  { id: 'delay', label: 'Time lost here', unit: 'person-s', digits: 0, what: 'Person-seconds lost to waiting and to other people at each place, mean per trial: where the time goes.' },
  { id: 'usage', label: 'Usage', unit: 'person-s', digits: 0, what: 'How much each place was used: person-seconds people spent on it, mean per trial.' },
  { id: 'speed', label: 'Walking speed', unit: 'm/s', digits: 2, what: 'Mean speed of the people moving through each place, over all trials.' },
  { id: 'travel', label: 'Walk to the nearest exit', unit: 's', digits: 0, what: 'Free walking time to the nearest open exit at 1.34 m/s, from the routing field: the walk alone, with nobody in the way.' },
  { id: 'crush', label: 'Time above crush density', unit: 's', digits: 0, what: `Seconds each place spent above ${CROWD.crushDensity} people per m², mean per trial.` },
  { id: 'pressure', label: 'Crowd turbulence', unit: 's', digits: 0, what: 'Seconds in which density times the variance of walking velocity exceeded the warning level (Helbing et al.), mean per trial.' },
  { id: 'shear', label: 'Counter-flow', unit: 's', digits: 0, what: 'Seconds in which people here were walking against each other, mean per trial.' },
];

/** The stored field behind a map ('los' is drawn from the density while in use; 'travel' is worked out from the plan). */
export function mapField(result: SimulationResult, id: MapId, travel: Float32Array | null = null): Float32Array | null {
  const m = result.maps;
  switch (id) {
    case 'mean': case 'los': return m?.meanDensity ?? null;
    case 'peak': return result.densityHeatmap ?? null;
    case 'congested': return m?.congestedS ?? null;
    case 'crush': return m?.crushS ?? null;
    case 'pressure': return m?.pressureS ?? null;
    case 'shear': return m?.shearS ?? null;
    case 'delay': return m?.delayS ?? null;
    case 'usage': return m?.usageS ?? null;
    case 'speed': return m?.speed ?? null;
    case 'travel': return travel;
  }
}

/** Where the grid lies: its south-west corner in plan metres and the cell size (the result's grid starts at the building's bounding box). */
export function gridFrame(plan: Plan, result: SimulationResult): { x0: number; y0: number; cell: number; cols: number } {
  const bb = boundingBox(plan.buildingPerimeterWorld);
  return { x0: bb.minX, y0: bb.minY, cell: plan.metresPerCell, cols: result.heatmapCols };
}

const NODATA = -9999;

/** One field as an ESRI ASCII grid. Row 0 of the field is the southernmost; the file starts with the northernmost row. */
export function asciiGrid(field: ArrayLike<number>, frame: { x0: number; y0: number; cell: number; cols: number }, digits = 3): string {
  const cols = frame.cols;
  const rows = Math.floor(field.length / cols);
  const head = [`ncols ${cols}`, `nrows ${rows}`, `xllcorner ${frame.x0}`, `yllcorner ${frame.y0}`, `cellsize ${frame.cell}`, `NODATA_value ${NODATA}`];
  const lines: string[] = [];
  for (let r = rows - 1; r >= 0; r--) {
    const row: string[] = [];
    for (let c = 0; c < cols; c++) {
      const v = field[r * cols + c]!;
      row.push(Number.isFinite(v) ? String(Math.round(v * 10 ** digits) / 10 ** digits) : String(NODATA));
    }
    lines.push(row.join(' '));
  }
  return `${[...head, ...lines].join('\n')}\n`;
}

/** Read an ESRI ASCII grid back (for tests and for anyone checking an export). */
export function readAsciiGrid(text: string): { cols: number; rows: number; x0: number; y0: number; cell: number; values: Float64Array } {
  const lines = text.trim().split('\n');
  const head = new Map(lines.slice(0, 6).map((l) => { const [k, v] = l.trim().split(/\s+/); return [k!.toLowerCase(), Number(v)]; }));
  const cols = head.get('ncols')!;
  const rows = head.get('nrows')!;
  const nodata = head.get('nodata_value')!;
  const values = new Float64Array(cols * rows);
  lines.slice(6).forEach((l, k) => {
    const r = rows - 1 - k;
    l.trim().split(/\s+/).forEach((v, c) => { const n = Number(v); values[r * cols + c] = n === nodata ? NaN : n; });
  });
  return { cols, rows, x0: head.get('xllcorner')!, y0: head.get('yllcorner')!, cell: head.get('cellsize')!, values };
}

const fileName = (d: MapDef): string => d.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Every map of a result as grids in one zip, with a note giving each map's unit and meaning. */
export function mapGridsZip(plan: Plan, result: SimulationResult, travel: Float32Array | null = null): Uint8Array {
  const frame = gridFrame(plan, result);
  const enc = new TextEncoder();
  const notes: string[] = [
    `Maps of "${plan.name}" from WayFarer R.E.S.C.U.E., ${result.runs} trials.`,
    'Each .asc file is an ESRI ASCII grid in plan metres (x east, y north); -9999 means no value.', '',
  ];
  const entries = [] as { name: string; data: Uint8Array }[];
  for (const d of MAPS) {
    if (d.id === 'los') continue; // a classification of "Density while in use", not a separate field
    const f = mapField(result, d.id, travel);
    if (!f) continue;
    entries.push({ name: `${fileName(d)}.asc`, data: enc.encode(asciiGrid(f, frame, d.digits + 2)) });
    notes.push(`${fileName(d)}.asc: ${d.label} (${d.unit}). ${d.what}`);
  }
  entries.unshift({ name: 'README.txt', data: enc.encode(`${notes.join('\n')}\n`) });
  return writeZip(entries);
}
