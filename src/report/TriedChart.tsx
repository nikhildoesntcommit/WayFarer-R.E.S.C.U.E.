import type { Outcome } from '../insights/experiments';

/** "18 s sooner", "50 s longer", "no clear difference", or the people it leaves inside. */
export function effectOf(o: Outcome): string {
  const left = Math.round(o.notOut - o.notOutBefore);
  if (left >= 1) return `${left} more left inside`;
  if (left <= -1) return `${-left} more get out`;
  if (!o.sure) return 'no clear difference';
  return `${Math.round(Math.abs(o.deltaS))} s ${o.deltaS < 0 ? 'sooner' : 'longer'}`;
}

export const byEffect = (v: Outcome[]): Outcome[] => [...v].sort((a, b) => (a.notOut - a.notOutBefore) - (b.notOut - b.notOutBefore) || (a.sure ? a.deltaS : 0) - (b.sure ? b.deltaS : 0));

/** What each change did to the time the last person is out: to the left sooner, to the right longer. */
export function TriedChart({ outcomes }: { outcomes: Outcome[] }) {
  const rows = byEffect(outcomes);
  const size = (o: Outcome) => (o.sure ? o.deltaS : 0);
  const down = Math.max(0, ...rows.map((o) => -size(o))), up = Math.max(0, ...rows.map(size));
  const span = Math.max(1, down + up);
  const zero = (down / span) * 100;
  return (
    <ul className="tried" data-testid="tried">
      {rows.map((o) => {
        const v = size(o);
        return (
          <li key={o.id} data-testid={`tried-${o.kind}`}>
            <span className="tried-name">{o.label}</span>
            <span className="tried-plot" aria-hidden="true">
              <i className="tried-zero" style={{ left: `${zero}%` }} />
              {v ? <i className={`tried-bar ${v < 0 ? 'sooner' : 'longer'}`} style={{ left: `${v < 0 ? zero + (v / span) * 100 : zero}%`, width: `${(Math.abs(v) / span) * 100}%` }} /> : null}
            </span>
            <span className="tried-value">{effectOf(o)}</span>
          </li>
        );
      })}
    </ul>
  );
}
