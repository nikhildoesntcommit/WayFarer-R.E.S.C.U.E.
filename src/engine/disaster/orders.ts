import { MAP } from '../../constants';
import { mmiFromPga } from './earthquake';

const E = MAP.evac;

/**
 * Who has to leave, and who does. Most people inside a hazard footprint are safe where they are: `need` is the share whose
 * home will not do, by how hard the place is hit. Not everybody who is told to leave goes. People guard the house and the
 * cattle, do not believe the warning, or never hear it, and those who stay are in danger. Measured in surveys:
 *  - cyclone: 47% of the households of Puri town left before Fani in 2019 (TEPHINET survey of 210 households, 95% interval
 *    40 to 54%); about 52% on average in Bangladesh, 63% in the last severe cyclone. The middle of these is used.
 *  - flood: 84% of 820 households in villages hit by the Kosi in 2008 left, 16% stayed (UNDP 2009, Table 3.2).
 *  - earthquake: nobody can stay in a ruined house, and there is no warning to ignore.
 * The `need` shares are ASSUMED (docs/design-decisions.md), set so that the number who move has the scale of real events: 1.2 to
 * 1.55 million for Fani, about 1 million of 3.3 million affected for the Kosi, 1.4 of 5.4 million for Kerala in 2018.
 */
export const ORDERS = {
  /** everybody the sea can reach in depth, fewer where it only wets the ground; inland, those whose houses would not stand the wind */
  cyclone: { surge: [{ depth: 1, share: 1 }, { depth: 0.3, share: 0.8 }, { depth: 0.1, share: 0.35 }], wind50: 0.45, wind35: 0.18, wind25: 0.04 },
  /** flood depth (m) -> share of residents whose home is uninhabitable or cut off */
  flood: [{ depth: 2, share: 0.95 }, { depth: 1, share: 0.6 }, { depth: 0.5, share: 0.24 }, { depth: 0, share: 0.06 }],
  /** earthquake: Mercalli intensity -> share of residents displaced by damaged buildings (HAZUS-like) */
  quake: [{ mmi: 9, share: 0.7 }, { mmi: 8, share: 0.35 }, { mmi: 7, share: 0.1 }, { mmi: 0, share: 0.02 }],
} as const;

/** of those who have to leave, the share who go */
export const LEAVES = { cyclone: 0.55, flood: 0.84, earthquake: 1 } as const;

/** share of a place under more than `depthM` of sea water, which is `deepest` at its seaward side and loses `drop` across it */
export function seaShare(depthM: number, deepest: number, drop: number): number {
  return deepest <= depthM ? 0 : drop > 0 ? Math.min(1, (deepest - depthM) / drop) : 1;
}

export function cycloneNeed(wind: number, deepest = 0, drop = 0): number {
  const byWind = wind >= 50 ? ORDERS.cyclone.wind50 : wind >= 35 ? ORDERS.cyclone.wind35 : wind >= 25 ? ORDERS.cyclone.wind25 : 0;
  let need = 0;
  let counted = 0;
  for (const b of ORDERS.cyclone.surge) {
    const reached = seaShare(b.depth, deepest, drop);
    need += (reached - counted) * Math.max(byWind, b.share);
    counted = reached;
  }
  return need + (1 - counted) * byWind;
}

export function floodNeed(depthM: number): number {
  for (const b of ORDERS.flood) if (depthM >= b.depth) return b.share;
  return 0;
}

export function quakeNeed(pgaG: number): number {
  const mmi = mmiFromPga(pgaG);
  for (const b of ORDERS.quake) if (mmi >= b.mmi) return b.share;
  return 0;
}

/** When half of those who leave have left, in seconds after a warning of this length (or after an earthquake, which has none). */
export const departMedianS = (warningS: number | undefined): number =>
  warningS === undefined ? E.noWarningMedianS : Math.min(E.departMedianMaxS, E.departShareOfWarning * warningS);

/** Spread (lognormal sigma) of the time people take to leave after a warning of this length. */
export function departSpread(warningS: number | undefined): number {
  const { shortS, short, longS, long } = E.departSpread;
  if (warningS === undefined || warningS <= shortS) return short;
  return warningS >= longS ? long : short + ((long - short) * Math.log(warningS / shortS)) / Math.log(longS / shortS);
}
