import { DOOR } from '../constants';
import type { CapacityBasis, Door, DoorType } from '../types';

export class InvalidDoorError extends Error {
  readonly doorId: string;
  readonly widthM: number;
  constructor(widthM: number, doorId = 'unknown') {
    super(`Door ${doorId} is ${widthM.toFixed(2)} m wide; the minimum usable clear width is ${DOOR.minUsableWidthM} m.`);
    this.name = 'InvalidDoorError';
    this.doorId = doorId;
    this.widthM = widthM;
  }
}

/** Throughput (persons/s) of a door of clear width widthM, after the SFPE boundary layer on both sides. */
export function doorCapacity(widthM: number, specificFlow: number = DOOR.specificFlowDefault, doorId?: string): number {
  if (widthM < DOOR.minUsableWidthM) throw new InvalidDoorError(widthM, doorId);
  const wEff = widthM - 2 * DOOR.boundaryLayerPerSide;
  return wEff * specificFlow;
}

export interface QueueState {
  capacity: number; // persons/s
  accumulated: number; // fractional tokens carried
  nextAvailableAt: number; // time when next person can pass
}

/** FIFO single-server queue: arrivals (any order) are served one per 1/capacity seconds. */
export function processQueue(arrivals: number[], capacity: number): { completionTimes: number[]; lastCompletion: number } {
  const sorted = [...arrivals].sort((a, b) => a - b);
  let lastCompletion = 0;
  const completionTimes: number[] = [];
  for (const arrival of sorted) {
    const start = Math.max(arrival, lastCompletion);
    const end = start + 1 / capacity;
    completionTimes.push(end);
    lastCompletion = end;
  }
  return { completionTimes, lastCompletion };
}

/** ENG-12: "not limited by the door": the movement model alone decides the flow (a finite stand-in for no limit). */
export const UNLIMITED_PPS = 1e9;

export interface DoorTypeInfo {
  label: string;
  /** how the default capacity is worked out for this type */
  rule: 'sfpe' | 'fixed';
  /** fixed rule: persons per second through the whole door */
  fixedPps?: number;
  source: string;
  /** true when the value is an assumption that still needs a published source */
  needsSource: boolean;
}

const SFPE_SOURCE = `SFPE Handbook, hydraulic method: ${DOOR.specificFlowDefault} persons per second per metre of effective width (clear width less ${DOOR.boundaryLayerPerSide} m each side). Edition to be confirmed (plan, Appendix B).`;

export const DOOR_TYPES: Record<DoorType, DoorTypeInfo> = {
  opening: { label: 'Opening (no door)', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  hinged: { label: 'Hinged door', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  double: { label: 'Double door', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  sliding: { label: 'Sliding door', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  gate: { label: 'Gate', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  'roller-shutter': { label: 'Roller shutter (when open)', rule: 'sfpe', source: SFPE_SOURCE, needsSource: false },
  revolving: { label: 'Revolving door', rule: 'fixed', fixedPps: 0.5, source: 'ASSUMED: 0.5 persons per second for the whole door. No published value has been checked yet; enter a measured one if you have it.', needsSource: true },
  turnstile: { label: 'Turnstile', rule: 'fixed', fixedPps: 0.5, source: 'ASSUMED: 0.5 persons per second per turnstile (free exit, no ticket check). No published value has been checked yet; enter a measured one if you have it.', needsSource: true },
};

export const CAPACITY_BASES: Record<CapacityBasis, string> = {
  sfpe: 'Handbook value for the door type',
  emergent: 'Not limited: the crowd decides',
  measured: 'Measured value',
  code: 'Value from a building code',
};

/** A door's capacity (persons/s), where it comes from, and whether it is an assumption. */
export function doorCapacityOf(d: Pick<Door, 'id' | 'widthM' | 'doorType' | 'capacityBasis' | 'capacityPps' | 'capacitySource'>): { pps: number; basis: CapacityBasis; source: string; assumed: boolean } {
  const type = DOOR_TYPES[d.doorType ?? 'opening'];
  const sfpe = doorCapacity(d.widthM, DOOR.specificFlowDefault, d.id); // also refuses an unusable width
  const basis = d.capacityBasis ?? 'sfpe';
  if (basis === 'emergent') return { pps: UNLIMITED_PPS, basis, source: 'Not limited by a handbook value: the flow is whatever the movement model produces at this width.', assumed: false };
  if ((basis === 'measured' || basis === 'code') && d.capacityPps !== undefined && d.capacityPps > 0) {
    const src = d.capacitySource?.trim();
    return { pps: d.capacityPps, basis, source: src ? `${CAPACITY_BASES[basis]}: ${src}` : `${CAPACITY_BASES[basis]} (no source given)`, assumed: !src };
  }
  if (type.rule === 'fixed') return { pps: Math.min(type.fixedPps!, sfpe), basis: 'sfpe', source: type.source, assumed: type.needsSource };
  return { pps: sfpe, basis: 'sfpe', source: type.source, assumed: false };
}
