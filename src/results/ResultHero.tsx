import type { Finding, Plan, SimulationResult } from '../types';

const secs = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

/** The answer first, in big type: when everyone is out, how sure, and the one thing that would help most. */
export function ResultHero({ result, findings, plan, onTry, canTry }: { result: SimulationResult; findings: Finding[]; plan: Plan | null; onTry: () => void; canTry: boolean }) {
  const people = result.totalPeople ?? Math.round((result.evacuated + result.casualties + result.remaining) / Math.max(1, result.runs));
  const notOut = (result.remaining + result.casualties) / Math.max(1, result.runs);
  const top = findings.find((f) => f.severity === 'critical') ?? findings.find((f) => f.severity === 'warning') ?? findings[0];
  const target = plan?.targetTimeS;
  const over = target ? result.p95 > target : false;
  return (
    <section className="result-hero" aria-label="The answer" data-testid="result-hero">
      <div className="rh-main">
        <p className="eyebrow">Everyone out by</p>
        <p className="rh-big">{secs(result.p95)}</p>
        <p className="rh-sub">in 95 of 100 trials · typically {secs(result.p50)} · {result.runs} trials</p>
        <div className="rh-chips">
          <span className="chip">{people} {people === 1 ? 'person' : 'people'}</span>
          {notOut > 0.05 ? <span className="chip red">{notOut.toFixed(1)} not out</span> : <span className="chip green">Everyone gets out</span>}
          {target ? <span className={`chip ${over ? 'red' : 'green'}`}>{over ? 'Over' : 'Within'} the {secs(target)} target</span> : null}
        </div>
      </div>
      {top ? (
        <div className="rh-side">
          <p className="eyebrow">What would help most</p>
          <p className="rh-finding"><strong>{top.recommendation || top.message}</strong></p>
          {canTry ? <button className="btn go" onClick={onTry} data-testid="hero-whatif">Try a change</button> : null}
        </div>
      ) : null}
    </section>
  );
}
