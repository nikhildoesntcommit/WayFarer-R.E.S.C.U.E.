/** What the three steps after a scan share: the bar at the top, and the one button at the bottom that leads on. */
import type { ReactNode } from 'react';

export const STEPS = ['Furnishing', 'People and hazards', 'Final check'] as const;

export function FlowTop({ step, back, children }: { /** 0, 1 or 2 */ step: number; back: () => void; children?: ReactNode }) {
  return (
    <header className="topbar flow-top">
      <button className="btn small" onClick={back} data-testid="flow-back">Back</button>
      <h1>{STEPS[step]}</h1>
      {children}
      <div className="flow-steps" role="img" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
        {STEPS.map((s, k) => <i key={s} className={k < step ? 'done' : k === step ? 'now' : ''} />)}
      </div>
    </header>
  );
}

export function FlowNext({ label, go, disabled }: { label: string; go: () => void; disabled?: boolean }) {
  return <div className="flow-next"><button className="btn go big block" disabled={disabled} onClick={go} data-testid="flow-next">{label}</button></div>;
}
