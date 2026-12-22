import { useEffect, useMemo, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { exitNames } from '../analysis/analyse';
import { PlanCanvas, type Gfx } from '../components/PlanCanvas';
import { KNOWLEDGE_LABELS, RESPONSE_PRESETS, type ResponsePreset } from '../constants';
import { renderPlan } from '../draw/render';
import { estimateText } from '../editor/Bars';
import { useChecks } from '../editor/checks';
import { buildSimContext } from '../engine/agents';
import { exitKnowledgeOf, type ExitKnowledge } from '../engine/knowledge';
import { firstFrame } from '../engine/pipeline';
import { drawPeople, frameAt } from '../simulation/visualiser';
import { useApp } from '../store';
import type { Hazard, Plan } from '../types';
import { polygonArea } from '../utils/geo';
import { totalPeople } from '../utils/sources';
import { DEFAULTS } from '../view3d/geometry';
import { FlowNext, FlowTop } from './Flow';
import { innerOutline } from './planBuilder';

const KIND_WORDS = [['adult', 'adults'], ['child', 'children'], ['older adult', 'older adults'], ['wheelchair user', 'wheelchair users']] as const;
const HAZARD_WORDS: Record<Hazard['kind'], string> = { fire_origin: 'Fire', blocked_exit: 'Blocked exit', no_go_zone: 'Hazard zone' };

/** How many of each: "3 tables, 1 bed". What a scan found has no name of its own. */
export function furnitureWords(plan: Plan): string {
  const n = new Map<string, number>();
  plan.obstaclesWorld.forEach((_, k) => {
    const l = plan.obstacleLabels?.[k]?.trim() ?? '', name = !l || l === 'Scanned' ? 'scanned piece' : l.toLowerCase();
    n.set(name, (n.get(name) ?? 0) + 1);
  });
  return [...n].map(([l, k]) => `${k} ${l}${k === 1 ? '' : /(s|x|ch|sh)$/.test(l) ? 'es' : 's'}`).join(', ') || 'None';
}

function Row({ name, children, to, action = 'Change' }: { name: string; children: ReactNode; to?: string; action?: string }) {
  return (
    <div className="check-row">
      <dt>{name}</dt><dd>{children}</dd>
      {to ? <Link to={to} className="linklike" aria-label={`${action}: ${name.toLowerCase()}`}>{action}</Link> : null}
    </div>
  );
}

/** The last step after a scan: everything the simulation will use, on one page, with everybody where they will start. */
export function FinalCheck() {
  const nav = useNavigate();
  const plan = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const patchPlan = useApp((s) => s.patchPlan);
  const { validation, last, quick } = useChecks(plan);
  useEffect(() => { if (hydrated && !plan) nav('/scan', { replace: true }); }, [hydrated, plan, nav]);

  const start = useMemo(() => { try { return plan ? firstFrame(buildSimContext(plan), plan.masterSeed) : null; } catch { return null; } }, [plan]);
  if (!plan) return null;

  const shown = validation ?? last;
  const problems = shown?.checks.filter((c) => c.blocking && !c.ok) ?? [];
  const names = exitNames(plan);
  const exits = plan.doors.filter((d) => d.isExit);
  const kinds = KIND_WORDS.map(([one, many], k) => { const n = start?.kinds?.reduce((s, x) => s + (x === k ? 1 : 0), 0) ?? 0; return n ? `${n} ${n === 1 ? one : many}` : ''; }).filter(Boolean);
  const people = totalPeople(plan);
  const paint = (g: Gfx) => {
    renderPlan(g, plan, { clusters: false });
    const f = start ? frameAt([start], 0) : undefined;
    if (f) drawPeople(g, f, start?.kinds);
  };
  return (
    <div className="screen flow final-check" data-testid="final-check">
      <FlowTop step={2} back={() => nav('/scan/mark')} />
      <div className="flow-body">
        <div className="flow-view" aria-hidden="true"><PlanCanvas paint={paint} initialFit={plan.buildingPerimeterWorld} fitPad={{ top: 16, bottom: 30 }} cursor="default" /></div>
        <div className="check-list">
          <dl>
            <div className="check-row">
              <dt><label htmlFor="check-name">Name</label></dt>
              <dd><input id="check-name" value={plan.name} onChange={(e) => patchPlan((p) => ({ ...p, name: e.target.value }))} data-testid="check-name" /></dd>
            </div>
            <Row name="Room" to="/draw" action="Edit walls">{polygonArea(innerOutline(plan)).toFixed(1)} m², ceiling {(plan.container?.heightM ?? DEFAULTS.levelHeightM).toFixed(1)} m</Row>
            <Row name="Ways out" to="/scan/mark">{exits.map((d) => `${names[d.id] ?? 'Exit'}, ${d.widthM.toFixed(1)} m wide`).join('; ') || 'None'}</Row>
            <Row name="Furniture" to="/scan/furnish">{furnitureWords(plan)}</Row>
            <Row name="People" to="/scan/mark"><span data-testid="check-people">{people}</span>{kinds.length > 1 ? `: ${kinds.join(', ')}` : ''}</Row>
            <Row name="Hazards" to="/scan/mark">{plan.hazards.map((h) => `${HAZARD_WORDS[h.kind]}${h.activeAtSeconds > 0 ? ` after ${h.activeAtSeconds} s` : ''}`).join(', ') || 'None'}</Row>
            <div className="check-row">
              <dt><label htmlFor="check-response">They react</label></dt>
              <dd><select id="check-response" value={plan.response ?? 'typical'} onChange={(e) => patchPlan((p) => ({ ...p, response: e.target.value as ResponsePreset }))} data-testid="check-response">
                {(Object.keys(RESPONSE_PRESETS) as ResponsePreset[]).map((r) => <option key={r} value={r}>{RESPONSE_PRESETS[r].label}</option>)}
              </select></dd>
            </div>
            {exits.length > 1 ? (
              <div className="check-row">
                <dt><label htmlFor="check-knowledge">The exits</label></dt>
                <dd><select id="check-knowledge" value={exitKnowledgeOf(plan)} onChange={(e) => patchPlan((p) => ({ ...p, exitKnowledge: e.target.value as ExitKnowledge }))} data-testid="check-knowledge">
                  {(Object.keys(KNOWLEDGE_LABELS) as ExitKnowledge[]).map((k) => <option key={k} value={k}>{KNOWLEDGE_LABELS[k].label}</option>)}
                </select></dd>
              </div>
            ) : null}
          </dl>
          <div role="status" data-testid="check-status">
            {problems.map((c) => <p key={c.id} className="danger">{c.detail}</p>)}
            {!problems.length ? shown?.warnings.map((w) => <p key={w.id} className={w.level === 'severe' ? 'danger' : 'warn-text'}>{w.text}</p>) : null}
            {!problems.length && quick && !quick.outOfRange.length ? <p className="muted">Quick estimate: {estimateText(quick)}.</p> : null}
          </div>
        </div>
      </div>
      <FlowNext label="Run simulation" disabled={!shown?.canSimulate} go={() => nav('/simulate', { state: { back: '/scan/check' } })} />
    </div>
  );
}
