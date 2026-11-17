/**
 * RES-16. Every number on the results screen opens its "why": what it is, how it was worked out, and what it rests on
 * (the inputs, the assumptions, the trials, the manifest that lets anyone make it again).
 */
import { RESPONSE_PRESETS } from '../constants';
import type { Plan, SimulationResult } from '../types';

export type FigureKey =
  | 'p95' | 'p50' | 'range' | 't95' | 'trials' | 'mean' | 'people' | 'evacuated' | 'casualties' | 'trapped' | 'notFinished' | 'peakDensity' | 'exit' | 'assembly';

interface Why { what: string; how: string }

const WHY: Record<FigureKey, Why> = {
  p95: { what: 'The time by which the last person is out in 95 of 100 trials.', how: 'Each trial is a complete evacuation with its own reaction times, walking speeds and door flows. The last-out times of all trials are sorted and the 95th percentile read off; the interval beside it is a bootstrap interval on that percentile.' },
  p50: { what: 'The time by which the last person is out in half of the trials.', how: 'The median of the last-out times of all trials, with a bootstrap interval.' },
  range: { what: 'Where the last-out time falls in 90 of 100 trials.', how: 'The 5th and 95th percentile of the last-out times. The spread comes from what is not known about the crowd (reaction, speed, door flow) and from chance.' },
  t95: { what: 'The time by which 95 of every 100 people who got out had done so (median over trials).', how: 'In each trial the people who got out are sorted by time and the 95th percentile read off; the median over trials is shown. Unlike the last-out time it is not driven by one slow person.' },
  trials: { what: 'How many complete evacuations were simulated.', how: 'Trials run in rounds and stop when the interval on the 95th percentile is narrower than the target, or at the most this plan is given.' },
  mean: { what: 'The average last-out time and its standard deviation across trials.', how: 'Arithmetic mean and standard deviation of the last-out times.' },
  people: { what: 'The people placed on the plan, in every trial.', how: 'The sum of the people areas and hotspots as marked.' },
  evacuated: { what: 'People who passed a final exit, per trial on average.', how: 'Counted at the exit line in every trial and averaged.' },
  casualties: { what: 'People overcome by a hazard before they got out, per trial on average.', how: 'A person is overcome once their exposure to a hazard zone or the indicative smoke passes its limit. The smoke model is indicative, not a fire model.' },
  trapped: { what: 'People with no usable way out at the end, per trial on average.', how: 'People still inside whose route was closed by a hazard or blocked exit, or who could make no further progress.' },
  notFinished: { what: 'People still on their way when the run reached its time limit, per trial on average.', how: 'Counted separately from trapped people: they had a way out but the run stopped first.' },
  peakDensity: { what: 'The highest local crowd density, averaged over trials.', how: 'Each person\'s Voronoi cell (clipped at walls and at 1 m) gives their density; the peak over the floor is taken in each trial and averaged.' },
  assembly: { what: 'When everyone who got out had reached an assembly area, in 95 of 100 trials.', how: 'Each person walks from the exit they used to the nearest assembly area in a straight line at their own walking speed. Paths, gates and crowding outside the building are not modelled yet, so this is a lower bound.' },
  exit: { what: 'How the crowd used each exit: share, people, mean queue wait, and flow against capacity.', how: 'Counted at each exit line in every trial and averaged. Capacity is the SFPE handbook value for the door\'s usable width.' },
};

export function provenance(key: FigureKey, result: SimulationResult, plan: Plan | null): { what: string; how: string; inputs: [string, string][] } {
  const m = result.manifest;
  const response = plan?.response ?? 'typical';
  const inputs: [string, string][] = [
    ['Trials', `${result.runs}${result.convergence ? ` (${result.convergence.converged ? 'settled' : 'not settled'}; at most ${result.convergence.maxTrials})` : ''}`],
    ['Reaction', `${RESPONSE_PRESETS[response].label}${plan ? `, alarm at ${plan.alarmTimeSeconds} s` : ''}`],
    ['Door flow basis', 'SFPE handbook: 1.3 people per second per metre of usable width (ASSUMED for every door until ENG-12)'],
    ['Movement model', m?.model ?? 'collision-free speed'],
  ];
  if (m) {
    inputs.push(['Seed', String(m.seed)], ['Engine', m.engine], ['Plan fingerprint', m.planHash], ['Constants fingerprint', m.constantsHash], ['Computed', `${m.createdAt.slice(0, 16).replace('T', ' ')} on ${m.device}`]);
  }
  return { ...WHY[key], inputs };
}

/** The "why" behind one figure. A native disclosure: works with a keyboard and a screen reader, and prints open. */
export function Why({ k, result, plan }: { k: FigureKey; result: SimulationResult; plan: Plan | null }) {
  const p = provenance(k, result, plan);
  return (
    <details className="why" data-testid={`why-${k}`}>
      <summary aria-label="Where this number comes from">?</summary>
      <div className="why-body">
        <p><strong>{p.what}</strong></p>
        <p>{p.how}</p>
        <dl>{p.inputs.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
      </div>
    </details>
  );
}
