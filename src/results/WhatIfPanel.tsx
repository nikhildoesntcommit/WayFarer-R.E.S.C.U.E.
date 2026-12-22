import { useEffect, useRef, useState } from 'react';
import { evaluateWhatIf, type WhatIfOutcome } from '../ai/findings';
import { analyseBuilding } from '../analysis/analyse';
import { Modal, Num } from '../components/Modal';
import { useApp } from '../store';
import type { Plan, SimulationResult } from '../types';
import type { Change } from './experiments';
import { Info } from '../help/Info';
import { tourEvent } from '../tour/tour';

function Delta({ before, after, unit = 's', lowerIsBetter = true, digits = 0 }: { before: number; after: number; unit?: string; lowerIsBetter?: boolean; digits?: number }) {
  const d = Number(after.toFixed(digits)) - Number(before.toFixed(digits)); // so that it is the difference of the two figures shown
  const good = lowerIsBetter ? d < -1e-9 : d > 1e-9;
  const bad = lowerIsBetter ? d > 1e-9 : d < -1e-9;
  return (
    <span className={`num ${good ? 'ok' : bad ? 'danger' : ''}`}>
      {d > 0 ? '+' : ''}
      {d.toFixed(digits)}
      <span className="unit">{unit}</span>
    </span>
  );
}

const notOut = (r: SimulationResult): number => (r.casualties + r.remaining) / Math.max(1, r.runs);

/** One change against the same people, seed and number of runs, in full, with the choice to keep it. */
export function WhatIfPanel({
  plan,
  result,
  changes,
  onClose,
}: {
  plan: Plan;
  result: SimulationResult;
  changes: Change[];
  onClose: () => void;
}) {
  const [picked, setPicked] = useState<Change | null>(null);
  const [outcome, setOutcome] = useState<WhatIfOutcome | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const token = useRef(0);

  useEffect(() => {
    if (!picked) return;
    const counter = token;
    const mine = ++counter.current;
    setOutcome(null);
    setError('');
    setProgress(0);
    evaluateWhatIf(picked.plan, result, plan.masterSeed, (p) => token.current === mine && setProgress(p.completed / p.total))
      .then((o) => { if (token.current !== mine) return; setOutcome(o); tourEvent('whatif-outcome'); })
      .catch((e: Error) => token.current === mine && setError(e.message));
    return () => {
      counter.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  const keep = () => {
    if (!outcome) return;
    const { findings } = analyseBuilding(outcome.plan, outcome.after);
    useApp.setState({ plan: { ...outcome.plan, updatedAt: Date.now() }, result: outcome.after, findings, analysis: null });
    onClose();
  };

  const d = outcome && (notOut(outcome.before) % 1 || notOut(outcome.after) % 1) ? 1 : 0;
  return (
    <Modal title="What if…" onClose={onClose}>
      {changes.length === 0 ? <p className="muted">There is nothing to change here.</p> : null}
      <div className="field">
        <div className="label-row"><label className="label" htmlFor="whatif-pick">Change to test</label><Info topic="results.whatif" /></div>
        <select id="whatif-pick" value={picked?.id ?? ''} onChange={(e) => setPicked(changes.find((c) => c.id === e.target.value) ?? null)}>
          <option value="">Choose a change…</option>
          {changes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </div>
      {picked && !outcome && !error ? (
        <div>
          <div className="bar"><span style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <p className="muted">Running it again with the same people…</p>
        </div>
      ) : null}
      {error ? <p className="danger" role="alert">{error}</p> : null}
      {outcome ? (
        <table className="data" data-testid="whatif-table">
          <thead>
            <tr><th></th><th className="n">Before</th><th className="n">After</th><th className="n">Change</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Usual time</th>
              <td className="n"><Num v={outcome.before.p50} unit="s" /></td>
              <td className="n"><Num v={outcome.after.p50} unit="s" /></td>
              <td className="n"><Delta before={outcome.before.p50} after={outcome.after.p50} /></td>
            </tr>
            <tr>
              <th scope="row">Worst case</th>
              <td className="n"><Num v={outcome.before.p95} unit="s" /></td>
              <td className="n"><Num v={outcome.after.p95} unit="s" /></td>
              <td className="n"><Delta before={outcome.before.p95} after={outcome.after.p95} /></td>
            </tr>
            <tr>
              <th scope="row">People who do not get out</th>
              <td className="n"><Num v={notOut(outcome.before)} digits={d} /></td>
              <td className="n"><Num v={notOut(outcome.after)} digits={d} /></td>
              <td className="n"><Delta before={notOut(outcome.before)} after={notOut(outcome.after)} unit="" digits={d} /></td>
            </tr>
          </tbody>
        </table>
      ) : null}
      <div className="actions">
        <button className="btn" onClick={onClose}>{outcome ? 'Leave it as it was' : 'Close'}</button>
        <button className="btn primary" disabled={!outcome} onClick={keep} data-testid="keep-change">Keep this change</button>
      </div>
    </Modal>
  );
}
