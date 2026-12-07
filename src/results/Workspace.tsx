import { useMemo, useState } from 'react';
import type { BuildingAnalysis } from '../analysis/analyse';
import type { CurveGroup } from '../engine/curves';
import type { Plan, SimulationResult } from '../types';
import { downloadText } from '../utils/download';
import { LineBandChart, Histogram, type LineSeries } from './charts';
import { ReplayPanel } from './ReplayPanel';
import { MapsPanel } from './MapsPanel';
import { UncertaintyPanel } from './UncertaintyPanel';
import { curvesCSV, resultJSON, resultTables, roomNames, seriesNames, tableCSV, trialsCSV, pedpyTrajectory, type Table } from './tables';
import { replayInWorker } from '../engine/replay';
import { mapGridsZip } from './mapGrids';
import { column, trialTable } from '../uq/table';
import { Info } from '../help/Info';

export type Tab = 'time' | 'spread' | 'unknowns' | 'doors' | 'maps' | 'replay' | 'tables' | 'export';
export const TABS: { id: Tab; label: string }[] = [
  { id: 'time', label: 'Over time' }, { id: 'spread', label: 'Spread' }, { id: 'unknowns', label: 'Uncertainty' }, { id: 'doors', label: 'Doors' },
  { id: 'maps', label: 'Maps' }, { id: 'replay', label: 'Replay' }, { id: 'tables', label: 'Tables' }, { id: 'export', label: 'Export' },
];
const GROUPS: { id: CurveGroup; label: string }[] = [
  { id: 'all', label: 'Everyone' }, { id: 'exit', label: 'By exit' }, { id: 'kind', label: 'By kind' }, { id: 'area', label: 'By area' }, { id: 'room', label: 'By room' },
];
const MAX_SERIES = 8;

const safeName = (s: string): string => s.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'plan';

/** The results workspace (RES-01 to RES-06, RES-11; UQ-03, UQ-04, UQ-08 under Uncertainty): everything measured, at any level of detail. Buildings only. */
export function Workspace({ plan, result, analysis }: { plan: Plan; result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const [tab, setTab] = useState<Tab>('time');
  return (
    <section className="panel workspace" aria-label="Results in detail" data-testid="workspace">
      <div className="tabs-row">
        <div className="seg tabs" role="tablist" aria-label="Views">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`btn small ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)} data-testid={`tab-${t.id}`}>{t.label}</button>
          ))}
        </div>
        <Info topic={`results.tab.${tab}`} />
      </div>
      <div role="tabpanel">
        {tab === 'time' ? <OverTime plan={plan} result={result} analysis={analysis} /> : null}
        {tab === 'spread' ? <Spread result={result} /> : null}
        {tab === 'unknowns' ? <UncertaintyPanel plan={plan} result={result} /> : null}
        {tab === 'doors' ? <Doors result={result} analysis={analysis} /> : null}
        {tab === 'maps' ? <MapsPanel plan={plan} result={result} /> : null}
        {tab === 'replay' ? <ReplayPanel plan={plan} result={result} /> : null}
        {tab === 'tables' ? <Tables tables={resultTables(plan, result, analysis)} /> : null}
        {tab === 'export' ? <Export plan={plan} result={result} analysis={analysis} /> : null}
      </div>
    </section>
  );
}

/** Where the curves stop changing, plus a margin: the x range worth looking at. */
function activeSpan(result: SimulationResult): number {
  const c = result.curves!;
  const all = c.series[0]!;
  let last = 0;
  for (let b = 0; b < c.bins; b++) if (all.p95[b]! < all.p95[c.bins - 1]! - 1e-9 || all.p05[b]! < all.p05[c.bins - 1]! - 1e-9) last = b + 1;
  return Math.min(c.bins * c.binS, Math.max(10, (last + 2) * c.binS * 1.08));
}

function OverTime({ plan, result, analysis }: { plan: Plan; result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const [group, setGroup] = useState<CurveGroup>('all');
  const [share, setShare] = useState(false);
  const c = result.curves;
  const name = seriesNames(plan, roomNames(analysis));
  if (!c) return <p className="muted">This result was made before curves were recorded. Run it again to see them.</p>;
  const present = GROUPS.filter((g) => c.series.some((s) => s.group === g.id));
  const chosen = c.series.filter((s) => s.group === group).sort((a, b) => b.meanTotal - a.meanTotal);
  const shown = chosen.slice(0, MAX_SERIES);
  const scale = (a: Float32Array, n: number) => (share ? Float32Array.from(a, (v) => (n > 0 ? (100 * v) / n : 0)) : a);
  const series: LineSeries[] = shown.map((s) => ({
    id: s.id, name: name(s.id),
    mid: scale(s.p50, s.meanTotal), lo: scale(s.p05, s.meanTotal), hi: scale(s.p95, s.meanTotal),
  }));
  return (
    <div>
      <div className="seg" role="group" aria-label="Which people">
        {present.map((g) => <button key={g.id} className={`btn small ${group === g.id ? 'active' : ''}`} onClick={() => setGroup(g.id)} data-testid={`curve-${g.id}`}>{g.label}</button>)}
        <label className="inline"><input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> as a share</label>
      </div>
      <LineBandChart
        title={`People out over time${group === 'all' ? '' : `, ${GROUPS.find((g) => g.id === group)!.label.toLowerCase()}`}`}
        series={series} binS={c.binS} xMaxS={activeSpan(result)} yLabel={share ? 'share out (%)' : 'people out'}
        bandLabel={`5 to 95 in 100 of ${result.runs} trials`} testId="clearance-chart"
      />
      {chosen.length > MAX_SERIES ? <p className="muted chart-note">The {MAX_SERIES} largest are drawn; all {chosen.length} are in Tables.</p> : null}
      <p className="muted chart-note">
        Each line is the middle trial at that moment; the shading is where 90 of 100 trials lie. People are counted when they pass a final exit.
      </p>
    </div>
  );
}

function Spread({ result }: { result: SimulationResult }) {
  const table = trialTable(result);
  const lastOut = table ? column(table, 'lastOut').filter((v) => Number.isFinite(v)) : Array.from(result.exitTimes);
  const sortedPeople = result.completionTimes;
  const q = (a: ArrayLike<number>, p: number) => (a.length ? a[Math.min(a.length - 1, Math.floor(p * (a.length - 1) + 0.5))]! : NaN);
  return (
    <div>
      <Histogram
        title={`When the last person got out, in each of ${result.runs} trials`} values={lastOut} xLabel="time the last person got out"
        markers={[{ label: 'median', value: result.p50 }, { label: '95th', value: result.p95 }]} testId="hist-last"
      />
      <Histogram
        title="When each person got out, all trials together" values={sortedPeople} xLabel="time each person got out"
        markers={[{ label: 'median', value: q(sortedPeople, 0.5) }, { label: '95th', value: q(sortedPeople, 0.95) }]} testId="hist-people"
      />
    </div>
  );
}

function Doors({ result, analysis }: { result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const c = result.curves;
  const labels = useMemo(() => new Map((analysis?.openings ?? []).map((o) => [o.doorId, o.label])), [analysis]);
  const doors = useMemo(() => (c ? [...c.doors].filter((d) => d.peak > 0).sort((a, b) => b.peak / Math.max(1e-9, b.capacity) - a.peak / Math.max(1e-9, a.capacity)) : []), [c]);
  const [pick, setPick] = useState<string | null>(null);
  if (!c || doors.length === 0) return <p className="muted">No door was used in this result.</p>;
  const door = doors.find((d) => d.id === pick) ?? doors[0]!;
  const nameOf = (id: string) => labels.get(id) ?? 'A door';
  return (
    <div>
      <label className="inline">Opening <select value={door.id} onChange={(e) => setPick(e.target.value)} data-testid="door-pick">
        {doors.map((d) => <option key={d.id} value={d.id}>{nameOf(d.id)} (peak {d.peak.toFixed(2)} of {d.capacity.toFixed(2)} people/s)</option>)}
      </select></label>
      <LineBandChart
        title={`Flow through ${nameOf(door.id)}`} series={[{ id: door.id, name: nameOf(door.id), mid: door.flow }]} binS={c.binS}
        xMaxS={activeSpan(result)} yLabel="people per second" yDigits={2}
        reference={{ value: door.capacity, label: `capacity ${door.capacity.toFixed(2)} /s (SFPE)` }} testId="door-chart"
      />
      <p className="muted chart-note">Mean over {result.runs} trials, passages in either direction. Where the line sits on the capacity line, a queue stands at this opening.</p>
    </div>
  );
}

function Tables({ tables }: { tables: Table[] }) {
  return <div>{tables.map((t) => <SortableTable key={t.id} t={t} />)}</div>;
}

function SortableTable({ t }: { t: Table }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const rows = useMemo(() => {
    if (!sort) return t.rows;
    return [...t.rows].sort((a, b) => {
      const x = a[sort.key]; const y = b[sort.key];
      if (typeof x === 'number' && typeof y === 'number') return ((Number.isFinite(x) ? x : Infinity) - (Number.isFinite(y) ? y : Infinity)) * sort.dir;
      return String(x).localeCompare(String(y)) * sort.dir;
    });
  }, [t.rows, sort]);
  if (t.rows.length === 0) return null;
  return (
    <div className="table-block" data-testid={`table-${t.id}`}>
      <div className="table-head">
        <h3>{t.title}</h3>
        <button className="btn small" onClick={() => downloadText(`${t.id}.csv`, tableCSV(t), 'text/csv')} data-testid={`csv-${t.id}`}>CSV</button>
      </div>
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              {t.columns.map((c) => (
                <th key={c.key} scope="col" aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button className="th-sort" onClick={() => setSort((s) => ({ key: c.key, dir: s?.key === c.key && s.dir === 1 ? -1 : 1 }))}>
                    {c.title}{c.unit ? <span className="unit"> {c.unit}</span> : null}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>{t.columns.map((c, k) => (k === 0 ? <th key={c.key} scope="row">{r[c.key]}</th> : <td key={c.key} className="n">{typeof r[c.key] === 'number' && !Number.isFinite(r[c.key] as number) ? '—' : r[c.key]}</td>))}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.note ? <p className="muted chart-note">{t.note}</p> : null}
    </div>
  );
}

function Export({ plan, result, analysis }: { plan: Plan; result: SimulationResult; analysis: BuildingAnalysis | null }) {
  const [busy, setBusy] = useState(false);
  const base = safeName(plan.name);
  const seed = result.manifest?.seed ?? plan.masterSeed;
  const trajectories = async () => {
    setBusy(true);
    try {
      const { trace } = await replayInWorker(plan, seed, 0).promise;
      downloadText(`${base}-trial-1-trajectories.txt`, pedpyTrajectory(trace, { trial: 1, seed, plan: plan.name }), 'text/plain');
    } finally { setBusy(false); }
  };
  return (
    <div className="export-list">
      <p>Everything here is the measured result. Files are made on this device; nothing is sent anywhere.</p>
      <ul>
        <li><button className="btn small" onClick={() => downloadText(`${base}-result.json`, resultJSON(result), 'application/json')} data-testid="export-json">Whole result (JSON)</button> every figure, map and per-trial value, with the reproducibility manifest.</li>
        <li><button className="btn small" onClick={() => downloadText(`${base}-trials.csv`, trialsCSV(result, plan, roomNames(analysis)), 'text/csv')} data-testid="export-trials">Per-trial table (CSV)</button> one row per trial: its uncertain inputs and what came out.</li>
        <li><button className="btn small" onClick={() => downloadText(`${base}-curves.csv`, curvesCSV(result, plan, roomNames(analysis)), 'text/csv')} data-testid="export-curves">People out over time (CSV)</button> every series, with the 5th, 50th and 95th percentile across trials.</li>
        <li>{resultTables(plan, result, analysis).map((t) => <button key={t.id} className="btn small" onClick={() => downloadText(`${base}-${t.id}.csv`, tableCSV(t), 'text/csv')}>{t.title} (CSV)</button>)}</li>
        {result.maps ? <li><button className="btn small" onClick={() => downloadText(`${base}-maps.zip`, mapGridsZip(plan, result), 'application/zip')} data-testid="export-maps">Every map as a grid (zip)</button> ESRI ASCII grids in plan metres, one per map, with a note of each map's unit and meaning; GIS and analysis tools read them.</li> : null}
        <li><button className="btn small" disabled={busy} onClick={trajectories} data-testid="export-trajectories">{busy ? 'Re-running trial 1…' : 'Trajectories of trial 1 (PedPy text)'}</button> positions of every person over time, in the format PedPy's <code>load_trajectory_from_txt</code> reads.</li>
      </ul>
    </div>
  );
}
