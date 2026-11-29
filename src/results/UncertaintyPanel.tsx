import { useMemo } from 'react';
import { exitLabels } from '../ai/rules';
import type { Plan, SimulationResult } from '../types';
import { sensitivity, type Sensitivity } from '../uq/sensitivity';
import { tailAnalysis, type TailAnalysis, type TailFact } from '../uq/tail';
import { trialTable } from '../uq/table';
import { peopleSources } from '../utils/sources';

/**
 * UQ-03, UQ-04 and UQ-08 on the results screen: which unknown moves the answer most (a tornado chart), the two kinds of
 * uncertainty as two separate bands, and what the worst trials have in common. Everything here is computed from the
 * per-trial table the result already carries; nothing is simulated again.
 */
const fmtT = (s: number): string => (!Number.isFinite(s) ? '—' : Math.abs(s) < 120 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`);
const fmtSigned = (s: number): string => `${s >= 0 ? '+' : '−'}${fmtT(Math.abs(s))}`;
const pct = (v: number): string => `${Math.round(v * 100)} %`;

const KIND_LABEL: Record<string, string> = { adult: 'adults', child: 'children', elderly: 'older people', wheelchair: 'wheelchair users' };

/** Text for one fact about the worst trials; no internal identifiers reach the sentence (ANL-05). */
export function tailSentence(f: TailFact): string {
  const more = f.worst > f.all;
  switch (f.what) {
    case 'input': {
      const dir = f.key === 'preMovement' ? (more ? 'people were slower to react' : 'people reacted quicker')
        : f.key === 'speed' ? (more ? 'people walked faster' : 'people walked more slowly')
          : f.key === 'doorFlow' ? (more ? 'doors passed more people' : 'doors passed fewer people')
            : (more ? 'people kept further apart' : 'people followed more closely');
      return `${dir[0]!.toUpperCase()}${dir.slice(1)} than usual (multiplier ${f.worst.toFixed(2)} against ${f.all.toFixed(2)} on average).`;
    }
    case 'exit-load':
      return `${f.label} carried ${more ? 'more' : 'fewer'} people: ${Math.round(f.worst)} against ${Math.round(f.all)} on average.`;
    case 'exit-wait':
      return `The longest wait at ${f.label} was ${more ? 'longer' : 'shorter'}: ${fmtT(f.worst)} against ${fmtT(f.all)} on average.`;
    case 'last-kind':
      return `The last people out were ${KIND_LABEL[f.key] ?? 'one kind of person'} in ${pct(f.worst)} of the worst trials, against ${pct(f.all)} of all trials.`;
    case 'last-area':
      return `The last people out came from ${f.label} in ${pct(f.worst)} of the worst trials, against ${pct(f.all)} of all trials.`;
  }
}

export function useUncertainty(plan: Plan, result: SimulationResult): { sens: Sensitivity | null; tail: TailAnalysis | null } {
  return useMemo(() => {
    const t = trialTable(result);
    if (!t) return { sens: null, tail: null };
    const exits = exitLabels(plan);
    const areas = new Map(peopleSources(plan).map((c) => [c.id, c.label]));
    let sens: Sensitivity | null = null;
    let tail: TailAnalysis | null = null;
    try { sens = sensitivity(t); } catch { sens = null; }
    try { tail = tailAnalysis(t, (k, id) => (k === 'exit' ? (exits[id] ?? 'an exit') : (areas.get(id) ?? 'a people area'))); } catch { tail = null; }
    return { sens, tail };
  }, [plan, result]);
}

function Tornado({ s }: { s: Sensitivity }) {
  const span = Math.max(1e-9, ...s.bars.map((b) => Math.max(Math.abs(b.low - s.centre), Math.abs(b.high - s.centre))));
  return (
    <figure className="tornado" data-testid="tornado">
      <figcaption><strong>What moves the time the last person gets out</strong></figcaption>
      <div aria-hidden="true">
        {s.bars.map((b) => {
          const a = (b.low - s.centre) / span;
          const c = (b.high - s.centre) / span;
          const left = 50 + 50 * Math.min(a, c);
          const width = 50 * Math.abs(c - a);
          return (
            <div key={b.input} className="tornado-row">
              <span className="tornado-label">{b.label}</span>
              <span className="tornado-track"><span className="tornado-axis" /><span className="tornado-bar" style={{ left: `${left}%`, width: `${Math.max(0.5, width)}%` }} /></span>
            </div>
          );
        })}
      </div>
      <table className="data" data-testid="tornado-table">
        <thead><tr><th scope="col">Input</th><th scope="col" className="n">At its low end</th><th scope="col" className="n">At its high end</th><th scope="col" className="n">Share of the spread</th></tr></thead>
        <tbody>
          {s.bars.map((b) => (
            <tr key={b.input}>
              <th scope="row">{b.label}</th>
              <td className="n">{fmtT(b.low)} <span className="muted">(×{b.lowInput.toFixed(2)})</span></td>
              <td className="n">{fmtT(b.high)} <span className="muted">(×{b.highInput.toFixed(2)})</span></td>
              <td className="n">{pct(b.share)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted chart-note">
        Each bar: how far the answer moves when that input goes from the low to the high end of the values the {s.trials} trials used,
        with the others in the middle. Fitted to the trials themselves (a straight-line fit that explains {pct(s.explained)} of the spread); no extra simulation.
      </p>
    </figure>
  );
}

function Bands({ s }: { s: Sensitivity }) {
  return (
    <div data-testid="uq-bands">
      <h3>Two kinds of uncertainty</h3>
      <table className="data">
        <tbody>
          <tr>
            <th scope="row">From not knowing the crowd exactly</th>
            <td className="n" data-testid="band-knowledge">{fmtSigned(s.knowledge.low)} to {fmtSigned(s.knowledge.high)}</td>
          </tr>
          <tr>
            <th scope="row">From one evacuation to the next</th>
            <td className="n" data-testid="band-variability">{fmtSigned(s.variability.low)} to {fmtSigned(s.variability.high)}</td>
          </tr>
        </tbody>
      </table>
      <p className="muted chart-note">
        Both are 90 % bands about {fmtT(s.centre)}, the time with every input at its middle value. The first would shrink if the
        reaction time, walking speed and door flow of this crowd were measured; the second would not, because it comes from who
        happens to stand where and who reaches a door first.
      </p>
    </div>
  );
}

function Tail({ t }: { t: TailAnalysis }) {
  const facts = t.facts.slice(0, 6);
  return (
    <div data-testid="uq-tail">
      <h3>Why the worst trials are bad</h3>
      <p>
        In the {t.trials.length} slowest trials the last person left after {fmtT(t.thresholdS)} ({fmtT(t.worstMeanS)} on average, against {fmtT(t.allMeanS)} over all trials).
        {facts.length ? ' What they have in common:' : ' Nothing sets them apart from the rest: they are the ordinary spread of the crowd, not one cause.'}
      </p>
      {facts.length ? <ul>{facts.map((f) => <li key={`${f.what}-${f.key}`}>{tailSentence(f)}</li>)}</ul> : null}
      <p className="muted chart-note">Listed when the worst trials differ from all trials by at least half a standard deviation; the trial numbers are {t.trials.join(', ')} (replay any of them under Replay).</p>
    </div>
  );
}

export function UncertaintyPanel({ plan, result }: { plan: Plan; result: SimulationResult }) {
  const { sens, tail } = useUncertainty(plan, result);
  if (!sens && !tail) return <p className="muted" data-testid="uq-none">This result has too few trials (or was made before per-trial inputs were recorded) to say which unknown matters. Run it again with at least 20 trials.</p>;
  return (
    <div data-testid="uq-panel">
      {sens ? <Tornado s={sens} /> : null}
      {sens ? <Bands s={sens} /> : null}
      {tail ? <Tail t={tail} /> : null}
    </div>
  );
}
