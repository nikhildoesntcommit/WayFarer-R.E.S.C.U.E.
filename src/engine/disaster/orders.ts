import { mmiFromPga } from './earthquake';

/**
 * Who actually leaves? Most people inside a hazard footprint do not evacuate: sturdy buildings let them shelter in place,
 * and orders target the dangerous part. Evacuating the whole footprint, as V1 did, sends tens of millions of people down a
 * road skeleton and drowns every shelter. These shares are ASSUMPTIONS (see docs/design-decisions.md), set so that the model gives the
 * scale of real events: Fani 2019 moved 1.2 to 1.55 million people; the Kosi flood of 2008 affected 3.3 million and about
 * 1 million were evacuated; the Kerala floods of 2018 affected 5.4 million and displaced 1.4 million.
 */
export const ORDERS = {
  /** everybody the sea can reach in depth, fewer where it only wets the ground; inland, those whose houses would not stand the wind */
  cyclone: { surge: [{ depth: 1, share: 1 }, { depth: 0.3, share: 0.6 }, { depth: 0.1, share: 0.2 }], wind50: 0.25, wind35: 0.1, wind25: 0.02 },
  /** flood depth (m) -> share of residents who must leave (homes uninhabitable, access cut) */
  flood: [{ depth: 2, share: 0.8 }, { depth: 1, share: 0.5 }, { depth: 0.5, share: 0.2 }, { depth: 0, share: 0.05 }],
  /** earthquake: Mercalli intensity -> share of residents displaced by damaged buildings (HAZUS-like) */
  quake: [{ mmi: 9, share: 0.7 }, { mmi: 8, share: 0.35 }, { mmi: 7, share: 0.1 }, { mmi: 0, share: 0.02 }],
} as const;

export function cycloneShare(wind: number, surgeDepth: number): number {
  const byWind = wind >= 50 ? ORDERS.cyclone.wind50 : wind >= 35 ? ORDERS.cyclone.wind35 : wind >= 25 ? ORDERS.cyclone.wind25 : 0;
  for (const b of ORDERS.cyclone.surge) if (surgeDepth >= b.depth) return Math.max(byWind, b.share);
  return byWind;
}

export function floodShare(depthM: number): number {
  for (const b of ORDERS.flood) if (depthM >= b.depth) return b.share;
  return 0;
}

export function quakeShare(pgaG: number): number {
  const mmi = mmiFromPga(pgaG);
  for (const b of ORDERS.quake) if (mmi >= b.mmi) return b.share;
  return 0;
}
