/** What surrounds the canvas: the validation bar, and the controls for the selected wall or piece of furniture. */
import type { Estimate } from '../ai/surrogate';
import { addObstacles, movePoly, setWallLength, splitWall } from '../draw/model';
import { rebuildPlan, uid } from '../draw/tools';
import type { Validation } from '../marking/validation';
import type { Plan } from '../types';
import type { EditorMode } from './types';

const fmtEst = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

export function ValidationBar({ shown, nextOk, quick, mode }: { shown: Validation; nextOk: boolean; quick: Estimate | null; mode: EditorMode }) {
  const firstProblem = shown.checks.find((c) => !c.ok)?.detail;
  return (
    <div className="validation" data-testid="validation" aria-live="polite">
      {shown.checks.map((c) => (
        <span className="row" key={c.id} title={c.detail}>
          <span className={c.ok ? 'ok' : c.blocking ? 'danger' : 'warn-text'}>{c.ok ? '✓' : c.blocking ? '✗' : '!'}</span> {c.label}
        </span>
      ))}
      {nextOk && quick ? (
        <span className="muted" data-testid="quick-estimate" title="A small neural network trained on simulated rooms; the full simulation is more precise.">
          Quick estimate: last person out in about {fmtEst(quick.p95)} (likely {fmtEst(quick.p95Low)}–{fmtEst(quick.p95High)}){quick.outOfRange.length > 0 ? ' · outside the model’s training range, treat with caution' : ''}
        </span>
      ) : null}
      {!nextOk ? <span className="muted">{shown.checks.find((c) => c.blocking && !c.ok)?.detail}</span> : firstProblem ? <span className="warn-text">{firstProblem}</span> : null}
      {mode === 'mark' && shown.warnings.length > 0 ? (
        <ul className="warnings" data-testid="warnings" style={{ flexBasis: '100%', margin: '2px 0 0', paddingLeft: 18 }}>
          {shown.warnings.map((w) => <li key={w.id} className={w.level === 'severe' ? 'danger' : 'warn-text'}>{w.text}</li>)}
        </ul>
      ) : null}
    </div>
  );
}

/** Typed length, split and delete for a selected wall; duplicate and delete for selected furniture. */
export function SelectionBar({ plan, selectedId, mode, lenStr, setLenStr, edit, remove }: {
  plan: Plan; selectedId: string | null; mode: EditorMode; lenStr: string; setLenStr: (s: string) => void;
  edit: (fn: (p: Plan) => Plan, label: string, key?: string) => void; remove: () => void;
}) {
  if (mode !== 'draw' || !selectedId) return null;
  const wall = (plan.wallSegments ?? []).find((s) => s.id === selectedId);
  if (wall) {
    const ok = Number(lenStr) >= 0.1 && Number(lenStr) <= 1000;
    return (
      <span className="seg" data-testid="wall-inspector">
        <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          Length (m)
          <input value={lenStr} inputMode="decimal" style={{ width: '5.5em' }} aria-label="Wall length in metres" data-testid="wall-length"
            onChange={(e) => setLenStr(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click(); }} />
          <button className="btn small" data-testid="wall-length-set" disabled={!ok} onClick={() => edit((p) => rebuildPlan(setWallLength(p, wall.id, Number(lenStr))), 'Set wall length', `length:${wall.id}`)}>Set</button>
        </label>
        <button className="btn small" onClick={() => edit((p) => rebuildPlan(splitWall(p, wall.id, { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }, uid('wall'))), 'Split wall')}>Split in two</button>
        <button className="btn small danger" onClick={remove}>Delete wall</button>
      </span>
    );
  }
  const k = selectedId.startsWith('obstacle-') ? Number(selectedId.slice(9)) : -1;
  if (k < 0 || !plan.obstaclesWorld[k]) return null;
  return (
    <span className="seg">
      <button className="btn small" onClick={() => edit((p) => addObstacles(p, [movePoly(p.obstaclesWorld[k]!, 0.5, -0.5)], p.obstacleLabels?.[k] ?? '', () => uid('obstacle')), 'Duplicate furniture')}>Duplicate</button>
      <button className="btn small danger" onClick={remove}>Delete</button>
    </span>
  );
}
