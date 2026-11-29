/** EDIT-22. The drawing checks: a count that opens a list, each item with "Show me" and, where there is one, a fix. */
import { useState } from 'react';
import type { DrawingIssue } from '../draw/liveChecks';
import type { Plan, WorldPoint } from '../types';

export function IssuesList({ issues, show, fix }: { issues: DrawingIssue[]; show: (at: WorldPoint) => void; fix: (apply: (p: Plan) => Plan, label: string) => void }) {
  const [open, setOpen] = useState(false);
  if (issues.length === 0) return null;
  return (
    <div className="issues" data-testid="drawing-checks">
      <button className="btn small" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid="drawing-checks-toggle">
        ▲ {issues.length} drawing check{issues.length === 1 ? '' : 's'}
      </button>
      {open ? (
        <ul>
          {issues.map((i) => (
            <li key={i.id} data-testid={`check-${i.kind}`}>
              <span>{i.text}</span>{' '}
              <button className="btn small" onClick={() => show(i.at)}>Show me</button>{' '}
              {i.fix ? <button className="btn small primary" onClick={() => fix(i.fix!.apply, i.fix!.label)} data-testid={`fix-${i.kind}`}>{i.fix.label}</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
