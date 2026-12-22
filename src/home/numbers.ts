/**
 * What Home's first panel goes through: one piece of the app's mathematics at a time, with a worked sum and its curve.
 * Every figure is worked out here by the function or constant the simulator itself uses, so the panel cannot say anything
 * else than the app does.
 */
import { DOOR, FIRE, MAP, MONTE_CARLO, PRE_MOVEMENT, WALKING_SPEED, WEIDMANN } from '../constants';
import { SMOKE_SPEED, coDosePerMin, heatRelease, plumeFlow, radiantFlux, smokeSpeedShare } from '../engine/fire';
import { hollandB, hollandWindMS, rmaxKm } from '../engine/disaster/cyclone';
import { pgaG, ruptureLengthKm } from '../engine/disaster/earthquake';
import { scsRunoffMm } from '../engine/disaster/hydrology';
import { roomReactionS } from '../engine/reaction';
import { weidmannSpeed } from '../engine/speed';

export interface Idea {
  id: string;
  title: string;
  text: string;
  /** the sum, worked with real numbers */
  sum: string;
  /** the curve: y = f(x) over `from`..`to`, with the point the sum is about */
  from: number;
  to: number;
  f: (x: number) => number;
  at: number;
  x: string;
  y: string;
  /** the marked point in words */
  point: string;
  /** where to read more */
  link: string;
}

const wiki = (page: string) => `https://en.wikipedia.org/wiki/${page}`;
const door = (w: number) => (w - 2 * DOOR.boundaryLayerPerSide) * DOOR.specificFlowDefault;
const passing = (rho: number) => rho * weidmannSpeed(rho);
const bell = (x: number, mean: number, sd: number) => Math.exp(-((x - mean) ** 2) / (2 * sd * sd));
const late = (s: number) => (s <= 0 ? 0 : Math.exp(-(Math.log(s / PRE_MOVEMENT.personMedian) ** 2) / (2 * PRE_MOVEMENT.personSigma ** 2)) / s);
/** share of a bell curve below z (Abramowitz and Stegun 7.1.26) */
const below = (z: number) => { const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2); const e = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-z * z / 2); return z < 0 ? (1 - e) / 2 : (1 + e) / 2; };
const seen = (runs: number) => 1 - 0.95 ** runs;
const CLASS_M2 = 48, HALL_M2 = 300;
const STORM = { v: 58, lat: 20 };
const eye = rmaxKm(STORM.v, STORM.lat);
const wind = (km: number) => hollandWindMS(STORM.v, km, eye, hollandB(STORM.v));
const surge = 6;
/** minutes until the dose of carbon monoxide reaches 1 */
const coMinutes = (ppm: number) => 1 / coDosePerMin(ppm);
const reach = (deg: number) => 1.4 / Math.tan((deg * Math.PI) / 180);
const walk = (m: number) => m / WEIDMANN.v0;
/** ten metres of corridor, five of stairs at half speed, ten more of corridor */
const corridor = (m: number) => walk(Math.min(m, 10)) + 2 * walk(Math.max(0, Math.min(m, 15) - 10)) + walk(Math.max(0, m - 15));

export const IDEAS: Idea[] = [
  {
    id: 'speed', title: 'A crowd slows itself down', link: wiki('Crowd_simulation'),
    text: 'Nobody can walk faster than the gap in front of them allows. WayFarer works out that gap for every person, ten times a second, and the crowd slows down as the floor fills.',
    sum: `At 2 people per m², ${WEIDMANN.v0} m/s drops to ${weidmannSpeed(2).toFixed(2)} m/s`,
    from: 0.2, to: 5.4, f: weidmannSpeed, at: 2, x: 'people per m²', y: 'walking speed', point: `${weidmannSpeed(2).toFixed(2)} m/s`,
  },
  {
    id: 'flow', title: 'Pushing forward slows everyone', link: wiki('Fundamental_diagram_of_traffic_flow'),
    text: 'How many people get past a point is how closely they stand times how fast they walk. Up to about two people per square metre, closer is better. Beyond that, they lose more speed than they gain.',
    sum: `2 × ${weidmannSpeed(2).toFixed(2)} ≈ ${passing(2).toFixed(1)}, but 4 × ${weidmannSpeed(4).toFixed(2)} ≈ ${passing(4).toFixed(1)}`,
    from: 0.05, to: 5.4, f: passing, at: 2, x: 'people per m²', y: 'people passing', point: `${passing(2).toFixed(1)} a second per metre`,
  },
  {
    id: 'door', title: 'A door has a speed limit', link: wiki('Emergency_evacuation'),
    text: `People keep clear of the frame, so ${Math.round(100 * DOOR.boundaryLayerPerSide)} cm on each side of a door goes unused. What is left lets ${DOOR.specificFlowDefault} people through each second for every metre.`,
    sum: `(0.9 − ${2 * DOOR.boundaryLayerPerSide}) × ${DOOR.specificFlowDefault} = ${door(0.9).toFixed(2)} people a second`,
    from: 0.6, to: 2.4, f: door, at: 0.9, x: 'width of the door, m', y: 'people a second', point: `${door(0.9).toFixed(2)} at 0.9 m`,
  },
  {
    id: 'reaction', title: 'Big rooms are slow to start', link: wiki('Pre-movement_time'),
    text: `Three people in an office see each other get up and go. In a hall, word has to spread. The delay grows with the floor area and levels off at about ${PRE_MOVEMENT.roomMostS} seconds.`,
    sum: `Classroom of ${CLASS_M2} m²: ${PRE_MOVEMENT.roomMostS} × (1 − e^(−${CLASS_M2}/${PRE_MOVEMENT.roomFullM2})) = ${roomReactionS('typical', CLASS_M2).toFixed(0)} s`,
    from: 0, to: HALL_M2, f: (a) => roomReactionS('typical', a), at: CLASS_M2, x: 'floor area, m²', y: 'delay', point: `${roomReactionS('typical', CLASS_M2).toFixed(0)} s in a classroom`,
  },
  {
    id: 'lognormal', title: 'There is always a slow one', link: wiki('Log-normal_distribution'),
    text: 'Once a room starts to move, most people need a second or two more. A few need much longer, and nobody can start before the bell. That gives a lopsided curve with a long tail.',
    sum: `Half need under ${PRE_MOVEMENT.personMedian} s. One in twenty needs over ${(PRE_MOVEMENT.personMedian * Math.exp(1.645 * PRE_MOVEMENT.personSigma)).toFixed(1)} s`,
    from: 0, to: 8, f: late, at: PRE_MOVEMENT.personMedian, x: 'seconds', y: 'share of people', point: `half by ${PRE_MOVEMENT.personMedian} s`,
  },
  {
    id: 'walkers', title: 'No two people walk alike', link: wiki('Preferred_walking_speed'),
    text: `Everyone gets a walking speed of their own, drawn from a bell curve. Adults average ${WALKING_SPEED.adultMean} m/s, children ${WALKING_SPEED.childMean} m/s and older people ${WALKING_SPEED.elderlyMean} m/s.`,
    sum: `Two adults in three walk at ${(WALKING_SPEED.adultMean - WALKING_SPEED.adultStdDev).toFixed(2)} to ${(WALKING_SPEED.adultMean + WALKING_SPEED.adultStdDev).toFixed(2)} m/s`,
    from: WALKING_SPEED.adultMin, to: WALKING_SPEED.adultMax, f: (v) => bell(v, WALKING_SPEED.adultMean, WALKING_SPEED.adultStdDev), at: WALKING_SPEED.adultMean, x: 'walking speed, m/s', y: 'share of adults', point: `average ${WALKING_SPEED.adultMean} m/s`,
  },
  {
    id: 'routes', title: 'The way out is a ripple', link: wiki('Fast_marching_method'),
    text: 'Imagine a ripple that starts at the exit and spreads round every corner. The moment it reaches you is your walking time. On stairs it travels at half the speed.',
    sum: `10 m of floor takes ${walk(10).toFixed(1)} s. So do 5 m of stairs`,
    from: 0, to: 25, f: corridor, at: 15, x: 'metres to the exit', y: 'walking time', point: `stairs end, ${corridor(15).toFixed(0)} s`,
  },
  {
    id: 'runs', title: 'One run is one throw of the dice', link: wiki('Monte_Carlo_method'),
    text: `The same drill takes a different time every day. WayFarer repeats it up to ${MONTE_CARLO.defaultRuns} times with new starting places, speeds and reactions, so that rare bad days turn up too.`,
    sum: `Chance of seeing a 1-in-20 day in 40 runs: 1 − 0.95⁴⁰ = ${Math.round(seen(40) * 100)} %`,
    from: 0, to: 100, f: seen, at: 40, x: 'runs', y: 'chance', point: `${Math.round(seen(40) * 100)} % after 40 runs`,
  },
  {
    id: 'worst', title: 'Plan for the bad day', link: wiki('Percentile'),
    text: 'Sort all the runs from fastest to slowest. The middle one is the usual time. The worst case is the time that 95 in every 100 runs stay under.',
    sum: '200 runs in order: number 190 is the worst case',
    from: -2.6, to: 2.6, f: below, at: 1.645, x: 'time to empty the building', y: 'runs finished', point: '95 in 100',
  },
  {
    id: 'error', title: 'When to stop repeating', link: wiki('Standard_error'),
    text: `Every extra run makes the answer a little steadier, but by less each time. To halve the error you need four times as many. WayFarer stops once the worst case is known to within ${MONTE_CARLO.targetRel * 100} %.`,
    sum: 'Error ∝ 1/√runs, so 160 runs are twice as exact as 40',
    from: 5, to: 200, f: (n) => 1 / Math.sqrt(n), at: 40, x: 'runs', y: 'error', point: '40 runs',
  },
  {
    id: 'pairs', title: 'A fair test of a wider door', link: wiki('Variance_reduction'),
    text: 'To test a change, the same people leave twice, from the same places and with the same reactions. Their luck is the same both times, so any difference comes from the door.',
    sum: 'Runs that are 90 % alike cut the error by √(1 − 0.9), to about a third',
    from: 0, to: 1, f: (r) => Math.sqrt(1 - r), at: 0.9, x: 'how alike the two runs are', y: 'error', point: 'a third',
  },
  {
    id: 'fire', title: 'Fire grows with time squared', link: wiki('Flashover'),
    text: 'A fire spreads outwards, so the area burning grows faster and faster. Fire engineers use one standard curve for furnished rooms. Twice the time means four times the fire.',
    sum: `${FIRE.alphaKWs2} × 146² = ${Math.round(heatRelease(146) / 10) * 10} kW in under two and a half minutes`,
    from: 0, to: 300, f: heatRelease, at: 146, x: 'seconds', y: 'heat', point: '1 megawatt',
  },
  {
    id: 'heat', title: 'Step back, lose the heat', link: wiki('Inverse-square_law'),
    text: 'Heat from a fire spreads over a sphere, and a sphere twice as wide has four times the surface. People in WayFarer turn back where the heat would burn them.',
    sum: `1 MW fire: ${radiantFlux(1000, 2).toFixed(1)} kW/m² at 2 m, ${radiantFlux(1000, 4).toFixed(1)} kW/m² at 4 m`,
    from: 1.2, to: 8, f: (d) => radiantFlux(1000, d), at: 2, x: 'metres from the fire', y: 'heat', point: `${radiantFlux(1000, 2).toFixed(1)} kW/m² at 2 m`,
  },
  {
    id: 'plume', title: 'High ceilings make more smoke', link: wiki('Plume_(fluid_dynamics)'),
    text: 'Rising smoke pulls in air, so the further it climbs, the more of it there is. A tall hall has far more room for it, though, and still stays clear for longer.',
    sum: `1 MW fire: ${plumeFlow(1000, 2).toFixed(1)} kg of smoke a second at 2 m, ${plumeFlow(1000, 4).toFixed(1)} kg at 4 m`,
    from: 0.2, to: 6, f: (z) => plumeFlow(1000, z), at: 2, x: 'height above the fire, m', y: 'smoke', point: `${plumeFlow(1000, 2).toFixed(1)} kg a second`,
  },
  {
    id: 'visibility', title: 'Smoke slows you down first', link: wiki('Absorbance'),
    text: 'Smoke soaks up light, and people who cannot see feel their way along. WayFarer slows each person by how thick the smoke is where they are.',
    sum: `Optical density 0.3 per metre: ${SMOKE_SPEED.clear} − ${SMOKE_SPEED.perDensity} × 0.3 = ${Math.round(smokeSpeedShare(0.3) * 100)} % of normal speed`,
    from: 0, to: 0.55, f: smokeSpeedShare, at: 0.3, x: 'optical density, per metre', y: 'speed', point: `${Math.round(smokeSpeedShare(0.3) * 100)} %`,
  },
  {
    id: 'dose', title: 'Poison adds up breath by breath', link: wiki("Haber%27s_rule"),
    text: 'What matters is how strong the carbon monoxide is and how long you breathe it. WayFarer adds up the dose along each person’s own path. At a dose of 1 they collapse.',
    sum: `5,000 parts per million: ${coMinutes(5000).toFixed(1)} minutes. Twice that: ${coMinutes(10000).toFixed(1)}`,
    from: 2000, to: 16000, f: coMinutes, at: 5000, x: 'carbon monoxide, parts per million', y: 'time to collapse', point: `${coMinutes(5000).toFixed(1)} min`,
  },
  {
    id: 'voronoi', title: 'Your own patch of floor', link: wiki('Voronoi_diagram'),
    text: 'Give every person the floor that is nearer to them than to anyone else. The smaller that patch, the tighter the crowd. WayFarer measures it for everybody once a second.',
    sum: `1 ÷ 0.21 m² = ${(1 / 0.21).toFixed(1)} people per m². Any tighter is dangerous`,
    from: 0.185, to: 1.5, f: (a) => 1 / a, at: 0.21, x: 'your patch, m²', y: 'crowding', point: 'dangerous',
  },
  {
    id: 'cyclone', title: 'The calm in the middle', link: wiki('Eye_(cyclone)'),
    text: 'A cyclone is almost still at its centre. The wind peaks in a ring around the eye and dies away slowly outside it. The map works it out for every place the storm passes.',
    sum: `Category 4: ${Math.round(STORM.v * 3.6)} km/h at ${Math.round(eye)} km from the centre, ${Math.round(wind(150) * 3.6)} km/h at 150 km`,
    from: 1, to: 300, f: wind, at: eye, x: 'km from the centre', y: 'wind', point: `${Math.round(STORM.v * 3.6)} km/h`,
  },
  {
    id: 'surge', title: 'How far inland the sea comes', link: wiki('Storm_surge'),
    text: `A cyclone pushes the sea ashore. Fields and houses hold it back, so the water drops by about ${Math.round(MAP.cyclone.surgeDecayMPerKm * 100)} cm for every kilometre it travels over flat land.`,
    sum: `${surge} m ÷ ${MAP.cyclone.surgeDecayMPerKm} m per km = ${Math.round(surge / MAP.cyclone.surgeDecayMPerKm)} km`,
    from: 0, to: 20, f: (km) => Math.max(0, surge - MAP.cyclone.surgeDecayMPerKm * km), at: 10, x: 'km from the coast', y: 'depth of water', point: `${(surge - MAP.cyclone.surgeDecayMPerKm * 10).toFixed(1)} m at 10 km`,
  },
  {
    id: 'shaking', title: 'Shaking fades with distance', link: wiki('Peak_ground_acceleration'),
    text: 'Earthquake waves spread out and lose energy in the rock. The map adds up both effects for every place, then finds the towns where ordinary houses would be damaged.',
    sum: `Magnitude 7: ${pgaG(7, 30, false).toFixed(2)} g at 30 km, ${pgaG(7, 100, false).toFixed(2)} g at 100 km`,
    from: 12, to: 200, f: (km) => pgaG(7, km, false), at: 30, x: 'km from the rupture', y: 'shaking', point: `${pgaG(7, 30, false).toFixed(2)} g`,
  },
  {
    id: 'magnitude', title: 'One step up, four times the fault', link: wiki('Moment_magnitude_scale'),
    text: 'The magnitude scale is logarithmic. Each whole step means a break in the ground about four times as long, so a magnitude 8 shakes a far larger area than a 7.',
    sum: `Magnitude 7 breaks ${Math.round(ruptureLengthKm(7))} km of rock, magnitude 8 about ${Math.round(ruptureLengthKm(8) / 10) * 10} km`,
    from: 5, to: 8.4, f: ruptureLengthKm, at: 7, x: 'magnitude', y: 'length of the break', point: `${Math.round(ruptureLengthKm(7))} km`,
  },
  {
    id: 'rain', title: 'Twice the rain, far more flood', link: wiki('Runoff_curve_number'),
    text: 'The first rain soaks into the ground. Once the soil is wet, almost everything that falls runs off into the river. So a flood grows faster than the rain does.',
    sum: `100 mm of rain sends ${Math.round(scsRunoffMm(100, 80))} mm to the river. 200 mm sends ${Math.round(scsRunoffMm(200, 80))} mm`,
    from: 0, to: 300, f: (p) => scsRunoffMm(p, 80), at: 100, x: 'rain in a day, mm', y: 'runs off', point: `${Math.round(scsRunoffMm(100, 80))} mm`,
  },
  {
    id: 'scan', title: 'A room from one triangle', link: wiki('Trigonometry'),
    text: 'Aim the phone at a corner of the floor. The phone, the floor below it and the corner make a right-angled triangle, so the tilt of the phone gives the distance.',
    sum: `1.4 m ÷ tan 30° = ${reach(30).toFixed(1)} m`,
    from: 14, to: 70, f: reach, at: 30, x: 'tilt below level, degrees', y: 'distance', point: `${reach(30).toFixed(1)} m at 30°`,
  },
  {
    id: 'echo', title: 'Counting people with an echo', link: wiki('Time_of_flight'),
    text: 'S.C.O.U.T. sends a click across the doorway and times how long it takes to come back. When somebody walks through, the echo returns sooner, and the box counts them.',
    sum: '343 m/s × 0.0052 s ÷ 2 = 0.9 m',
    from: 0, to: 12, f: (ms) => (343 * ms) / 2000, at: 5.2, x: 'echo, thousandths of a second', y: 'distance', point: '0.9 m, the door frame',
  },
];
