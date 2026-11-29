# Latin-hypercube sampling on the templates (UQ-02)

Measured on 29 November 2026 with `scripts/uq-lhs-templates.ts` on the development machine. For each template, the
mean time to get out, estimated from 40 trials, was worked out for 60 different seeds, once with the per-trial inputs
drawn by Latin-hypercube sampling (as the app does) and once drawn independently. The ratio of the two variances is the
share of trials the hypercube needs for the same precision: 0.70 means the same precision from 30 % fewer trials, the
plan's target.

Each variance comes from 60 seeds, so each ratio is uncertain: its 95 % interval is about the ratio divided and
multiplied by 1.67 (the F distribution with 59 and 59 degrees of freedom).

| Template | Variance, hypercube (s²) | Variance, independent (s²) | Ratio | 95 % interval of the ratio | Target met |
|---|---|---|---|---|---|
| Place of worship | 0.90 | 67.08 | 0.01 | 0.01 to 0.02 | yes |
| Wedding hall | 0.92 | 62.76 | 0.01 | 0.01 to 0.02 | yes |
| Metro concourse | 2.07 | 61.88 | 0.03 | 0.02 to 0.06 | yes |
| Shop floor | 5.57 | 62.33 | 0.09 | 0.05 to 0.15 | yes |
| Office floor | 7.25 | 70.41 | 0.10 | 0.06 to 0.17 | yes |
| Stadium stand section | 1.48 | 7.76 | 0.19 | 0.11 to 0.32 | yes |
| Assembly hall | 17.08 | 71.86 | 0.24 | 0.14 to 0.40 | yes |
| Clinic | 24.24 | 78.51 | 0.31 | 0.18 to 0.52 | yes |
| Classroom block | 3.68 | 8.80 | 0.42 | 0.25 to 0.70 | yes |
| Cinema auditorium | 35.85 | 69.97 | 0.51 | 0.31 to 0.86 | by the estimate; the interval reaches above 0.70 |
| Hostel corridor | 360.52 | 615.74 | 0.59 | 0.35 to 0.98 | by the estimate; the interval reaches above 0.70 |

Reading: on every template the hypercube needs fewer trials for the same precision; on nine of the eleven it needs
fewer than 70 % even at the upper end of the interval. Where the time is set by doors and crowding (most templates) the
gain is large; in the hostel corridor and the cinema, where who reacts last matters most, it is smaller.

These runs were made before the correction of 29 November 2026 that keeps companions inside their people area (see
`docs/plan-status.md`). That correction moves where some companions start; it does not change how the inputs are drawn,
which is what this measures.
