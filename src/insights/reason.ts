/**
 * From experiments to advice. Every insight here is drawn from comparing experiments on this one building: which door is
 * worth widening, which one must never be locked, whether two changes only work together, who should go where. The figures
 * come from the simulation and the reason from what the crowd did in it, so the advice differs from building to building
 * because the buildings differ.
 *
 * `points` is the insight taken apart (what was found, why, what to do). The on-device language model is given exactly
 * that to write from (write.ts); `text` is the same in the app's own words, for a device without the model.
 */
import type { BuildingAnalysis } from '../analysis/analyse';
import { exitNames } from '../analysis/analyse';
import { ANALYSIS } from '../constants';
import type { Finding, Plan, SimulationResult } from '../types';
import { totalPeople } from '../utils/sources';
import type { Outcome } from './experiments';
import type { Places } from './places';

export interface Insight {
  id: string;
  /** danger: somebody does not get out; guard: something to keep as it is; change: something to do; know: something to bear in mind */
  tone: 'danger' | 'change' | 'guard' | 'know';
  title: string;
  points: { found: string; why: string; todo: string };
  /** larger is more important */
  weight: number;
}

/** What the report screen, the PDF and the JSON copy show. */
export interface Report {
  headline: string;
  insights: Insight[];
}

export const textOf = (i: Insight): string => [i.points.found, i.points.why].filter(Boolean).join(' ');

const secs = (s: number): string => {
  const v = Math.round(Math.abs(s));
  if (v < 120) return `${v} second${v === 1 ? '' : 's'}`;
  const m = Math.floor(v / 60), r = v % 60;
  return r ? `${m} min ${r} s` : `${m} minutes`;
};
const ppl = (n: number): string => { const v = Math.round(n); return `${v} ${v === 1 ? 'person' : 'people'}`; };
const list = (v: string[]): string => (v.length < 2 ? v.join('') : `${v.slice(0, -1).join(', ')} and ${v[v.length - 1]}`);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const m2 = (v: number): string => `${(Math.round(v * 100) / 100).toString()} m`;

export function reasonAbout(plan: Plan, result: SimulationResult, outcomes: Outcome[], places: Places, analysis: BuildingAnalysis | null, findings: Finding[]): Report {
  const out: Insight[] = [];
  const total = result.totalPeople ?? totalPeople(plan);
  const usual = result.p50;
  const by = (kind: Outcome['kind']) => outcomes.filter((o) => o.kind === kind);
  const one = (kind: Outcome['kind']) => by(kind)[0];
  /** seconds a change saves, 0 if it could be chance */
  const saves = (o?: Outcome): number => (o?.sure ? -o.deltaS : 0);
  const worth = Math.max(4, 0.05 * usual); // a change smaller than this is not worth anybody's money
  const exits = plan.doors.filter((d) => d.isExit);
  const exit = exitNames(plan);
  const width = (id?: string) => plan.doors.find((d) => d.id === id)?.widthM ?? 0;
  const wider = (id?: string) => width(id) * ANALYSIS.widenFactor;
  const load = (o: Outcome | null, id: string) => (o ? o.loads[id] : result.exitLoads[id]) ?? 0;
  const split = result.timeSplit;

  // ---- somebody does not get out: the findings already say it best, and it comes first ----
  const urgent = new Set(['casualties', 'left_inside', 'wheelchair_blocked', 'conservation_failure', 'not_finished', 'over_target']);
  for (const f of findings) {
    if (!urgent.has(f.id) && !f.id.startsWith('cut_off_') && !f.id.startsWith('assembly_full_')) continue;
    const early = f.id === 'casualties' ? one('early-alarm') : undefined;
    const helped = early && early.notOutBefore - early.notOut >= 0.5;
    out.push({
      id: f.id, tone: 'danger', weight: f.severity === 'critical' ? 10_000 : 5_000,
      title: f.id === 'casualties' ? 'Some people are overcome before they get out' : f.id.startsWith('cut_off_') ? 'Some people have no way out' : f.id === 'wheelchair_blocked' ? 'Wheelchair users cannot get out'
        : f.id === 'left_inside' ? 'Some people lose their way out' : f.id === 'over_target' ? 'It takes longer than your target' : f.id.startsWith('assembly_full_') ? 'An assembly area is too small' : 'This result is not complete',
      points: { found: f.message, why: helped ? `With the alarm raised at once, ${early.notOut.toFixed(1)} are lost instead of ${early.notOutBefore.toFixed(1)}.` : '', todo: f.recommendation },
    });
  }

  // ---- which doors are worth widening ----
  const all = one('widen-exits'), inner = one('widen-inner'), both = one('widen-both'), busiest = one('widen-exit');
  const sAll = saves(all), sInner = saves(inner), sBoth = saves(both), sBusiest = saves(busiest);
  const slowDoor = inner?.doorId;
  const innerName = slowDoor ? places.door[slowDoor]! : 'the room doors';
  const exitsName = exits.length > 1 ? 'the exits' : exit[exits[0]?.id ?? ''] ?? 'the exit';
  const widths = exits.length === 1 || exits.every((d) => Math.abs(d.widthM - exits[0]!.widthM) < 0.01) ? ` from ${m2(width(exits[0]?.id))} to ${m2(wider(exits[0]?.id))}` : ' by half';
  if (both && inner && sBoth >= worth && sBoth > 1.4 * (sAll + sInner)) {
    out.push({
      id: 'both-doors', tone: 'change', weight: sBoth * 1.3,
      title: `Widen ${innerName} and ${exitsName} together, or leave both`,
      points: {
        found: `Widening only ${exitsName} saves ${secs(sAll)}, and widening only ${innerName} saves ${secs(sInner)}, but doing both saves ${secs(sBoth)}.`,
        why: `There are two queues, one after the other. Fix only one and people reach the other sooner and wait there instead.`,
        todo: `Plan the two changes as one job.`,
      },
    });
  } else if (both && inner && sBoth >= worth && sInner < 0.35 * sAll) {
    out.push({
      id: 'exits-not-rooms', tone: 'change', weight: sAll * 1.2,
      title: `${cap(exitsName)}, not ${innerName}, hold people up`,
      points: { found: `Widening ${exitsName}${widths} saves ${secs(sAll)}. Widening ${innerName} ${sInner > 0 ? `saves only ${secs(sInner)}` : 'saves nothing'}.`, why: `People get out of their rooms faster than ${exitsName} can let them out of the building.`, todo: `Spend on ${exitsName} first.` },
    });
  } else if (both && inner && sBoth >= worth && sAll < 0.35 * sInner) {
    out.push({
      id: 'rooms-not-exits', tone: 'change', weight: sInner * 1.2,
      title: `${cap(innerName)}, not ${exitsName}, hold people up`,
      points: { found: `Widening ${innerName} saves ${secs(sInner)}. Widening ${exitsName} ${sAll > 0 ? `saves only ${secs(sAll)}` : 'saves nothing'}.`, why: `The queue forms inside, before people ever reach the way out.`, todo: `Widen ${innerName}, or give those rooms a second door.` },
    });
  } else if (sAll >= worth && exits.length > 1 && sBusiest >= 0.75 * sAll && busiest?.doorId) {
    const e = busiest.doorId;
    out.push({
      id: 'one-exit', tone: 'change', weight: sBusiest * 1.2,
      title: `Widen ${exit[e]} and leave the others`,
      points: { found: `Widening ${places.full(e)} from ${m2(width(e))} to ${m2(wider(e))} saves ${secs(sBusiest)}. Widening every exit saves ${secs(sAll)}, hardly more.`, why: `${Math.round(load(null, e))} of the ${total} people leave by ${exit[e]}.`, todo: `If you can widen one door, make it ${exit[e]}.` },
    });
  } else if (sAll >= worth) {
    const small = exits.length > 1 && sBusiest < 0.35 * sAll;
    out.push({
      id: 'wider-exits', tone: 'change', weight: sAll,
      title: exits.length > 1 ? (small ? `Widening ${exit[busiest!.doorId!]} alone is not enough` : 'Wider exits would help') : `A wider ${exitsName} would help`,
      points: {
        found: small ? `Widening only ${places.full(busiest!.doorId!)} ${sBusiest > 0 ? `saves ${secs(sBusiest)}` : 'makes no clear difference'}. Widening every exit by half saves ${secs(sAll)}.` : `Widening ${exits.length > 1 ? 'every exit' : exitsName}${widths} saves ${secs(sAll)}${sBusiest > 0 && exits.length > 1 ? `, and widening only ${places.full(busiest!.doorId!)} saves ${secs(sBusiest)}` : ''}.`,
        why: small ? `The last people out are the ones at the other exits, and they are no better off.` : `The doors let people through more slowly than they arrive, so a queue builds up behind them.`,
        todo: small ? `Widen them all, or leave them as they are.` : `Widen ${exits.length > 1 ? 'the exits' : exitsName} if building work is planned.`,
      },
    });
  } else if (all && !by('widen-exits').some((o) => o.notOut > 0.5)) {
    const react = split ? split.react : 0;
    const most = split ? (react >= split.free && react >= split.delayed ? 'react' : split.free >= split.delayed ? 'walk' : 'queue') : 'queue';
    out.push({
      id: 'doors-fine', tone: 'know', weight: worth * 0.9,
      title: 'Wider doors would not help here',
      points: {
        found: `Making ${exits.length > 1 ? 'every exit' : exitsName} half as wide again ${sAll > 0 ? `saves only ${secs(sAll)}` : 'makes no clear difference'}.`,
        why: most === 'react' && split ? `An average person spends ${secs(split.react)} noticing the alarm and getting ready, and only ${secs(split.delayed)} held up by others.` : most === 'walk' && split ? `An average person spends ${secs(split.free)} walking and only ${secs(split.delayed)} held up by others.` : `The last people out are late for other reasons than the doors.`,
        todo: `Do not spend money on the doors.`,
      },
    });
  }

  // ---- a new way out ----
  const extra = one('new-exit');
  if (extra?.door && (saves(extra) >= worth || extra.notOutBefore - extra.notOut >= 0.5)) {
    const s = saves(extra);
    const bestWidening = Math.max(sAll, sBoth, sInner);
    const users = load(extra, extra.door.id);
    const where = places.where(extra.door);
    if (extra.notOutBefore - extra.notOut >= 0.5) {
      out.push({ id: 'new-exit', tone: 'change', weight: 9_000, title: `A new exit ${where} would get more people out`, points: { found: `With one more 1.2 m exit ${where}, ${ppl(extra.notOut)} are left inside instead of ${ppl(extra.notOutBefore)}.`, why: `${Math.round(users)} people would use it.`, todo: `Ask a builder about an exit ${where}.` } });
    } else {
      const better = s > bestWidening * 1.15;
      out.push({
        id: 'new-exit', tone: 'change', weight: better ? s * 1.15 : s * 0.7,
        title: better ? `A new exit ${where} would do more than wider doors` : `A new exit ${where} would also help`,
        points: {
          found: `One more 1.2 m exit ${where} saves ${secs(s)}${bestWidening >= 1 ? `, against ${secs(bestWidening)} for the best widening` : ''}.`,
          why: `${Math.round(users)} of the ${total} people would use it, which shortens the queues at the other ${exits.length === 1 ? 'one' : 'exits'}.`,
          todo: better ? `If you can make only one change to the building, make it this one.` : `Consider it if the doors cannot be widened.`,
        },
      });
    }
  }

  // ---- losing a way out ----
  const closes = [...by('close')].sort((a, b) => (b.notOut - a.notOut) || (b.deltaS - a.deltaS));
  if (closes.length) {
    const w = closes[0]!, l = closes[closes.length - 1]!;
    const e = w.doorId!;
    const left = w.notOut - w.notOutBefore;
    if (left >= 0.5) {
      out.push({ id: 'lose-exit', tone: 'danger', weight: 4_000, title: `${exit[e]} must never be locked`, points: { found: `With ${places.full(e)} locked, ${ppl(left)} cannot get out at all.`, why: `The other ways out do not reach them.`, todo: `Check that ${exit[e]} opens from the inside before the building is used.` } });
    } else if (w.sure && w.deltaS >= worth) {
      const others = exits.filter((d) => d.id !== e);
      const even = closes.length > 1 && l.sure && l.deltaS >= 0.75 * w.deltaS;
      const spare = closes.length > 1 && l.deltaS < Math.max(5, 0.25 * w.deltaS);
      const carry = others.length === 1 ? `${exit[others[0]!.id]} then has to take all ${total} people instead of ${Math.round(load(null, others[0]!.id))}` : `The people who used it, ${Math.round(load(null, e))} of ${total}, have to squeeze in at ${list(others.map((d) => exit[d.id]!))}`;
      out.push({
        id: 'lose-exit', tone: 'guard', weight: w.deltaS,
        title: even ? (exits.length === 2 ? 'Neither exit can cover for the other' : 'No exit can be spared') : `${exit[e]} is the door that matters most`,
        points: {
          found: `With ${places.full(e)} locked, the building takes ${secs(w.deltaS)} longer to empty. With ${places.full(l.doorId!)} locked, it takes ${l.sure && l.deltaS >= 1 ? `${spare ? 'only ' : ''}${secs(l.deltaS)} longer` : 'no longer than usual'}.`,
          why: `${carry}.`,
          todo: even ? `Keep every exit unlocked whenever people are inside.` : `Put one person in charge of keeping ${exit[e]} open and clear.`,
        },
      });
    }
  } else if (exits.length === 1 && total > 0) {
    out.push({
      id: 'single', tone: 'guard', weight: total > ANALYSIS.singleExitPeople ? 60 : 8,
      title: 'Everything depends on one door',
      points: { found: `${cap(places.full(exits[0]!.id))} is the only way out for all ${total} people.`, why: `If a fire starts beside it or it jams, nobody can leave.`, todo: total > ANALYSIS.singleExitPeople ? `Plan a second exit, as far from this one as you can.` : `Keep it clear at all times, and look for a window or second door people could use.` },
    });
  }

  // ---- practice ----
  const drill = one('practised'), none = one('unpractised');
  const building = Math.max(sAll, sBoth, sInner, saves(extra));
  if (drill && saves(drill) >= worth) {
    const s = saves(drill);
    const beats = s >= 0.8 * building;
    out.push({
      id: 'drill', tone: 'change', weight: s * 1.1,
      title: beats ? 'A drill is worth more than building work' : 'Practise leaving',
      points: {
        found: `If everyone has practised, the building empties ${secs(s)} sooner${building >= 1 ? `. The best change to the doors saves ${secs(building)}` : ''}.`,
        why: split ? `An average person now takes ${secs(split.react)} to notice the alarm and set off, and practice shortens that.` : `People set off sooner.`,
        todo: beats ? `Hold a drill before spending on the building.` : `Hold a drill; it is the cheapest change here.`,
      },
    });
  } else if (drill && building >= worth) {
    out.push({
      id: 'drill-little', tone: 'know', weight: worth * 0.8, title: 'A drill alone will not fix this',
      points: { found: `Even if everyone has practised, the building empties only ${secs(Math.max(0, saves(drill)))} sooner.`, why: `People set off sooner but then wait in the same queues.`, todo: `Deal with the doors as well.` },
    });
  }
  if (none && none.sure && none.deltaS >= worth) {
    out.push({
      id: 'keep-drill', tone: 'guard', weight: none.deltaS * 0.9, title: 'The drills are doing their job',
      points: { found: `Without practice the same building takes ${secs(none.deltaS)} longer to empty.`, why: `People wait to see what others do before they set off.`, todo: building >= 1 && none.deltaS > building ? `Keep holding them: they save more than any change to the doors.` : `Keep holding them, above all when new people join.` },
    });
  }

  // ---- sending people to a particular exit ----
  const sends = by('send').filter((o) => o.sure && Math.abs(o.deltaS) >= worth);
  const areaName = (id?: string) => analysis?.equityByArea.find((_, k) => [...plan.clusters, ...(plan.hotspots ?? [])][k]?.id === id)?.who ?? [...plan.clusters, ...(plan.hotspots ?? [])].find((c) => c.id === id)?.label ?? 'this group';
  const everyone = (id?: string): string => { const l = areaName(id); return /\d/.test(l) ? l : `everyone from “${l}”`; };
  // "Exit C (beside the east block)" for the people of the east block would name them twice
  const toExit = (o: Outcome): string => (places.full(o.doorId!).includes(areaName(o.areaId)) ? exit[o.doorId!]! : places.full(o.doorId!));
  const good = sends.filter((o) => o.deltaS < 0).sort((a, b) => a.deltaS - b.deltaS)[0];
  const bad = sends.filter((o) => o.deltaS > 0).sort((a, b) => b.deltaS - a.deltaS);
  if (good) {
    const a = everyone(good.areaId);
    out.push({ id: 'send', tone: 'change', weight: -good.deltaS * 1.2, title: `Send ${a} to ${exit[good.doorId!]}`, points: { found: `Telling ${a} to use ${toExit(good)} empties the building ${secs(good.deltaS)} sooner.`, why: `It shares the crowd out better: ${Math.round(load(good, good.doorId!))} people then leave by ${exit[good.doorId!]} instead of ${Math.round(load(null, good.doorId!))}.`, todo: `Say so in the drill and put up a sign.` } });
  } else if (bad.length && exits.length > 1) {
    const o = bad[0]!;
    const a = everyone(o.areaId);
    out.push({
      id: 'dont-send', tone: 'guard', weight: Math.min(15, o.deltaS * 0.4), title: bad.length > 1 ? 'Let people choose their own exit' : `Do not send ${a} to ${exit[o.doorId!]}`,
      points: { found: `Telling ${a} to use ${toExit(o)} makes the building take ${secs(o.deltaS)} longer to empty.`, why: `It overloads ${exit[o.doorId!]}: ${Math.round(load(o, o.doorId!))} people then leave by it instead of ${Math.round(load(null, o.doorId!))}.`, todo: bad.length > 1 ? `Do not give each group a fixed exit in the drill.` : `Do not send ${a} there in the drill.` },
    });
  }

  // ---- furniture ----
  const clear = one('clear');
  if (clear && saves(clear) >= Math.min(worth, 3)) {
    out.push({ id: 'clear', tone: 'change', weight: saves(clear) * 1.1, title: `Move ${clear.obstacle} away from ${exit[clear.doorId!]}`, points: { found: `Without ${clear.obstacle} beside ${places.full(clear.doorId!)}, the building empties ${secs(saves(clear))} sooner.`, why: `It stands where the queue for that door forms.`, todo: `It costs nothing, so do it first.` } });
  }

  // ---- a fuller building ----
  const more = one('crowd');
  if (more?.addedPeople && total >= 10) {
    const d = more.sure ? more.deltaS : 0;
    const per10 = (d / more.addedPeople) * 10;
    const pressed = more.crush - more.crushBefore;
    if (d >= worth) {
      out.push({
        id: 'fuller', tone: 'know', weight: d * 0.5, title: pressed >= 10 && more.crush > 1.5 * more.crushBefore ? 'A fuller building gets dangerous quickly' : 'Every extra person adds to the wait',
        points: { found: `With ${more.addedPeople} more people it takes ${secs(d)} longer, about ${per10 < 1.5 ? `${per10.toFixed(1)} seconds` : secs(per10)} for every 10 people.${pressed >= 10 ? ` ${ppl(more.crush)} are then packed dangerously tight, up from ${Math.round(more.crushBefore)}.` : ''}`, why: `The doors are already busy, so anyone extra joins the back of a queue.`, todo: pressed >= 10 ? `Keep the number inside to ${total} or fewer.` : `Run this again before you let more people in.` },
      });
    } else {
      out.push({ id: 'room-to-spare', tone: 'know', weight: worth * 0.7, title: 'There is room for more people', points: { found: `With ${more.addedPeople} more people the building takes ${d >= 1 ? `only ${secs(d)} longer` : 'no longer'} to empty.`, why: `The doors are not the limit, so extra people do not have to wait.`, todo: `You can fill it a little more without making it slower to leave.` } });
    }
  }

  // ---- who is last ----
  const late = analysis?.equityByKind.filter((r) => r.gapS >= Math.max(5, 0.08 * usual)).sort((a, b) => b.gapS - a.gapS)[0];
  if (late && (analysis?.equityByKind.length ?? 0) > 1) {
    out.push({
      id: 'last-kind', tone: 'know', weight: late.gapS * 0.8, title: `${late.who} are the last out`,
      points: { found: `The last of the ${Math.round(late.people)} ${late.who.toLowerCase()} is out ${secs(late.gapS)} after everyone else.`, why: late.reason === 'held up longer' ? 'They are held up longer in the crowd.' : late.reason === 'walks more slowly' ? 'They walk more slowly.' : 'They set off later.', todo: late.reason === 'held up longer' ? 'Let them leave first, or keep a route free for them.' : 'Seat them nearest an exit and decide who helps them.' },
    });
  }

  out.sort((a, b) => b.weight - a.weight);
  // the first few say nearly everything; a long list buries them
  const insights = out.slice(0, Math.max(5, out.filter((i) => i.tone === 'danger').length + 2));

  // ---- the opening sentence ----
  const notOut = (result.casualties + result.remaining) / Math.max(1, result.runs);
  const bestOne = outcomes.filter((o) => ['widen-exit', 'widen-exits', 'widen-inner', 'widen-both', 'new-exit', 'practised', 'send', 'clear'].includes(o.kind) && saves(o) >= worth).sort((a, b) => a.deltaS - b.deltaS)[0];
  const named = (o: Outcome): string => ({
    'widen-exit': `widening ${exit[o.doorId ?? ''] ?? 'the busiest exit'}`, 'widen-exits': exits.length > 1 ? 'widening every exit' : `widening ${exitsName}`, 'widen-inner': `widening ${innerName}`,
    'widen-both': `widening ${innerName} and ${exitsName} together`, 'new-exit': o.door ? `a new exit ${places.where(o.door)}` : 'a new exit', practised: 'practising the drill',
    send: `sending ${everyone(o.areaId)} to ${exit[o.doorId ?? ''] ?? 'another exit'}`, clear: `moving ${o.obstacle}`,
  } as Partial<Record<Outcome['kind'], string>>)[o.kind] ?? o.label;
  const start = notOut >= 0.5 ? `On average ${ppl(notOut)} of ${total} ${Math.round(notOut) === 1 ? 'does' : 'do'} not get out.` : `${total === 1 ? 'The one person inside is' : `All ${total} people are`} usually out in ${secs(usual)}.`;
  const headline = bestOne ? `${start} Of the ${outcomes.length} changes tried, ${named(bestOne)} helps most and saves ${secs(bestOne.deltaS)}.` : `${start} None of the ${outcomes.length} changes tried makes it much quicker.`;
  return { headline, insights };
}
