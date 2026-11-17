import { useEffect, useMemo, useRef, useState } from 'react';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { CROWD } from '../constants';
import { renderPlan, scaleBar } from '../draw/render';
import { buildSimContext } from '../engine/context';
import { levelOfService } from '../engine/density';
import type { Plan, SimulationResult } from '../types';
import { boundingBox } from '../utils/geo';

/**
 * RES-05. Every map the simulation records, each with its units, a legend and a line saying what it shows.
 * Sequential maps use one hue from light to dark; level of service uses its six named bands.
 */
type MapId = 'peak' | 'mean' | 'los' | 'congested' | 'crush' | 'pressure' | 'shear' | 'delay' | 'travel' | 'usage' | 'speed';

interface MapDef { id: MapId; label: string; unit: string; what: string; digits: number }

const MAPS: MapDef[] = [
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
const LOS = ['A', 'B', 'C', 'D', 'E', 'F'];
const LOS_FILL = ['#e9f1fb', '#c5dbf5', '#8fb9ec', '#e8a33a', '#d9622b', '#a3201f'];

/** One hue, light to dark (alpha over the paper), for magnitudes. */
const seq = (v: number): string => `rgba(42, 120, 214, ${(0.12 + 0.78 * Math.min(1, Math.max(0, v))).toFixed(3)})`;

export function MapsPanel({ plan, result }: { plan: Plan; result: SimulationResult }) {
  const [id, setId] = useState<MapId>('mean');
  const canvas = useRef<PlanCanvasHandle>(null);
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
  const field: Float32Array | null = useMemo(() => {
    const m = result.maps;
    switch (id) {
      case 'mean': return m?.meanDensity ?? null;
      case 'peak': return result.densityHeatmap;
      case 'los': return m?.meanDensity ?? null;
      case 'congested': return m?.congestedS ?? null;
      case 'crush': return m?.crushS ?? null;
      case 'pressure': return m?.pressureS ?? null;
      case 'shear': return m?.shearS ?? null;
      case 'delay': return m?.delayS ?? null;
      case 'usage': return m?.usageS ?? null;
      case 'speed': return m?.speed ?? null;
      case 'travel': return travel;
    }
  }, [id, result, travel]);
  const max = useMemo(() => { let v = 0; if (field) for (const x of field) if (Number.isFinite(x) && x > v) v = x; return v; }, [field]);
  useEffect(() => { canvas.current?.redraw(); }, [field, id]);
  const def = MAPS.find((d) => d.id === id)!;
  const available = MAPS.filter((d) => d.id === 'travel' || d.id === 'peak' || (d.id === 'usage' ? !!result.maps?.usageS : d.id === 'speed' ? !!result.maps?.speed : !!result.maps));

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
      <p className="chart-note" data-testid="map-what">{def.what}</p>
      <div className="replay-canvas"><PlanCanvas ref={canvas} paint={paint} initialFit={plan.buildingPerimeterWorld} cursor="default" ariaLabel={`${def.label} map`} /></div>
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
