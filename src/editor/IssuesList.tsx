/** EDIT-22. The drawing checks: a count that opens a list, each item with "Show me" and, where there is one, a fix. */
import { useState } from 'react';
import type { WorldPoint } from '../types';
import type { CheckedIssue } from './checksCore';

export function IssuesList({ issues, show, fix }: { issues: CheckedIssue[]; show: (at: WorldPoint) => void; fix: (id: string, label: string) => void }) {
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
              {i.fixLabel ? <button className="btn small primary" onClick={() => fix(i.id, i.fixLabel!)} data-testid={`fix-${i.kind}`}>{i.fixLabel}</button> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
