import { useEffect, useMemo, useRef, useState } from 'react';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { CROWD } from '../constants';
import { renderPlan, scaleBar } from '../draw/render';
import { buildSimContext } from '../engine/context';
import { levelOfService } from '../engine/density';
import type { Plan, SimulationResult } from '../types';
import { boundingBox } from '../utils/geo';
import { downloadText } from '../utils/download';
import { asciiGrid, gridFrame, MAPS, mapField, type MapId } from './mapGrids';
import { useViewMode, View3D, ViewSwitch } from '../view3d/View3D';

/**
 * RES-05. Every map the simulation records, each with its units, a legend and a line saying what it shows.
 * Sequential maps use one hue from light to dark; level of service uses its six named bands.
 */
const LOS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LOS_FILL = ['#e9f1fb', '#c5dbf5', '#8fb9ec', '#e8a33a', '#d9622b', '#a3201f'];

/** One hue, light to dark (alpha over the paper), for magnitudes. */
const seq = (v: number): string => `rgba(42, 120, 214, ${(0.12 + 0.78 * Math.min(1, Math.max(0, v))).toFixed(3)})`;

export function MapsPanel({ plan, result }: { plan: Plan; result: SimulationResult }) {
  const [id, setId] = useState<MapId>('mean');
  const [view, setView] = useViewMode();
  const canvas = useRef<PlanCanvasHandle>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const travel = useMemo(() => {
    if (id !== 'travel') return null;
    try {
      const ctx = buildSimContext(plan);
      const T = ctx.hazards.epochs[0]!.T;
      const out = new Float32Array(ctx.grid.rows * ctx.grid.cols);
      for (let i = 0; i < out.length; i++) { let b = Infinity; for (const f of T) b = Math.min(b, f[i]!); out[i] = Number.isFinite(b) ? b : NaN; }
      return out;
    } catch { return null; }
  }, [id, plan]);
  const field: Float32Array | null = useMemo(() => mapField(result, id, travel), [id, result, travel]);
  const max = useMemo(() => { let v = 0; if (field) for (const x of field) if (Number.isFinite(x) && x > v) v = x; return v; }, [field]);
  useEffect(() => { canvas.current?.redraw(); }, [field, id]);
  const def = MAPS.find((d) => d.id === id)!;
  const available = MAPS.filter((d) => d.id === 'travel' || d.id === 'peak' || (d.id === 'usage' ? !!result.maps?.usageS : d.id === 'speed' ? !!result.maps?.speed : !!result.maps));

  // RES-17 (A5): in 3-D the same cells, in the same colours, lie on the floor
  const overlay = useMemo(() => {
    if (view !== '3d' || !field || !(max > 0)) return view === '3d' ? { result } : undefined;
    const cols = result.heatmapCols, rows = Math.floor(field.length / cols);
    const c = document.createElement('canvas');
    c.width = cols; c.height = rows;
    const x = c.getContext('2d');
    if (x) for (let i = 0; i < field.length; i++) {
      const v = field[i]!;
      if (!Number.isFinite(v) || v <= 0) continue;
      x.fillStyle = id === 'los' ? LOS_FILL[levelOfService(v)]! : seq(v / max);
      x.fillRect(i % cols, rows - 1 - Math.floor(i / cols), 1, 1);
    }
    const bb = boundingBox(plan.buildingPerimeterWorld), m = plan.metresPerCell;
    return { result, floor: { image: c, x0: bb.minX, y0: bb.minY, x1: bb.minX + cols * m, y1: bb.minY + rows * m, nearest: true } };
  }, [view, field, max, id, plan, result]);

  const paint = (g: Gfx) => {
    renderPlan(g, plan, { clusters: false, labels: false });
    if (field && max > 0) {
      const bb = boundingBox(plan.buildingPerimeterWorld);
      const mpc = plan.metresPerCell;
      const cols = result.heatmapCols;
      for (let i = 0; i < field.length; i++) {
        const v = field[i]!;
        if (!Number.isFinite(v) || v <= 0) continue;
        const r = (i / cols) | 0;
        const c = i % cols;
        const p = g.w2s({ x: bb.minX + c * mpc, y: bb.minY + (r + 1) * mpc });
        g.ctx.fillStyle = id === 'los' ? LOS_FILL[levelOfService(v)]! : seq(v / max);
        g.ctx.fillRect(p.x, p.y, mpc * g.scale + 0.5, mpc * g.scale + 0.5);
      }
    }
    scaleBar(g);
  };

  return (
    <section aria-label="Maps" data-testid="maps">
      <label className="inline">Map <select value={id} onChange={(e) => setId(e.target.value as MapId)} data-testid="map-pick">
        {available.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
      </select></label>
      <ViewSwitch mode={view} onChange={setView} testId="maps-view" />
      <p className="chart-note" data-testid="map-what">{def.what}</p>
      <div className="seg" role="group" aria-label="Save this map">
        <button className="btn small" disabled={!field} data-testid="map-save-grid"
          onClick={() => field && downloadText(`${def.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.asc`, asciiGrid(field, gridFrame(plan, result), def.digits + 2), 'text/plain')}>Save as grid (.asc)</button>
        <button className="btn small" data-testid="map-save-png" onClick={() => {
          const c = wrap.current?.querySelector('canvas');
          if (!c) return;
          c.toBlob((b) => { if (!b) return; void b.arrayBuffer().then((buf) => downloadText(`${def.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`, new Uint8Array(buf), 'image/png')); }, 'image/png');
        }}>Save as picture (PNG)</button>
      </div>
      <div className="replay-canvas" ref={wrap}>
        {view === '3d'
          ? <View3D plan={plan} overlay={overlay} ariaLabel={`${def.label} map on the floor of the building in 3-D`} fallback={<PlanCanvas ref={canvas} paint={paint} initialFit={plan.buildingPerimeterWorld} cursor="default" ariaLabel={`${def.label} map`} />} />
          : <PlanCanvas ref={canvas} paint={paint} initialFit={plan.buildingPerimeterWorld} cursor="default" ariaLabel={`${def.label} map`} />}
      </div>
      <div className="map-legend" aria-label="Legend">
        {id === 'los'
          ? LOS.map((b, k) => <span key={b} className="legend-item"><span className="swatch-inline" style={{ background: LOS_FILL[k] }} />{b}{k < 5 ? ` < ${CROWD.losUpper[k]}` : ` ≥ ${CROWD.losUpper[4]}`}</span>)
          : (
            <>
              <span className="legend-ramp" style={{ background: `linear-gradient(to right, ${seq(0)}, ${seq(1)})` }} aria-hidden="true" />
              <span className="small">0 to {max.toFixed(def.digits)} {def.unit}</span>
            </>
          )}
        {id === 'los' ? <span className="small muted"> people/m²</span> : null}
      </div>
    </section>
  );
}
