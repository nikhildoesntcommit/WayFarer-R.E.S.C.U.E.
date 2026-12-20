import type { InsightReport, WriterState } from '../insights/useInsights';
import { WRITER } from '../insights/write';
import type { Plan } from '../types';
import { PlanSketch } from './PlanSketch';
import { TriedChart } from './TriedChart';

interface Props {
  plan: Plan;
  report: InsightReport | null;
  progress: { done: number; total: number; now: string };
  failed: boolean;
  writer: WriterState;
  onWrite: () => void;
}

export function Insights({ plan, report, progress, failed, writer, onWrite }: Props) {
  if (failed) return <p className="muted">The changes could not be tried on this plan. The figures below still stand.</p>;
  if (!report) {
    return (
      <div className="trying no-print" role="status" data-testid="insights-working">
        <span className="spin" aria-hidden="true" />
        <div>
          <strong>Trying changes on your building</strong>
          <p>{progress.now ? `${progress.now} (${progress.done + 1} of ${progress.total})` : 'Choosing what to try'}</p>
          <progress max={Math.max(1, progress.total)} value={progress.done} aria-label="Changes tried" />
        </div>
      </div>
    );
  }
  const extra = report.insights.some((i) => i.id === 'new-exit') ? report.outcomes.find((o) => o.kind === 'new-exit')?.door : undefined;
  const written = report.insights.filter((i) => i.byModel).length;
  return (
    <div data-testid="insights">
      <p className="report-lead">{report.headline}</p>
      <PlanSketch plan={plan} places={report.places} extra={extra} />
      <ol className="insight-list">
        {report.insights.map((i) => (
          <li key={i.id} className={`insight ${i.tone}`} data-testid={`insight-${i.id}`} data-by={i.byModel ? 'model' : 'app'}>
            <h2>{i.title}</h2>
            <p>{i.text}</p>
            {i.points.todo ? <p className="insight-do">{i.points.todo}</p> : null}
          </li>
        ))}
      </ol>
      {writer.state === 'offer' || writer.state === 'error' ? (
        <div className="writer no-print">
          <button className="btn" onClick={onWrite} data-testid="write-insights">{writer.state === 'error' ? 'Try the on-device AI again' : 'Write this with on-device AI'}</button>
          <span className="muted">{writer.state === 'error' ? 'It did not start. It needs a connection the first time, and enough free memory.' : `Downloads ${WRITER.downloadMB} MB once. Your plan stays on this device.`}</span>
        </div>
      ) : null}
      {writer.state === 'loading' || writer.state === 'writing' ? (
        <p className="writer muted no-print" role="status">
          <span className="spin" aria-hidden="true" />
          {writer.state === 'loading' ? `Getting the AI ready: ${Math.round((writer.share ?? 0) * 100)}%` : 'Writing…'}
        </p>
      ) : null}
      {written > 0 && writer.state !== 'writing' ? <p className="writer muted" data-testid="written-by">{WRITER.name}, running on this device, worded {written} of these {report.insights.length}. The app checked every figure.</p> : null}

      <h2>What was tried</h2>
      <p className="muted">How much sooner or later the last person gets out, with the same people each time.</p>
      <TriedChart outcomes={report.outcomes} />
    </div>
  );
}
