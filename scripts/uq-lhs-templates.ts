/**
 * UQ-02 on the templates: does Latin-hypercube sampling of the per-trial inputs pin the mean time the last person leaves
 * down with fewer trials than independent draws? For each template the mean of 40 trials is estimated over many seeds,
 * once with each kind of sampling; the ratio of the two variances is the share of trials the hypercube needs for the same
 * precision (0.7 = the same precision from 30 % fewer trials).
 *
 * usage: npx vite-node scripts/uq-lhs-templates.ts [templateId] [seeds]   (writes one JSON line per template to stdout)
 */
import { runMonteCarloSync } from '../src/engine/pipeline';
import { TEMPLATES } from '../src/templates/catalogue';

const only = process.argv[2];
const seeds = Number(process.argv[3] ?? 24);
const TRIALS = 40;
for (const t of TEMPLATES.filter((x) => !only || x.id === only)) {
  const plan = t.build();
  const variance = (independent: boolean): number => {
    const est: number[] = [];
    for (let k = 1; k <= seeds; k++) est.push(runMonteCarloSync(plan, TRIALS, k * 7919, undefined, { independentParams: independent, noDensity: true }).result.mean);
    const m = est.reduce((s, v) => s + v, 0) / est.length;
    return est.reduce((s, v) => s + (v - m) * (v - m), 0) / (est.length - 1);
  };
  const t0 = Date.now();
  const lhs = variance(false);
  const iid = variance(true);
  console.log(JSON.stringify({ id: t.id, name: t.name, seeds, trials: TRIALS, lhs, iid, ratio: lhs / iid, seconds: (Date.now() - t0) / 1000 }));
}
