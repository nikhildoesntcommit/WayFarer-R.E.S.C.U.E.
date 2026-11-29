/**
 * Result tables and exports (RES-06, RES-11). Pure functions over a stored result: what the tables show on screen is
 * exactly what the CSV files contain.
 */
import type { BuildingAnalysis } from '../analysis/analyse';
import { exitNames } from '../analysis/analyse';
import type { TraceFrame } from '../engine/simTypes';
import type { Plan, SimulationResult } from '../types';
import { peopleSources } from '../utils/sources';

export const KIND_NAMES: Record<string, string> = { adult: 'Adults', child: 'Children', elderly: 'Older adults', wheelchair: 'Wheelchair users' };

export interface Column { key: string; title: string; unit?: string; digits?: number }
export interface Table { id: string; title: string; columns: Column[]; rows: Record<string, string | number>[]; note?: string }

const r1 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 10) / 10 : NaN);

/** Room names by space index, as the analysis names them. */
export const roomNames = (analysis: BuildingAnalysis | null | undefined): Map<number, string> => new Map((analysis?.spaces ?? []).map((sp) => [sp.index, sp.label]));

/** Display names for every series id used by the curves ("Exit A", "Wheelchair users", the area's own label, the room's name). */
export function seriesNames(plan: Plan | null, rooms: Map<number, string> = new Map()): (id: string) => string {
  const exits = plan ? exitNames(plan) : {};
  const areas = new Map((plan ? peopleSources(plan) : []).map((c) => [c.id, c.label]));
  return (id) => {
    if (id === 'all') return 'Everyone';
    const [g, key] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];
    if (g === 'exit') return exits[key] ?? 'An exit';
    if (g === 'kind') return KIND_NAMES[key] ?? key;
    if (g === 'area') return areas.get(key) ?? 'An area';
    if (g === 'room') return rooms.get(Number(key)) ?? `Room ${Number(key) + 1}`;
    return id;
  };
}

/** The time a cumulative curve first reaches one person: when the first person of a series got out. */
function firstOut(result: SimulationResult, seriesId: string): number {
  const c = result.curves;
  const s = c?.series.find((x) => x.id === seriesId);
  if (!c || !s) return NaN;
  for (let b = 0; b < c.bins; b++) if (s.p50[b]! >= 1) return (b + 1) * c.binS;
  return NaN;
}

export function resultTables(plan: Plan | null, result: SimulationResult, analysis: BuildingAnalysis | null): Table[] {
  const name = seriesNames(plan, roomNames(analysis));
  const tables: Table[] = [];

  const areas = plan ? peopleSources(plan) : [];
  tables.push({
    id: 'areas', title: 'By people area',
    columns: [
      { key: 'area', title: 'Area' }, { key: 'people', title: 'People' }, { key: 'first', title: 'First out', unit: 's' },
      { key: 'mean', title: 'Mean time out', unit: 's' }, { key: 'last', title: 'Clear by (95 % of trials)', unit: 's' },
      { key: 'react', title: 'Reacting', unit: 's' }, { key: 'walk', title: 'Walking', unit: 's' }, { key: 'delayed', title: 'Held up', unit: 's' },
    ],
    rows: areas.map((a) => {
      const sp = result.clusterTimeSplit?.[a.id];
      return {
        area: a.label, people: a.people, first: r1(firstOut(result, `area:${a.id}`)), mean: r1(result.clusterMeanTimes?.[a.id] ?? NaN),
        last: r1(result.clusterLastP95?.[a.id] ?? NaN), react: r1(sp?.react ?? NaN), walk: r1(sp?.free ?? NaN), delayed: r1(sp?.delayed ?? NaN),
      };
    }),
  });

  // RES-06: by the room people start in (rooms are the spaces between walls and doors, named as in the analysis)
  if (result.byRoom && result.byRoom.length > 0) {
    const roomName = roomNames(analysis);
    tables.push({
      id: 'rooms', title: 'By room',
      columns: [
        { key: 'roomName', title: 'Room' }, { key: 'people', title: 'People per trial' }, { key: 'out', title: 'Out per trial' },
        { key: 'first', title: 'First out', unit: 's' }, { key: 'mean', title: 'Mean time out', unit: 's' },
        { key: 'last', title: 'Clear by (95 % of trials)', unit: 's' },
      ],
      rows: result.byRoom.map((rm) => ({
        roomName: roomName.get(rm.space) ?? `Room ${rm.space + 1}`, people: r1(rm.people), out: r1(rm.out),
        first: r1(rm.firstMean), mean: r1(rm.meanTime), last: r1(rm.lastP95),
      })),
    });
  }

  const exitIds = Object.keys(result.exitLoads);
  tables.push({
    id: 'exits', title: 'By exit',
    columns: [
      { key: 'exit', title: 'Exit' }, { key: 'people', title: 'People per trial' }, { key: 'share', title: 'Share', unit: '%' },
      { key: 'first', title: 'First out', unit: 's' }, { key: 'wait', title: 'Mean wait', unit: 's' }, { key: 'flow', title: 'Flow while busy', unit: 'people/s' },
      { key: 'capacity', title: 'Capacity', unit: 'people/s' },
    ],
    rows: exitIds.map((id) => ({
      exit: name(`exit:${id}`), people: r1(result.exitLoads[id] ?? 0), share: Math.round((result.exitUtilisation[id] ?? 0) * 100),
      first: r1(firstOut(result, `exit:${id}`)), wait: r1(result.exitQueueTimes[id] ?? 0),
      flow: Math.round((result.exitFlowRates?.[id] ?? 0) * 100) / 100, capacity: Math.round((result.exitCapacities?.[id] ?? 0) * 100) / 100,
    })),
  });

  tables.push({
    id: 'kinds', title: 'By kind of person',
    columns: [
      { key: 'kind', title: 'Kind' }, { key: 'people', title: 'People per trial' }, { key: 'out', title: 'Out per trial' },
      { key: 'mean', title: 'Mean time out', unit: 's' }, { key: 'last', title: 'Last out (95 % of trials)', unit: 's' },
      { key: 'react', title: 'Reacting', unit: 's' }, { key: 'walk', title: 'Walking', unit: 's' }, { key: 'delayed', title: 'Held up', unit: 's' },
    ],
    rows: (result.byKind ?? []).map((k) => ({
      kind: KIND_NAMES[k.kind] ?? k.kind, people: r1(k.people), out: r1(k.out), mean: r1(k.meanTime), last: r1(k.lastP95),
      react: r1(k.react), walk: r1(k.free), delayed: r1(k.delayed),
    })),
  });

  if (analysis && result.curves) {
    const flows = new Map(result.curves.doors.map((d) => [d.id, d]));
    tables.push({
      id: 'openings', title: 'By opening',
      columns: [
        { key: 'opening', title: 'Opening' }, { key: 'width', title: 'Width', unit: 'm' }, { key: 'capacity', title: 'Capacity', unit: 'people/s' },
        { key: 'peak', title: 'Peak flow', unit: 'people/s' }, { key: 'passages', title: 'Passages per trial' }, { key: 'lost', title: 'Time lost in its queue', unit: 'person-s' },
      ],
      rows: analysis.openings.map((o) => {
        const f = flows.get(o.doorId);
        const door = plan?.doors.find((d) => d.id === o.doorId);
        const lost = analysis.bottlenecks.filter((b) => b.doorId === o.doorId).reduce((s, b) => s + b.personSecondsLost, 0);
        return {
          opening: o.label, width: door ? Math.round(door.widthM * 100) / 100 : NaN, capacity: f ? Math.round(f.capacity * 100) / 100 : NaN,
          peak: f ? Math.round(f.peak * 100) / 100 : NaN, passages: f ? r1(Array.from(f.flow).reduce((s, v) => s + v, 0) * result.curves!.binS) : NaN,
          lost: Math.round(lost),
        };
      }),
    });
  }
  // ANL-06: each exit and each limiting opening lost in turn (estimated from door capacities, not simulated)
  if (analysis && analysis.singleFailures.length > 0) {
    tables.push({
      id: 'single-failures', title: 'If one opening is lost (estimate)',
      columns: [
        { key: 'opening', title: 'Opening lost' }, { key: 'cutOff', title: 'People with no way out' },
        { key: 'ratio', title: 'Doors-only time, times longer' }, { key: 'estimate', title: 'Rough clearance time', unit: 's' },
      ],
      rows: analysis.singleFailures.map((f) => ({
        opening: f.label, cutOff: Math.round(f.cutOff), ratio: Number.isFinite(f.ratio) ? Math.round(f.ratio * 100) / 100 : NaN,
        estimate: f.cutOff >= 0.5 ? NaN : r1(f.estimatedP95S),
      })),
      note: 'Worked out from the handbook capacity of each door, not simulated: confirm the worst case by blocking that exit and running again.',
    });
  }
  return tables;
}

const csvCell = (v: string | number): string => {
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
};

export function tableCSV(t: Table): string {
  const head = t.columns.map((c) => csvCell(c.unit ? `${c.title} (${c.unit})` : c.title)).join(',');
  return [head, ...t.rows.map((r) => t.columns.map((c) => csvCell(r[c.key] ?? '')).join(','))].join('\n') + '\n';
}

/** Per-trial table (UQ) as CSV, with readable column names. */
export function trialsCSV(result: SimulationResult, plan: Plan | null, rooms?: Map<number, string>): string {
  const t = result.trials;
  if (!t) return '';
  const name = seriesNames(plan, rooms);
  const head = t.columns.map((c) => {
    const i = c.indexOf(':');
    if (i < 0) return c;
    const g = c.slice(0, i); const key = c.slice(i + 1);
    if (g === 'load') return `people via ${name(`exit:${key}`)}`;
    if (g === 'queueMax') return `longest wait at ${name(`exit:${key}`)} (s)`;
    if (g === 'last') return `last ${KIND_NAMES[key] ?? key} out (s)`;
    if (g === 'areaLast') return `${name(`area:${key}`)} clear (s)`;
    if (g === 'roomLast') return `${name(`room:${key}`)} clear (s)`;
    return c;
  });
  const rows: string[] = [head.map(csvCell).join(',')];
  const n = t.columns.length;
  for (let r = 0; r < t.data.length / n; r++) rows.push(Array.from(t.data.subarray(r * n, (r + 1) * n), (v) => csvCell(Math.round(v * 1000) / 1000)).join(','));
  return rows.join('\n') + '\n';
}

/** Clearance curves as CSV: time, then mean, 5th, 50th and 95th percentile of people out for every series. */
export function curvesCSV(result: SimulationResult, plan: Plan | null, rooms?: Map<number, string>): string {
  const c = result.curves;
  if (!c) return '';
  const name = seriesNames(plan, rooms);
  const head = ['time (s)', ...c.series.flatMap((s) => ['mean', 'p5', 'p50', 'p95'].map((q) => `${name(s.id)} ${q}`))];
  const rows = [head.map(csvCell).join(',')];
  for (let b = 0; b < c.bins; b++) {
    rows.push([Math.round((b + 1) * c.binS * 100) / 100, ...c.series.flatMap((s) => [s.mean[b]!, s.p05[b]!, s.p50[b]!, s.p95[b]!].map((v) => Math.round(v * 100) / 100))].join(','));
  }
  return rows.join('\n') + '\n';
}

/**
 * Trajectories of one trial in the plain-text form PedPy reads with `load_trajectory_from_txt`:
 * a header giving the frame rate and the unit, then one line per person per frame: id, frame, x, y, z (metres).
 * A person is written while inside the building: not after they are out or overcome.
 */
export function pedpyTrajectory(trace: TraceFrame[], meta: { trial: number; seed: number; plan: string }): string {
  if (trace.length < 2) return '';
  const dt = trace[1]!.t - trace[0]!.t;
  const fps = dt > 0 ? 1 / dt : 1;
  const lines = [
    `# description: WayFarer R.E.S.C.U.E. trial ${meta.trial} of plan "${meta.plan.replace(/[\r\n]/g, ' ')}", seed ${meta.seed}`,
    `# framerate: ${Math.round(fps * 1000) / 1000}`,
    '# geometry: exported separately',
    // PedPy finds the unit by looking for "x/m" (or "in m") in the header
    '# all lengths in m',
    '# ID\tFR\tX/m\tY/m\tZ/m',
  ];
  trace.forEach((f, frame) => {
    const n = f.status.length;
    for (let i = 0; i < n; i++) {
      const s = f.status[i]!;
      if (s === 3 || s === 4) continue; // out, or overcome
      lines.push(`${i + 1}\t${frame}\t${f.pos[2 * i]!.toFixed(3)}\t${f.pos[2 * i + 1]!.toFixed(3)}\t0`);
    }
  });
  return lines.join('\n') + '\n';
}

/** The whole result as JSON (typed arrays written as plain arrays). */
export function resultJSON(result: SimulationResult): string {
  return JSON.stringify(result, (_k, v) => (ArrayBuffer.isView(v) ? Array.from(v as unknown as ArrayLike<number>) : v));
}
