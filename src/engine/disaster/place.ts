/**
 * Can this disaster begin here? Asked as soon as a point is tapped or typed, so that a place the model has nothing to say
 * about is refused at once, with the reason, and not after the affected area has been worked out.
 *
 * A flood needs a river that is on the map, and a cyclone needs a coast. A tap is rarely exact, so a point near one is
 * moved onto it. An earthquake may lie a little outside the country (under the sea, across a border), but its shaking has
 * to reach Indian land, which is the only land whose people are counted.
 */
import { MAP } from '../../constants';
import type { IndiaGrid } from '../../types';
import { cellIndexOf, hav } from './geo';

export type PlaceCheck =
  | { ok: true; lat: number; lon: number; /** how far the point was moved to reach the river or the coast; 0 = not moved */ movedKm: number; /** distance to Indian land; 0 = on it */ offLandKm: number; landLat: number; landLon: number }
  | { ok: false; reason: string };

/** The nearest cell with mask = 1, within `maxKm`. */
function nearestCell(grid: IndiaGrid, mask: Uint8Array, lat: number, lon: number, maxKm: number, alsoLand = false): { i: number; km: number } | null {
  const kmPerCell = grid.resDeg * 111.195;
  const span = Math.ceil(maxKm / (kmPerCell * Math.max(0.5, Math.cos((lat * Math.PI) / 180)))) + 1;
  const r0 = Math.floor((lat - grid.minLat) / grid.resDeg);
  const c0 = Math.floor((lon - grid.minLon) / grid.resDeg);
  let best = -1;
  let bd = Infinity;
  for (let r = Math.max(0, r0 - span); r <= Math.min(grid.rows - 1, r0 + span); r++)
    for (let c = Math.max(0, c0 - span); c <= Math.min(grid.cols - 1, c0 + span); c++) {
      const i = r * grid.cols + c;
      if (!mask[i] || (alsoLand && !grid.landMask[i])) continue;
      const d = hav(lat, lon, grid.lat[i]!, grid.lon[i]!);
      if (d < bd) { bd = d; best = i; }
    }
  return best >= 0 && bd <= maxKm ? { i: best, km: bd } : null;
}

export function checkPlace(kind: 'earthquake' | 'flood' | 'cyclone', lat: number, lon: number, grid: IndiaGrid, riverCells: Uint8Array): PlaceCheck {
  const here = cellIndexOf(grid, lat, lon);
  if (here < 0) return { ok: false, reason: 'That point is outside the map. Choose a place in India.' };
  const onLand = grid.landMask[here] === 1;
  if (kind === 'earthquake') {
    if (onLand) return { ok: true, lat, lon, movedKm: 0, offLandKm: 0, landLat: lat, landLon: lon };
    const land = nearestCell(grid, grid.landMask, lat, lon, MAP.earthquake.maxOffLandKm);
    if (!land) return { ok: false, reason: `That point is more than ${MAP.earthquake.maxOffLandKm} km from India. The map only knows the people of India, so choose an epicentre in India or close to it.` };
    return { ok: true, lat, lon, movedKm: 0, offLandKm: land.km, landLat: grid.lat[land.i]!, landLon: grid.lon[land.i]! };
  }
  const river = kind === 'flood';
  // a cell is about 5.5 km across, so a point within half a diagonal of its centre may already be on the river or the coast
  const onIt = (grid.resDeg * 111.195 * Math.SQRT2) / 2;
  const maxKm = river ? MAP.flood.snapKm : MAP.cyclone.snapKm;
  const hit = nearestCell(grid, river ? riverCells : grid.coastMask, lat, lon, maxKm, river);
  if (!hit) {
    return { ok: false, reason: river
      ? `There is no river on the map within ${maxKm} km of that point, so nothing there can flood. Choose a point on a river (the blue lines).`
      : `A cyclone makes landfall on a coast, and that point is more than ${maxKm} km from India’s. Choose a point on the coast.` };
  }
  const la = grid.lat[hit.i]!;
  const lo = grid.lon[hit.i]!;
  if (hit.km <= onIt) return { ok: true, lat, lon, movedKm: 0, offLandKm: 0, landLat: la, landLon: lo };
  return { ok: true, lat: la, lon: lo, movedKm: hit.km, offLandKm: 0, landLat: la, landLon: lo };
}
