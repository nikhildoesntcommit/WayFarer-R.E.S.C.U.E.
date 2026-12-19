import type { Finding, Plan, SimulationResult } from '../types';

const secs = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);

/** The answer first: how long it takes, how bad a bad run is, and where the time goes. */
export function ResultHero({ result, findings, plan, onTry, canTry }: { result: SimulationResult; findings: Finding[]; plan: Plan | null; onTry: () => void; canTry: boolean }) {
  const people = result.totalPeople ?? Math.round((result.evacuated + result.casualties + result.remaining) / Math.max(1, result.runs));
  const left = result.remaining + result.casualties;
  const notOut = left / Math.max(1, result.runs);
  // below one person a run, an average reads as nonsense ("0.1 of 300 people"): say how rare it is instead
  const stays = notOut >= 1 ? `On average ${Math.round(notOut)} of ${people} do not get out.`
    : notOut > 0 ? `Nearly everyone gets out: over ${result.runs} runs, ${left} ${left === 1 ? 'person' : 'people'} did not.`
      : 'Everyone gets out.';
  const top = findings.find((f) => f.severity === 'critical') ?? findings.find((f) => f.severity === 'warning');
  const target = plan?.targetTimeS;
  const over = target ? result.p95 > target : false;
  const split = result.timeSplit;
  const total = split ? split.react + split.free + split.delayed : 0;
  const parts = split && total > 0 ? [
    { id: 'react', label: 'noticing and getting ready', s: split.react },
    { id: 'walk', label: 'walking', s: split.free },
    { id: 'queue', label: 'held up by others', s: split.delayed },
  ].filter((p) => p.s >= 0.5) : [];
  return (
    <section className="result-hero" aria-label="The answer" data-testid="result-hero">
      <div className="rh-main">
        <p className="rh-lead">{people === 1 ? 'The person is' : `The last of ${people} people is`} usually out after</p>
        <p className="rh-big" data-testid="hero-typical">{secs(result.p50)}</p>
        <p className="rh-sub">One run in twenty takes longer than <strong data-testid="hero-p95">{secs(result.p95)}</strong>.</p>
        <p className={`rh-verdict ${notOut > 0 || over ? 'bad' : 'good'}`}>
          {stays}
          {target ? ` ${over ? 'Over' : 'Within'} your ${secs(target)} target.` : ''}
        </p>
      </div>
      <div className="rh-side">
        {parts.length > 0 ? (
          <figure className="rh-split" aria-label="How the time is spent" data-testid="hero-split">
            <figcaption>Where an average person's time goes</figcaption>
            <div className="rh-bar" aria-hidden="true">{parts.map((p) => <span key={p.id} className={p.id} style={{ flexGrow: p.s }} />)}</div>
            <ul>{parts.map((p) => <li key={p.id} className={p.id}><strong>{secs(p.s)}</strong> {p.label}</li>)}</ul>
          </figure>
        ) : null}
        {top ? <p className="rh-finding">{top.recommendation || top.message}</p> : null}
        {canTry ? <button className="btn go" onClick={onTry} data-testid="hero-whatif">Try a change</button> : null}
      </div>
    </section>
  );
}
