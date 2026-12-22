import { MAP } from '../../constants';
import type { DataStatus, MapAnalysis, MapScenario } from '../../types';
import type { IndiaData } from '../../map/data/loader';
import { computeCyclone } from './cyclone';
import { assessMagnitude, computeEarthquake, mmiFromPga, mmiRoman, roadBlockProbability } from './earthquake';
import { computeRainFlood, rasterizeRivers } from './flood';
import { cellAreaKm2, cellIndexOf, hav, sumPopulation } from './geo';
import { checkPlace } from './place';
import { cycloneNeed, departMedianS, floodNeed, LEAVES, quakeNeed, seaShare } from './orders';

const riverCache = new WeakMap<object, Uint8Array>();

export function riversOf(data: IndiaData): Uint8Array {
  let r = riverCache.get(data);
  if (!r) {
    r = rasterizeRivers(data.grid, data.rivers);
    riverCache.set(data, r);
  }
  return r;
}

export function nearestTown(data: IndiaData, lat: number, lon: number): string {
  let best = 'the origin';
  let bd = Infinity;
  for (const s of data.shelters) {
    const d = hav(lat, lon, s.lat, s.lon);
    if (d < bd) { bd = d; best = s.name; }
  }
  return best;
}

/** Step C2 -> C3: "Compute affected area". */
export function analyseScenario(s: MapScenario, data: IndiaData): DataStatus<MapAnalysis> {
  const g = data.grid;
  const n = g.rows * g.cols;
  let affected: number[] = [];
  let surge: number[] = [];
  let field: Float32Array | null = null;
  let blockProb: Float32Array | null = null;
  let blockTime: Float32Array | null = null;
  let depth: Float32Array | null = null;
  let drop: Float32Array | null = null;
  let arrival: Float32Array | null = null;
  let durationS = 0;
  let warningS: number | undefined;
  let track: MapAnalysis['track'];
  const facts: string[] = [];
  const notes: string[] = [];

  const originCell = cellIndexOf(g, s.originLat, s.originLon);
  if (originCell < 0) return { status: 'missing', reason: 'That point is outside the map. Choose a place in India.' };
  const place = checkPlace(s.disasterKind, s.originLat, s.originLon, g, riversOf(data));
  if (!place.ok) return { status: 'missing', reason: place.reason };
  if (place.movedKm > 0) s = { ...s, originLat: place.lat, originLon: place.lon };
  const hours = (sec: number) => `${(sec / 3600).toFixed(sec < 36000 ? 1 : 0)} h`;

  if (s.disasterKind === 'earthquake') {
    const magnitude = s.magnitude ?? 7;
    const a = assessMagnitude(place.landLat, place.landLon, magnitude);
    if (a.level === 'not_credible') return { status: 'missing', reason: a.note };
    notes.push(a.note);
    const r = computeEarthquake(s.originLat, s.originLon, magnitude, MAP.earthquake.depthKmDefault, g, s.strikeDeg);
    affected = r.affectedCellIndices;
    field = r.pgaByCell;
    arrival = r.arrivalByCell;
    for (const i of affected) durationS = Math.max(durationS, r.arrivalByCell[i]!);
    blockProb = new Float32Array(n);
    for (const i of affected) blockProb[i] = roadBlockProbability(r.pgaByCell[i]!);
    facts.push(
      `The rupture is about ${Math.round(r.ruptureKm)} km long (Wells & Coppersmith), running ${Math.round(r.strikeDeg)}° from north through the epicentre.`,
      `The strongest shaking on land reaches intensity ${mmiRoman(r.peakMmi)} on the Mercalli scale; shaking above 0.1 g (about intensity ${mmiRoman(mmiFromPga(MAP.earthquake.damageThresholdPGA))}) is counted as damaging.`,
      `The strong shaking travels at about ${MAP.earthquake.sWaveKmS} km/s, so it reaches the edge of the damaged area after about ${Math.round(durationS)} s.`,
    );
  } else if (s.disasterKind === 'flood') {
    const rain = s.rainfallMm ?? 200;
    const r = computeRainFlood(s.originLat, s.originLon, rain, g, riversOf(data));
    if (!r.ok) return { status: 'missing', reason: r.reason };
    affected = r.base.floodedCellIndices;
    depth = r.base.depthByCell;
    field = r.base.depthByCell;
    blockTime = r.arrivalByCell;
    arrival = r.arrivalByCell;
    for (const i of affected) durationS = Math.max(durationS, r.arrivalByCell[i]!);
    warningS = affected.reduce((a, i) => Math.min(a, r.arrivalByCell[i]!), Infinity);
    notes.push(r.assessment.note);
    facts.push(
      `${Math.round(rain)} mm of rain in 24 h, a little less over the whole catchment, on soil that sheds about ${Math.round(r.runoffMm)} mm of it as runoff (SCS Curve Number).`,
      `The river here collects from about ${Math.round(r.catchmentKm2).toLocaleString('en-IN')} km² (found by routing water across the elevation grid) and peaks at about ${Math.round(r.peakDischargeM3s).toLocaleString('en-IN')} m³/s about ${r.timeToPeakH.toFixed(0)} h after the rain starts.`,
      `What the banks cannot hold stands about ${r.stageRiseM.toFixed(1)} m deep beside the river and thins out over connected low ground, by ${MAP.flood.lateralFallMPerKm} m for every km from the river.`,
    );
  } else {
    const r = computeCyclone(s.originLat, s.originLon, s.category ?? 3, g, { headingDeg: s.headingDeg, speedKmh: s.speedKmh, leadHours: s.leadHours });
    if ('error' in r) return { status: 'missing', reason: r.error };
    affected = r.affectedCellIndices;
    surge = r.surgeCellIndices;
    field = r.windByCell;
    depth = r.surgeDepthByCell;
    drop = r.surgeDropByCell;
    blockTime = r.blockTimeByCell;
    arrival = r.blockTimeByCell;
    track = r.track.map(({ t, lat, lon, vmax, rmaxKm }) => ({ t, lat, lon, vmax, rmaxKm }));
    durationS = r.leadS + 4 * 3600;
    warningS = r.leadS;
    const lf = r.track.find((p) => p.t >= r.leadS)!;
    facts.push(
      `The storm moves ${r.headingDeg}° from north at ${Math.round(r.speedKmh)} km/h and makes landfall ${hours(r.leadS)} after the alert, with its strongest winds on the right of its track.`,
      `Its core is ${Math.round(lf.rmaxKm)} km wide (radius of maximum wind); over land it weakens as Kaplan & DeMaria describe.`,
      `Storm surge peaks at about ${r.peakSurgeM.toFixed(1)} m on the coast to the right of the landfall point, as high as INCOIS expects of this coast in a storm of this strength, and loses about ${MAP.cyclone.surgeDecayMPerKm} m for every km inland.`,
      `Roads are treated as unsafe once the wind reaches ${MAP.cyclone.galeWindMS} m/s (gale force); the peak wind at landfall is ${Math.round(lf.vmax)} m/s.`,
    );
  }

  if (affected.length === 0) {
    return { status: 'missing', reason: 'Nothing on land is affected at this severity. Increase the severity or move the origin.' };
  }

  let area = 0;
  for (const i of affected) area += cellAreaKm2(g, g.lat[i]!);
  const mask = new Uint8Array(n);
  for (const i of affected) mask[i] = 1;
  // who has to leave, and who does
  const goes = LEAVES[s.disasterKind];
  const share = new Float32Array(n);
  const unsafe = new Uint8Array(n);
  let evacPop = 0;
  let stayPop = 0;
  let travelPop = 0;
  for (const i of affected) {
    const need =
      s.disasterKind === 'earthquake' ? quakeNeed(field?.[i] ?? 0)
      : s.disasterKind === 'flood' ? floodNeed(depth?.[i] ?? 0)
      : cycloneNeed(field?.[i] ?? 0, depth?.[i], drop?.[i]);
    share[i] = need * goes;
    stayPop += g.population[i]! * need * (1 - goes);
    evacPop += g.population[i]! * share[i]!;
    unsafe[i] =
      s.disasterKind === 'earthquake' ? ((field?.[i] ?? 0) >= MAP.earthquake.unsafePgaG ? 1 : 0)
      : s.disasterKind === 'flood' ? ((depth?.[i] ?? 0) >= MAP.flood.unsafeDepthM ? 1 : 0)
      // where the sea takes less than half of a place, its people go to a shelter farther inland in the same place
      : (field?.[i] ?? 0) >= MAP.cyclone.unsafeWindMS || seaShare(0.1, depth?.[i] ?? 0, drop?.[i] ?? 0) > 0.5 ? 1 : 0;
    if (unsafe[i]) travelPop += g.population[i]! * share[i]!;
  }
  const count = (v: number): string => Math.round(v).toLocaleString('en-IN');
  facts.push(
    `${count(evacPop + stayPop)} of the ${count(sumPopulation(g, affected))} people in the footprint live where it is not safe to stay. ${stayPop >= 1 ? `Surveys after real disasters in the region say that about ${Math.round(100 * goes)}% of such people leave, so ${count(evacPop)} do and ${count(stayPop)} stay at home.` : 'All of them leave.'}`,
    `Half of those who leave set off within ${hours(departMedianS(Number.isFinite(warningS) ? warningS : undefined))}${s.disasterKind === 'earthquake' ? ' of the shaking' : ' of the warning'}, some of them much later.`,
    `Of those who leave, ${count(travelPop)} have to travel out of the danger, and the others can go to a sound building in the same place.`,
  );
  const settlements = data.shelters
    .filter((t) => {
      const i = cellIndexOf(g, t.lat, t.lon);
      return i >= 0 && mask[i];
    })
    .sort((a, b) => b.population - a.population)
    .slice(0, 6)
    .map((t) => ({ name: t.name, population: t.population }));

  return {
    status: 'ok',
    data: {
      scenario: s,
      affectedCellIndices: affected,
      surgeCellIndices: surge,
      fieldByCell: field,
      totalPopulation: sumPopulation(g, affected),
      areaKm2: area,
      settlements,
      blockProbByCell: blockProb,
      blockTimeByCell: blockTime,
      depthByCell: depth,
      regionName: nearestTown(data, s.originLat, s.originLon),
      arrivalTimeByCell: arrival,
      durationS,
      track,
      facts,
      notes,
      evacShareByCell: share,
      evacPopulation: evacPop,
      stayPopulation: stayPop,
      travelPopulation: travelPop,
      unsafeByCell: unsafe,
      warningS: warningS !== undefined && Number.isFinite(warningS) ? warningS : undefined,
    },
  };
}
