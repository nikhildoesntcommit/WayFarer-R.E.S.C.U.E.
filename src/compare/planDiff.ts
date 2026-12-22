/**
 * RES-07: "what changed" between two versions of a plan, in sentences a person can check on the drawing, and "what it
 * did", from the paired comparison of their results. Pure functions, so the wording is tested.
 */
import { KNOWLEDGE_LABELS, RESPONSE_PRESETS } from '../constants';
import { exitKnowledgeOf } from '../engine/knowledge';
import type { Plan, SimulationResult } from '../types';
import { exitNames } from '../analysis/analyse';
import type { PairedComparison } from '../uq/paired';
import { peopleSources } from '../utils/sources';

const m2 = (v: number) => `${v.toFixed(2)} m`;
const close = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;
const fmtT = (s: number): string => (Math.abs(s) < 120 ? `${Math.round(Math.abs(s))} s` : `${(Math.abs(s) / 60).toFixed(1)} min`);

function doorName(id: string, exits: Record<string, string>): string {
  return exits[id] ?? 'an inner door';
}

export function planChanges(a: Plan, b: Plan): string[] {
  const out: string[] = [];
  const ea = exitNames(a);
  const eb = exitNames(b);
  const da = new Map(a.doors.map((d) => [d.id, d]));
  const db = new Map(b.doors.map((d) => [d.id, d]));
  for (const [id, d] of db) {
    const o = da.get(id);
    if (!o) { out.push(`${d.isExit ? 'An exit' : 'A door'} ${m2(d.widthM)} wide was added${d.isExit ? ` (${doorName(id, eb)})` : ''}.`); continue; }
    if (!close(o.widthM, d.widthM)) out.push(`${doorName(id, eb)[0]!.toUpperCase()}${doorName(id, eb).slice(1)} was ${d.widthM > o.widthM ? 'widened' : 'narrowed'} from ${m2(o.widthM)} to ${m2(d.widthM)}.`);
    else if (!close(o.startWorld.x, d.startWorld.x, 0.05) || !close(o.startWorld.y, d.startWorld.y, 0.05)) out.push(`${doorName(id, eb)[0]!.toUpperCase()}${doorName(id, eb).slice(1)} was moved.`);
  }
  for (const [id, d] of da) if (!db.has(id)) out.push(`${d.isExit ? `${doorName(id, ea)} was removed` : 'An inner door was removed'} (it was ${m2(d.widthM)} wide).`);

  const wa = (a.wallSegments ?? []).length;
  const wb = (b.wallSegments ?? []).length;
  const wallsMoved = JSON.stringify(a.wallSegments ?? []) !== JSON.stringify(b.wallSegments ?? []);
  if (wb !== wa) out.push(`Walls: ${wa} before, ${wb} after.`);
  else if (wallsMoved) out.push('Some walls were moved.');
  if (a.obstaclesWorld.length !== b.obstaclesWorld.length) out.push(`Furniture and other obstacles: ${a.obstaclesWorld.length} before, ${b.obstaclesWorld.length} after.`);
  else if (JSON.stringify(a.obstaclesWorld) !== JSON.stringify(b.obstaclesWorld)) out.push('Some furniture was moved.');

  const pa = new Map(peopleSources(a).map((c) => [c.id, c]));
  const pb = new Map(peopleSources(b).map((c) => [c.id, c]));
  for (const [id, c] of pb) {
    const o = pa.get(id);
    if (!o) out.push(`${c.label} (${c.people} people) was added.`);
    else if (o.people !== c.people) out.push(`${c.label}: ${o.people} people before, ${c.people} after.`);
    else if (JSON.stringify(o.groupMix) !== JSON.stringify(c.groupMix)) out.push(`${c.label}: the mix of people changed.`);
  }
  for (const [id, c] of pa) if (!pb.has(id)) out.push(`${c.label} (${c.people} people) was removed.`);

  const asA = a.clusterExitAssignment ?? {};
  const asB = b.clusterExitAssignment ?? {};
  for (const id of new Set([...Object.keys(asA), ...Object.keys(asB)])) {
    if (asA[id] === asB[id]) continue;
    const label = pb.get(id)?.label ?? pa.get(id)?.label ?? 'An area';
    out.push(asB[id] ? `${label} is sent to ${eb[asB[id]!] ?? 'a chosen exit'}${asA[id] ? ` instead of ${ea[asA[id]!] ?? 'another exit'}` : ''}.` : `${label} chooses its own exit again.`);
  }

  const ra = a.response ?? 'typical';
  const rb = b.response ?? 'typical';
  if (ra !== rb) out.push(`Reaction to the alarm: ${RESPONSE_PRESETS[ra].label} before, ${RESPONSE_PRESETS[rb].label} after.`);
  const ka = KNOWLEDGE_LABELS[exitKnowledgeOf(a)].label;
  const kb = KNOWLEDGE_LABELS[exitKnowledgeOf(b)].label;
  if (ka !== kb) out.push(`Knowing the exits: "${ka}" before, "${kb}" after.`);
  if (a.alarmTimeSeconds !== b.alarmTimeSeconds) out.push(`The alarm sounds at ${b.alarmTimeSeconds} s instead of ${a.alarmTimeSeconds} s.`);
  const ha = a.hazards.map((h) => h.kind).sort().join(',');
  const hb = b.hazards.map((h) => h.kind).sort().join(',');
  if (ha !== hb || JSON.stringify(a.hazards) !== JSON.stringify(b.hazards)) {
    const blocked = (p: Plan) => p.hazards.filter((h) => h.kind === 'blocked_exit').length;
    const fires = (p: Plan) => p.hazards.filter((h) => h.kind === 'fire_origin').length;
    if (blocked(a) !== blocked(b)) out.push(`Blocked exits: ${blocked(a)} before, ${blocked(b)} after.`);
    if (fires(a) !== fires(b)) out.push(`Fires: ${fires(a)} before, ${fires(b)} after.`);
    if (blocked(a) === blocked(b) && fires(a) === fires(b)) out.push('The hazards were changed.');
  }
  if ((a.zones ?? []).length !== (b.zones ?? []).length || JSON.stringify(a.zones ?? []) !== JSON.stringify(b.zones ?? [])) out.push('Stairs, ramps or other slow floor were changed.');
  if (a.masterSeed !== b.masterSeed) out.push('The two use different seeds, so their trials are not paired: differences include chance.');
  return out;
}

/** What the change did, from the paired comparison of last-out times and the two results. */
export function effectSentences(a: SimulationResult, b: SimulationResult, paired: PairedComparison | null): string[] {
  const out: string[] = [];
  if (paired) {
    const d = paired.meanDifference;
    const sure = paired.ciLower > 0 || paired.ciUpper < 0;
    if (Math.abs(d) < 0.5 && !sure) out.push(`No measurable difference in when the last person gets out (paired over ${paired.pairs} trials).`);
    else {
      out.push(`B gets the last person out ${fmtT(d)} ${d < 0 ? 'sooner' : 'later'} on average (95 % interval ${fmtT(paired.ciLower)}${paired.ciLower < 0 ? ' sooner' : ' later'} to ${fmtT(paired.ciUpper)}${paired.ciUpper < 0 ? ' sooner' : ' later'}).`);
      out.push(`B is quicker in ${paired.bQuicker} of ${paired.pairs} paired trials and slower in ${paired.bSlower}.`);
      if (!sure) out.push('The interval includes no change, so this could be chance.');
    }
  } else out.push('The two results could not be paired trial by trial; compare their ranges instead.');
  const notOut = (r: SimulationResult) => (r.casualties + r.remaining) / Math.max(1, r.runs);
  if (Math.abs(notOut(a) - notOut(b)) >= 0.05) out.push(`People not out per trial: ${notOut(a).toFixed(1)} in A, ${notOut(b).toFixed(1)} in B.`);
  return out;
}
