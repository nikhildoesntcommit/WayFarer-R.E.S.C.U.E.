/**
 * What the on-device model is given to write from. Each note is one thing this result shows: the facts, what follows from
 * them, and what can be done. What follows is worked out here, because a model small enough to run in a browser draws
 * false conclusions from bare figures (docs/design-decisions.md, W5). The notes themselves are never shown: without the
 * model the page has its measurements and nothing else.
 */
import { ACCESS, ANALYSIS } from '../constants';
import type { MapScenario, Plan, SimulationResult } from '../types';
import { sensitivity } from '../uq/sensitivity';
import { trialTable } from '../uq/table';
import { groupName } from './places';
import { PACKED_AT, type Measures } from '../results/measures';

export interface Note {
  id: string;
  /** stands above what the model writes */
  heading: string;
  facts: string[];
  /** what follows from the facts */
  so: string;
  advice: string;
  /** larger is more important */
  weight: number;
  /** which figure goes with what, so that a write-up that swaps two of them is caught (write.ts) */
  ties: [figure: string, withWhat: RegExp][];
}

export const noteText = (n: Note): string => [...n.facts, n.so, n.advice].filter(Boolean).join(' ');

export const secs = (s: number): string => {
  const v = Math.round(Math.abs(s));
  if (v < 120) return `${v} second${v === 1 ? '' : 's'}`;
  const m = Math.floor(v / 60), r = v % 60;
  return r ? `${m} min ${r} s` : `${m} minutes`;
};
const ppl = (n: number): string => { const v = Math.round(n); return `${v.toLocaleString('en-IN')} ${v === 1 ? 'person' : 'people'}`; };
const list = (v: string[]): string => (v.length < 2 ? v.join('') : `${v.slice(0, -1).join(', ')} and ${v[v.length - 1]}`);
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const metres = (v: number): string => `${(Math.round(v * 100) / 100).toString()} m`;

const MOST = 5;

export function notesFor(plan: Plan, result: SimulationResult, m: Measures): Note[] {
  const out: Note[] = [];
  const total = m.people;
  if (!m.adds || total <= 0) return out;
  const full = (e: Measures['exits'][number]) => `${e.name} (${e.where})`;
  const everyone = (name: string) => `the people in ${groupName(name)}`;
  const num = (v: number) => String(Math.round(v));
  const named = (name: string) => new RegExp((name.match(/[\p{L}\p{N}]+/gu) ?? ['.']).join('\\W+'), 'i');
  const s = m.split;
  const waits = s ? s.wait >= s.walk && s.wait >= s.react : false;
  const worstQueue = m.queues[0];
  const hasFire = plan.hazards.some((h) => h.kind === 'fire_origin');

  // ---- somebody does not get out ----
  if (m.notOut >= 0.5) {
    const cut = m.cutOffAreas[0];
    const smoke = m.overcome >= m.noWayOut && m.overcome >= 0.5;
    out.push({
      id: 'left', heading: 'Who does not get out', weight: 1000,
      facts: [`${num(m.notOut)} of the ${total.toLocaleString('en-IN')} people do not get out.`, ...(cut ? [`${cap(everyone(cut.name))} cannot reach any exit.`] : [])],
      so: cut ? 'No door leads from there to a way out.' : smoke ? (hasFire ? 'The smoke and heat reach them before they reach a way out.' : 'The danger reaches them before they reach a way out.') : m.unfinished > m.noWayOut ? 'They are still on their way when the simulation ends.' : 'Their way out is closed while they are still inside.',
      ties: [],
      advice: cut ? 'Give that area a door that leads to an exit.' : smoke ? (plan.alarmTimeSeconds >= 10 ? 'Sound the alarm sooner.' : 'Make a way out that does not pass the danger.') : m.unfinished > m.noWayOut ? 'Give the simulation a longer time limit.' : 'Open a second way out for them.',
    });
  }

  // ---- fire against time ----
  const room = m.fire?.[0];
  if (room && Number.isFinite(room.lastS)) {
    const spare = room.smokeS - room.lastS;
    const name = /^(A|The|An) /.test(room.room) ? room.room.toLowerCase() : room.room;
    out.push({
      id: 'smoke', heading: 'The smoke', weight: spare < 0 ? 900 : spare < 30 ? 300 : 35,
      facts: [`In ${name} the smoke is down to head height after ${secs(room.smokeS)}.`, `The last person from there is out after ${secs(room.lastS)}.`],
      so: spare < 0 ? 'The last people are still there when the smoke comes down, and have to breathe it.' : spare < 30 ? 'They get out just ahead of the smoke, so any delay puts them in it.' : 'They are out well before the smoke comes down.',
      ties: [[num(room.smokeS), /smoke/i], [num(room.lastS), /person|people|out|leave/i]],
      advice: spare < 30 ? 'Get that room out first, and fit a smoke alarm in it.' : 'Keep the door of that room free.',
    });
  }

  // ---- what takes the time ----
  if (s) {
    const longest = waits ? 'wait' : s.walk >= s.react ? 'walk' : 'react';
    out.push({
      id: 'time', heading: 'Where the time goes', weight: 60,
      facts: [`An average person spends ${secs(s.react)} getting ready, ${secs(s.walk)} walking and ${secs(s.wait)} waiting behind others.`],
      so: longest === 'wait' ? 'Waiting takes the most time, so the doors decide how long this takes, not the distance.' : longest === 'walk' ? 'Walking takes the most time, so the distance to the exits decides how long this takes, not the doors.' : 'Getting ready takes the most time, so this depends on how quickly people react, not on the doors.',
      ties: [[num(s.react), /ready|react|prepar|set(?:ting)? off/i], [num(s.walk), /walk/i], [num(s.wait), /wait|queue|behind/i]],
      advice: longest === 'wait' ? `Shorten the queue${worstQueue ? ` at ${worstQueue.name}` : ''} first.` : longest === 'walk' ? 'Wider doors would not help much; a closer exit would.' : 'Practise the drill; wider doors would not help much.',
    });
  }

  // ---- the longest queue ----
  if (worstQueue && waits && s && s.wait >= 2) {
    const q = worstQueue;
    const inSeries = !m.exits.some((e) => e.id === q.doorId);
    // the next door worth speaking of: one further along the same way, not another exit that merely has its own queue
    const next = m.queues.slice(1).find((x) => x.doorId && m.exits.some((e) => e.id === x.doorId) === inSeries);
    const half = Math.round(q.share * 100);
    const atExit = m.exits.find((e) => e.id === q.doorId);
    const name = atExit ? full(atExit) : q.name;
    const two = !!next && !!q.widthM && next.share >= 0.5 * q.share;
    out.push({
      id: 'queue', heading: 'The longest queue', weight: 40 + s.wait * 1.5,
      facts: [`${half}% of all the waiting is at ${name}${q.widthM ? `, which is ${metres(q.widthM)} wide` : ''}.`, ...(q.queued && q.queued >= 2 ? [`${ppl(q.queued)} stand in that queue.`] : []), ...(two ? [`There is a second queue at ${next!.name}.`] : [])],
      so: 'People arrive there faster than it can let them through.',
      ties: [[String(half), named(q.name)], ...(q.queued ? [[num(q.queued), /people|stand|queue/i] as [string, RegExp]] : [])],
      advice: two ? `Widen both ${m.exits.find((e) => e.id === q.doorId)?.name ?? q.name} and ${next!.name}, because fixing only one just moves the queue to the other.` : q.widthM ? `Widen it to ${metres(q.widthM * ANALYSIS.widenFactor)}, or let the groups behind it leave one after another.` : 'Clear more space there, or let the groups behind it leave one after another.',
    });
  }

  // ---- how the exits share the crowd ----
  const used = m.exits.filter((e) => !e.blocked), shut = m.exits.filter((e) => e.blocked);
  if (shut.length > 0 && used.length > 0) {
    out.push({
      id: 'exits', heading: 'The blocked exit', weight: 150,
      facts: [`${list(shut.map(full))} ${shut.length > 1 ? 'are' : 'is'} blocked in this test.`, `${cap(list(used.slice(0, 3).map((e) => `${ppl(e.people)} leave by ${full(e)}`)))}.`],
      ties: used.slice(0, 3).map((e): [string, RegExp] => [num(e.people), named(e.name)]),
      so: used.length === 1 ? `Everyone then depends on ${used[0]!.name}.` : 'The other exits have to take its people.',
      advice: `Check ${list(shut.map((e) => e.name))} every morning, so that this stays a test.`,
    });
  } else if (used.length >= 2) {
    const a = used[0]!, z = used[used.length - 1]!;
    const each = used.slice(0, 3).map((e) => `${ppl(e.people)} leave by ${full(e)}`);
    const uneven = a.share > 1.6 * z.share;
    // nobody is sent anywhere while there is a danger on the plan: the empty exit may be empty because of it
    const idle = plan.hazards.length === 0 && z.people >= 1 && uneven && z.waitS < 0.5 * a.waitS && a.waitS >= 3;
    const mover = idle ? m.areas.find((g) => g.mainExit === a.name) : undefined;
    out.push({
      id: 'exits', heading: 'The exits', weight: idle ? 75 : uneven ? 45 : 30,
      facts: [`${cap(list(each))}.`, ...(idle ? [`People wait ${secs(a.waitS)} at ${a.name} and ${secs(z.waitS)} at ${z.name}.`] : [])],
      so: idle ? `${a.name} is crowded while ${z.name} has room to spare.` : uneven ? `${a.name} carries most of the crowd, so it is the one that must never be blocked.` : `They share the crowd evenly, so if one is blocked ${used.length === 2 ? 'the other has to take everyone' : 'the rest have to take its people'}.`,
      ties: [...used.slice(0, 3).map((e): [string, RegExp] => [num(e.people), named(e.name)]), ...(idle ? [[num(a.waitS), named(a.name)], [num(z.waitS), named(z.name)]] as [string, RegExp][] : [])],
      advice: idle && mover ? `Tell ${everyone(mover.name)} to leave by ${z.name}, and test it in a drill.` : idle ? `Put up a sign to ${z.name}.` : uneven ? `Check ${a.name} every morning.` : 'Keep every exit unlocked while people are inside.',
    });
  } else if (used.length === 1) {
    const a = used[0]!;
    out.push({
      id: 'exits', heading: 'The only exit', weight: total > ANALYSIS.singleExitPeople ? 90 : 42,
      facts: [`${full(a)} is the only way out for all ${total.toLocaleString('en-IN')} people.`],
      ties: [],
      so: 'If a fire starts beside it or it jams, nobody can leave.',
      advice: total > ANALYSIS.singleExitPeople ? 'Plan a second exit, as far from this one as you can.' : 'Keep it clear at all times.',
    });
  }

  // ---- packed crowds ----
  if (m.packed >= Math.max(ANALYSIS.crushPeopleAttention, 0.05 * total)) {
    out.push({
      id: 'crowd', heading: 'Crowding', weight: 50 + 100 * (m.packed / total),
      facts: [`${ppl(m.packed)} are packed tighter than ${PACKED_AT} to a square metre${worstQueue ? `, mostly near ${worstQueue.name}` : ''}.`],
      ties: [],
      so: 'At that point people cannot move freely, and a fall can hurt many.',
      advice: 'Let the groups leave one after another, so that fewer people arrive at once.',
    });
  }

  // ---- who is last ----
  const [last, before] = m.areas;
  const slowKind = m.kinds[0], otherKind = m.kinds[1];
  const chair = m.kinds.find((k) => /wheelchair/i.test(k.name));
  if (slowKind && otherKind && slowKind.lastS - otherKind.lastS >= Math.max(5, 0.1 * m.usualS)) {
    out.push({
      id: 'last', heading: 'The last out', weight: 48,
      facts: [`The last of the ${Math.round(slowKind.people)} ${slowKind.name.toLowerCase()} is out after ${secs(slowKind.lastS)}.`, `The last of the ${otherKind.name.toLowerCase()} is out after ${secs(otherKind.lastS)}.`],
      ties: [[num(slowKind.lastS), named(slowKind.name.slice(0, -1))], [num(otherKind.lastS), named(otherKind.name.slice(0, -1))]],
      so: slowKind.waitS > otherKind.waitS + 3 ? 'They are held up longer in the crowd.' : 'They walk more slowly.',
      advice: 'Seat them nearest an exit and decide who helps them.',
    });
  } else if (last && before && m.areas.length > 1) {
    const first = m.areas[m.areas.length - 1]!;
    if (last.lastS - first.lastS >= Math.max(5, 0.15 * m.usualS)) {
      // what really sets them apart, in an average person's time; only a clear difference counts as the reason (until
      // 20 December 2026 whatever was not waiting was called distance, even for a room with an exit in its own wall)
      const gaps = ([['wait', last.waitS - first.waitS], ['walk', last.walkS - first.walkS], ['react', last.reactS - first.reactS]] as const).filter(([, d]) => d > 3).sort((x, y) => y[1] - x[1]);
      const why = gaps[0]?.[0];
      out.push({
        id: 'last', heading: 'The last out', weight: 38,
        facts: [`${cap(everyone(last.name))} are the last out, after ${secs(last.lastS)}.`, `${cap(everyone(first.name))} are out after ${secs(first.lastS)}.`],
        ties: [[num(last.lastS), named(last.name)], [num(first.lastS), named(first.name)]],
        so: why === 'wait' ? `${cap(everyone(last.name))} spend longer waiting behind others.` : why === 'walk' ? `${cap(everyone(last.name))} have farther to go.` : why === 'react' ? `${cap(everyone(last.name))} take longer to set off.` : 'It is the slowest person there who makes the difference.',
        advice: why === 'wait' ? 'Let them set off first in the drill.' : why === 'walk' ? 'Make sure their route is clear.' : why === 'react' ? 'Make sure the alarm is heard there.' : 'Decide who helps the slowest people there.',
      });
    }
  }

  // ---- wheelchair users: never left out, also when somebody else is last ----
  const narrow = m.exits.filter((e) => e.tooNarrow && !e.blocked);
  if (chair && Number.isFinite(chair.lastS) && !(out.some((n) => n.id === 'last') && slowKind === chair && chair.lastS - (otherKind?.lastS ?? 0) >= Math.max(5, 0.1 * m.usualS))) {
    const many = Math.round(chair.people) !== 1;
    out.push({
      id: 'chair', heading: 'Wheelchair users', weight: narrow.length ? 110 : 55,
      facts: [many ? `The last of the ${Math.round(chair.people)} wheelchair users is out after ${secs(chair.lastS)}.` : `The wheelchair user is out after ${secs(chair.lastS)}.`, ...(narrow[0] ? [`${full(narrow[0])} is ${metres(narrow[0].widthM)} wide, and a wheelchair needs ${metres(ACCESS.wheelchairClearWidthM)}.`] : [])],
      ties: [[num(chair.lastS), /wheelchair/i]],
      so: narrow.length ? 'They cannot use every exit.' : 'In a tight crowd they cannot squeeze past others.',
      advice: narrow.length ? `Widen ${narrow[0]!.name}, and decide who helps them.` : 'Keep them close to an exit, and decide who helps them.',
    });
  }

  // ---- the worst case: always there ----
  const t = trialTable(result);
  let cause: { so: string; advice: string } = { so: 'The difference comes from where people happen to be standing and who reaches a door first.', advice: 'Plan for the worst case, not the usual time.' };
  try {
    const b = t ? sensitivity(t)?.bars[0] : undefined;
    if (b && b.share >= 0.2) {
      cause = b.input === 'preMovement' ? { so: 'The main reason is people being slow to react.', advice: 'Practise the drill, so that people set off at once.' }
        : b.input === 'speed' ? { so: 'The main reason is people walking slowly.', advice: 'Keep the routes clear, and ask staff to keep people moving.' }
          : b.input === 'doorFlow' ? { so: 'The main reason is doors letting people through slowly.', advice: 'Make sure every door opens fully, and keep bags away from them.' }
            : { so: 'The main reason is people leaving big gaps in the queue.', advice: 'Ask staff to keep the queue moving.' };
    }
  } catch { /* too few runs to say why */ }
  if (Number.isFinite(m.worstS) && m.notOut < 0.5 * total) {
    const over = m.targetS !== undefined && m.worstS > m.targetS;
    out.push({
      id: 'worst', heading: 'The worst case', weight: over ? 200 : 0,
      ties: [[num(m.usualS), /usual|normal|most/i], [num(m.worstS), /worst/i]],
      facts: [`Usually ${m.notOut >= 0.5 ? 'the last person' : 'everyone'} is out after ${secs(m.usualS)}. In the worst case it takes ${secs(m.worstS)}.`, ...(over ? [`Your target is ${secs(m.targetS!)}.`] : [])],
      so: `${over ? 'The worst case misses the target. ' : ''}${cause.so}`, advice: cause.advice,
    });
  }

  // the first few say nearly everything; the worst case closes the list
  const worst = out.find((n) => n.id === 'worst');
  const rest = out.filter((n) => n !== worst).sort((a, b) => b.weight - a.weight).slice(0, worst ? MOST - 1 : MOST);
  return worst ? [...rest, worst] : rest;
}

/** The same for a cyclone, a flood or an earthquake on the map. */
export function regionNotes(result: SimulationResult, scenario: MapScenario | null): Note[] {
  const ms = result.mapStats;
  const moving = result.totalPeople ?? 0;
  if (!ms || moving <= 0) return [];
  // the same figures the page gives: everybody who has to leave, and then what becomes of them
  const total = ms.mustLeave ?? moving + ms.unreachablePopulation;
  const out: Note[] = [];
  const hours = (s: number) => `${(s / 3600).toFixed(1)} hours`;
  const n = (v: number) => Math.round(v).toLocaleString('en-IN');
  const runs = Math.max(1, result.runs);
  const caught = result.casualties / runs, safe = result.evacuated / runs, unfinished = result.remaining / runs;
  const early = scenario?.disasterKind === 'earthquake' ? 'Decide the meeting places before it happens.' : 'Send the warning as early as you can.';
  const figure = (v: number) => String(Math.round(v));
  out.push(unfinished >= 1 ? {
    id: 'time', heading: 'How long it takes', weight: 1,
    facts: [`${n(total)} people have to leave, and ${n(safe)} of them reach safety within 72 hours.`, `${n(unfinished)} people are still on their way when the 72 hours end.`],
    ties: [[figure(total), /have to|leave|must/i], [figure(safe), /safe/i], [figure(unfinished), /still|way|end/i]],
    so: 'There are more people than the roads can carry in that time.', advice: early,
  } : {
    id: 'time', heading: 'How long it takes', weight: 1,
    facts: [`${n(total)} people have to leave, and ${n(safe)} of them reach safety.`, `Usually the last of those is clear after ${hours(result.p50)}, and after ${hours(result.p95)} in the worst case.`],
    ties: [[figure(total), /have to|leave|must/i], [figure(safe), /safe/i]],
    so: 'The last people to set off decide how long it takes.', advice: early,
  });
  if (ms.unreachablePopulation >= 1) out.push({
    id: 'noroad', heading: 'Who has no road out', weight: 1,
    facts: [`${n(ms.unreachablePopulation)} of the ${n(total)} people have no open road out.`],
    ties: [[figure(ms.unreachablePopulation), /road|way out|cut off/i]],
    so: 'No warning can get them out by road.', advice: 'Bring them shelter where they are, or send boats and helicopters.',
  });
  if (caught >= 1) out.push({ id: 'caught', heading: 'Who is caught', weight: 1, facts: [`${n(caught)} people are caught by the danger before they reach safety.`], ties: [], so: 'They set off too late or had too far to go.', advice: 'Warn the farthest places first.' });
  const road = ms.edgeFlowShare[0];
  if (road && road.share >= 0.1) out.push({ id: 'road', heading: 'The busiest road', weight: 1, facts: [`${Math.round(road.share * 100)}% of the people on the move use ${road.label}.`], ties: [], so: 'If that road is cut, all of them need another way.', advice: 'Keep it clear, and plan a second road.' });
  const full = ms.shelterLoads.filter((x) => x.capacity > 0 && x.load >= 0.99 * x.capacity).sort((a, b) => b.capacity - a.capacity);
  const none = ms.plannedOverflow ?? 0, far = ms.farFromShelter ?? 0;
  if (none >= 1) out.push({ id: 'shelter', heading: 'The shelters', weight: 1, facts: [`${n(none)} people reach safety and find every shelter full.`], ties: [], so: 'There are not enough shelter places.', advice: 'Open more shelters outside the danger.' });
  else if (full[0]) out.push({ id: 'shelter', heading: 'The shelters', weight: 1, facts: [`${full[0].name} fills up with ${n(full[0].load)} people.`, ...(far >= 1 ? [`${n(far)} people have to drive more than 4 hours to a free place.`] : [])], ties: [[figure(full[0].load), new RegExp(full[0].name.split(' ')[0]!, 'i')], ...(far >= 1 ? [[figure(far), /drive|hours|place/i]] as [string, RegExp][] : [])], so: 'Those who come later have to go on to the next town.', advice: `Open another shelter near ${full[0].name}.` });
  return out;
}
