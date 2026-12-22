/**
 * What the on-device model is given to write from. Each finding is a card: what was measured, what came out when one
 * thing was changed and the same people were simulated again (results/experiments.ts), what follows from the two
 * together, and what can be done. The comparison is made here, because a model small enough to run in a browser draws
 * false conclusions from bare figures however they are put to it (docs/design-decisions.md, W5). The card has no
 * sentences: how to explain it is the model's part, and nothing on the card is ever shown.
 *
 * What goes against expectation comes first: a wider door that saves nothing, a drill that only brings people to the
 * queue sooner. What can be read off a chart anyway is no finding.
 */
import { ACCESS, ANALYSIS } from '../constants';
import { losesMore, type Experiment } from '../results/experiments';
import type { Measures } from '../results/measures';
import type { MapScenario, Plan, SimulationResult } from '../types';
import { sensitivity } from '../uq/sensitivity';
import { trialTable } from '../uq/table';
import type { Card } from './examples';

export interface Note {
  id: string;
  /** which worked examples go with it (examples.ts) */
  kind: string;
  /** what it is about; stands above what the model writes */
  heading: string;
  card: Card;
  /** larger comes first */
  weight: number;
}

export const cardText = (c: Card): string => `Topic: ${c.topic}\n${c.data.map(([k, v]) => `${k}: ${v}`).join('\n')}\nshows: ${c.shows}\nto do: ${c.todo}`;

/** Times as the model handles them best: one number and its unit. */
export const span = (s: number): string => (Math.round(s) <= 300 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} minutes`);
const num = (v: number): string => Math.round(v).toLocaleString('en-IN');
const ppl = (v: number): string => `${num(v)} ${Math.round(v) === 1 ? 'person' : 'people'}`;
const metres = (v: number): string => `${Math.round(v * 100) / 100} m`;

/** Enough to say something of each kind, and not so many that nobody reads them. */
const MOST = 4;

export function notesFor(plan: Plan, result: SimulationResult, m: Measures, tried: Experiment[] = []): Note[] {
  const out: Note[] = [];
  const total = m.people;
  if (!m.adds || total <= 0) return out;
  const add = (id: string, kind: string, heading: string, weight: number, data: [string, string][], shows: string, todo: string): void => {
    out.push({ id, kind, heading, weight, card: { topic: heading.toLowerCase(), data, shows, todo } });
  };
  const s = m.split;
  // a change that is quicker only because it loses more people has nothing to say for itself
  const get = (id: string): Experiment | undefined => tried.find((e) => e.id === id && Number.isFinite(e.beforeS) && Number.isFinite(e.afterS) && !losesMore(e));
  /** the part of the time a change saves */
  const saved = (e: Experiment): number => (Math.round(e.beforeS) - Math.round(e.afterS)) / Math.max(1, e.beforeS);
  const wider = get('wider'), both = get('both'), sooner = get('sooner'), fewer = get('fewer'), shut = tried.find((e) => e.id === 'shut'), know = get('know'), reroute = get('reroute');
  const doors = m.queues.filter((q) => q.doorId && q.widthM);
  const door = doors[0], other = doors[1];
  const next = m.queues.find((q) => q !== door && q.share >= 0.4 * (door?.share ?? 1));
  const isExit = (id?: string) => m.exits.some((e) => e.id === id);
  const doorName = door ? door.name : m.exits.find((e) => !e.blocked)?.name ?? 'the exit';
  const start = plan.response === 'drilled' ? 'everyone sets off at once' : plan.response === 'asleep' ? 'everyone awake already' : plan.response === 'slow' ? 'staff send people out at once' : 'a practised drill';
  const now = (e: Experiment): [string, string] => ['now', span(e.beforeS)];

  // ---- somebody does not get out ----
  if (m.notOut >= 0.5) {
    const cut = m.cutOffAreas[0];
    const smoke = m.overcome >= m.noWayOut && m.overcome >= 0.5;
    const late = sooner && sooner.lostAfter < 0.6 * sooner.lostBefore;
    add('left', 'left', 'Who does not get out', 1000, [['do not get out', `${num(m.notOut)} of ${num(total)}`], ...(cut ? [['cannot reach an exit from', cut.name] as [string, string]] : []), ...(late ? [[start, num(sooner.lostAfter)] as [string, string]] : [])],
      cut ? 'no door leads from there to a way out' : smoke ? (late ? 'the time before anyone moves costs lives' : 'the danger reaches them before they reach a way out') : m.unfinished > m.noWayOut ? 'they are still on their way when the simulation ends' : 'their way out is closed while they are inside',
      cut ? `a door for ${cut.name}` : smoke ? (late || plan.alarmTimeSeconds >= 10 ? 'sound the alarm sooner' : 'a way out that does not pass the danger') : m.unfinished > m.noWayOut ? 'a longer time limit for the simulation' : 'a second way out for them');
  }

  // ---- fire against time ----
  const room = m.fire?.[0];
  if (room && Number.isFinite(room.lastS)) {
    const spare = room.smokeS - room.lastS;
    add('smoke', 'smoke', 'The smoke', spare < 0 ? 900 : spare < 30 ? 300 : 35, [[`smoke at head height in ${room.room} after`, span(room.smokeS)], [`last person out of ${room.room} after`, span(room.lastS)]],
      spare < 0 ? 'the last people have to breathe the smoke' : spare < 30 ? 'they get out just ahead of the smoke, any delay puts them in it' : 'they are out well before the smoke', spare < 30 ? 'empty that room first, a smoke alarm in it' : 'keep the door of that room free');
  }

  // ---- the door one would widen first, and what it is really worth ----
  if (wider) {
    const gain = saved(wider), gainBoth = both ? saved(both) : 0;
    const slowStart = !!s && s.react > s.wait && s.react > s.walk;
    if (both && other && gainBoth >= 0.05 && gainBoth >= 1.8 * Math.max(0.01, gain)) {
      const side = isExit(door!.doorId) && isExit(other.doorId);
      add('doors', side ? 'doorsSide' : 'doorsSeries', side ? 'Two exits' : 'Two doors', 140, [now(wider), [`${doorName} wider`, span(wider.afterS)], [`${doorName} and ${other.name} both wider`, span(both.afterS)]],
        side ? 'each exit has its own queue, and the slower one decides when the last person is out' : 'the two doors are on the same way, so the queue moves from one to the next', side ? 'treat both exits alike' : 'widen both or neither');
    } else if (gain < 0.05) {
      add('doors', 'doorsVain', 'Wider doors', 120, [now(wider), [`${doorName} wider`, span(wider.afterS) === span(wider.beforeS) ? 'no difference' : span(wider.afterS)], ...(slowStart ? [['people set off after', span(s!.react)] as [string, string]] : next ? [['next queue', next.name] as [string, string]] : [])],
        slowStart ? 'the slow start costs the time, not the doors' : next ? `the queue only moves to ${next.name}` : 'the door is not what holds people up', slowStart ? 'a clear alarm and a drill, no building work' : `no money for ${doorName}, let the rooms leave in turn`);
    } else if (gain >= 0.08 && (!sooner || gain > saved(sooner))) {
      add('doors', 'doorsKey', 'The door that decides', 100, [now(wider), [`${doorName} wider`, span(wider.afterS)], ...(sooner ? [[start, span(sooner.afterS)] as [string, string]] : [])],
        `${doorName} sets the pace for the whole building`, `${doorName} first, before anything else`);
    }
  }

  // ---- setting off sooner: a gift, or only an earlier place in the queue ----
  if (sooner && s && m.notOut < 0.5) {
    const gain = saved(sooner);
    if (gain >= 0.1) add('start', 'start', 'Setting off', 95 + 60 * gain, [now(sooner), [start, span(sooner.afterS)], ...(wider && saved(wider) >= 0.01 && saved(wider) < gain ? [[`${doorName} wider`, span(wider.afterS)] as [string, string]] : [])],
      s.react > s.wait ? 'most of the time is lost before anyone moves' : 'the seconds before anyone moves are worth more than building work', plan.response === 'slow' || plan.response === 'asleep' ? 'staff who go from room to room' : 'a drill, bags stay behind');
    else if (s.wait > s.react) add('start', 'startVain', 'A quicker start', 70, [now(sooner), [start, span(sooner.afterS)], ['time in the queue', span(s.wait)]], 'whoever sets off sooner only joins the queue sooner', 'let the rooms leave in turn');
  }

  // ---- people who think only of the door they came in by ----
  if (know && m.notOut < 0.5) {
    const gain = saved(know);
    const main = m.exits[0];
    if (gain >= 0.06) add('know', 'know', 'The door people know', 90 + 80 * gain, [now(know), ['everyone knows every exit', span(know.afterS)], ...(main ? [[`people who use ${main.name}`, num(main.people)] as [string, string]] : [])], 'many go back to the door they came in by and queue there', 'exit signs that can be seen from every seat, staff who point the way');
  }

  // ---- how much crowd the building can take ----
  if (fewer && m.notOut < 0.5) {
    const gain = saved(fewer);
    if (gain >= 0.12) add('crowd', 'crowd', 'How full it is', 60 + 100 * gain, [['now', `${span(fewer.beforeS)} with ${ppl(total)}`], ['a quarter fewer people', span(fewer.afterS)]],
      m.packed >= Math.max(ANALYSIS.crushPeopleAttention, 0.05 * total) ? `the doors have too many people to pass at once, and ${num(m.packed)} of them are packed dangerously tight` : 'the doors have too many people to pass at once', m.areas.length > 1 ? 'let the groups leave in turn' : 'a limit on the number inside');
    else if (gain < 0.03 && total >= 10) add('crowd', 'roomy', 'Room to spare', 40, [['now', `${span(fewer.beforeS)} with ${ppl(total)}`], ['a quarter fewer people', span(fewer.afterS)]], 'nobody is in anybody else’s way', 'no need to limit the numbers because of the exits');
  }

  // ---- losing a way out ----
  const open = m.exits.filter((e) => !e.blocked), closed = m.exits.filter((e) => e.blocked);
  const where = (e: Measures['exits'][number]): string => `${e.name} (${e.where.replace(/[“”]/g, '')})`;
  if (closed.length > 0 && open.length > 0) add('exits', 'shut', 'The blocked exit', 150, [['blocked in this test', closed.map((e) => e.name).join(' and ')], ...open.slice(0, 2).map((e): [string, string] => [`people through ${e.name}`, num(e.people)])], open.length === 1 ? `${open[0]!.name} has to take them all` : 'the other exits have to take its people', `check ${closed[0]!.name} every morning`);
  else if (shut && open.length >= 2) {
    const a = open[0]!, z = open[1]!, trapped = shut.lostAfter - shut.lostBefore, worse = -saved(shut);
    if (trapped >= 0.5) add('exits', 'loseTrap', 'Losing an exit', 180, [[`${a.name} blocked`, `${ppl(trapped)} do not get out`]], 'they have no second way', 'a second way out for them');
    else if (worse >= 0.15) add('exits', 'lose', 'Losing an exit', 80 + 40 * Math.min(1.5, worse), [now(shut), [`${where(a)} blocked`, span(shut.afterS)], open.length === 2 ? [`people ${z.name} must pass`, num(total)] : [`people who use ${a.name}`, num(a.people)]],
      open.length === 2 ? `the building leans on ${a.name}` : 'the other exits fill up', `one drill with ${a.name} closed, keep it clear`);
    else add('exits', 'loseFine', 'Losing an exit', 45, [now(shut), [`${a.name} blocked`, span(shut.afterS)]], 'the other exits can take its people', 'show people every exit');
  } else if (open.length === 1) {
    const many = total > ANALYSIS.singleExitPeople;
    add('exits', many ? 'only' : 'onlySmall', 'The only exit', many ? 130 : 60, [['ways out', `only ${open[0]!.name}`], ['people inside', num(total)]], many ? 'a fire beside it or a jammed lock traps everyone' : 'if it is not free, nobody can leave', many ? 'a second exit, far from the first' : 'nothing in front of it, ever');
  }

  // ---- sending a group another way ----
  if (reroute) {
    const gain = saved(reroute), [who, to] = reroute.label.split(' told to use ');
    if (who && to && gain >= 0.04) add('route', 'route', 'A better route', 125 + 60 * gain, [now(reroute), [`${who} leaves by ${to}`, span(reroute.afterS)]], `${to} has room while the other exit is crowded`, `a sign from ${who} to ${to}`);
    else if (who && to && gain < -0.05) add('route', 'routeBad', 'Another route', 75, [now(reroute), [`${who} leaves by ${to}`, span(reroute.afterS)]], `${to} is quiet but cannot take more`, 'leave the routes as they are');
  }

  // ---- who is last, and why ----
  const last = m.areas[0], first = m.areas[m.areas.length - 1];
  const slowKind = m.kinds[0], otherKind = m.kinds[1];
  const chair = m.kinds.find((k) => /wheelchair/i.test(k.name));
  const narrow = open.filter((e) => e.tooNarrow);
  if (chair && Number.isFinite(chair.lastS) && narrow[0]) add('chair', 'chair', 'Wheelchair users', 110, [[`last of the ${num(chair.people)} wheelchair users out after`, span(chair.lastS)], [`${narrow[0].name} is`, `${metres(narrow[0].widthM)} wide`], ['a wheelchair needs', metres(ACCESS.wheelchairClearWidthM)]], 'they cannot use every exit', `widen ${narrow[0].name}, a helper for each`);
  if (last && first && last !== first && last.lastS - first.lastS >= Math.max(5, 0.12 * m.usualS)) {
    const why = ([['wait', last.waitS - first.waitS], ['walk', last.walkS - first.walkS], ['react', last.reactS - first.reactS]] as const).filter(([, d]) => d > 3).sort((x, y) => y[1] - x[1])[0]?.[0];
    const both2: [string, string][] = [[`${last.name} empty after`, span(last.lastS)], [`${first.name} empty after`, span(first.lastS)]];
    if (why === 'wait') add('last', 'lastWait', 'The last ones out', 58, [...both2, [`queueing, each person from ${last.name}`, span(last.waitS)]], 'they reach the queue when it is longest', `let ${last.name} leave first`);
    else if (why === 'walk') add('last', 'lastWalk', 'The last ones out', 58, [...both2, [`walk, each person from ${last.name}`, span(last.walkS)]], 'distance decides it, no door can change that', 'keep their way clear, warn them first');
    else if (why === 'react') add('last', 'lastReact', 'The last ones out', 58, [...both2, [`setting off, each person in ${last.name}`, span(last.reactS)]], 'they start late, they are not farther away', `check that the alarm is heard in ${last.name}`);
  } else if (slowKind && otherKind && slowKind.lastS - otherKind.lastS >= Math.max(5, 0.1 * m.usualS)) {
    add('last', 'kind', 'Who is slowest', 48, [[`last of the ${num(slowKind.people)} ${slowKind.name.toLowerCase()} out after`, span(slowKind.lastS)], [`last of the ${otherKind.name.toLowerCase()} out after`, span(otherKind.lastS)]], slowKind.waitS > otherKind.waitS + 3 ? 'they are held up longer in the crowd' : 'they walk more slowly', 'places near an exit, a helper for each');
  }

  // ---- the target, and the slow day ----
  const data: [string, string][] = [['usual', span(m.usualS)], ['a slow day', span(m.worstS)]];
  if (m.targetS !== undefined && m.worstS > m.targetS && m.notOut < 0.5) add('worst', 'target', 'Your target', 200, [['your target', span(m.targetS)], ...data], m.usualS > m.targetS ? 'the target is missed even on a usual day' : 'the target is only met when all goes well', 'plan for the slow day');
  else if (Number.isFinite(m.worstS) && m.notOut < 0.5 && m.worstS >= 1.12 * m.usualS) {
    let cause: string | null = null, todo = '';
    try {
      const t = trialTable(result), b = t ? sensitivity(t)?.bars[0] : undefined;
      if (b && b.share >= 0.25) [cause, todo] = b.input === 'preMovement' ? ['the difference is people who take long to set off', 'practise until setting off is a habit'] : b.input === 'speed' ? ['the difference is people who walk slowly', 'staff who keep people moving'] : b.input === 'doorFlow' ? ['the difference is how quickly people get through the doors', 'open every door fully, no bags beside them'] : ['the difference is people who leave gaps in the queue', 'staff who keep the queue moving'];
    } catch { /* too few runs to say why */ }
    if (cause) add('worst', 'slow', 'A slow day', 50 + 80 * Math.min(1, m.worstS / m.usualS - 1), data, cause, todo);
  }

  return out.sort((a, b) => b.weight - a.weight).slice(0, MOST);
}

/** The same for a cyclone, a flood or an earthquake on the map. */
export function regionNotes(result: SimulationResult, scenario: MapScenario | null, tried: Experiment[] = []): Note[] {
  const ms = result.mapStats;
  const moving = result.totalPeople ?? 0;
  if (!ms || moving <= 0) return [];
  const leave = ms.mustLeave ?? moving + ms.unreachablePopulation;
  const out: Note[] = [];
  const add = (id: string, kind: string, heading: string, weight: number, data: [string, string][], shows: string, todo: string): void => {
    out.push({ id, kind, heading, weight, card: { topic: heading.toLowerCase(), data, shows, todo } });
  };
  const hours = (s: number) => `${(s / 3600).toFixed(1)} hours`;
  const caught = result.casualties / Math.max(1, result.runs);
  const quake = scenario?.disasterKind === 'earthquake';
  const get = (id: string) => tried.find((e) => e.id === id && Number.isFinite(e.afterS));
  const sooner = get('sooner'), later = get('later'), roads = get('roads');
  const round = (v: number): string => ppl(v >= 100_000 ? Math.round(v / 1000) * 1000 : v >= 1000 ? Math.round(v / 100) * 100 : v);

  const of = (n: number): string => `${round(n).replace(/ .*/, '')} of ${round(leave)}`; // one figure and its whole: apart, the model mixed them up
  if (!quake && sooner && later && (caught >= 100 || later.lostAfter >= 1000)) add('caught', 'wait', 'The price of waiting', 200, [['set off too late and are caught', caught < 1 ? 'nobody' : round(caught)], ['if people wait twice as long', round(later.lostAfter)], ...(sooner.lostAfter < 0.8 * caught ? [['if they leave twice as soon', sooner.lostAfter < 1 ? 'nobody' : round(sooner.lostAfter)] as [string, string]] : [])], 'how soon people leave decides it, not how far they go', 'the order to leave with the first warning');
  if ((ms.stayed ?? 0) >= 1000) add('stayed', 'stayed', 'People who do not leave', 170, [['stay at home although it is not safe', of(ms.stayed!)]], 'a warning only helps those who trust it and can go', 'neighbours and ward workers who go from door to door');
  const start = sooner ? 1 - sooner.afterS / sooner.beforeS : 0, wide = roads ? 1 - roads.afterS / roads.beforeS : 0;
  if (sooner && roads && !losesMore(sooner) && !losesMore(roads) && Math.max(start, wide) >= 0.1) {
    const data: [string, string][] = [['now', hours(sooner.beforeS)], ['people set off twice as quickly', hours(sooner.afterS)], ['roads carry twice the traffic', wide < 0.02 ? 'no difference' : hours(roads.afterS)]];
    if (start >= wide) add('time', quake ? 'meet' : 'early', 'What decides the time', 150, data, 'the hours before people set off matter more than the roads', quake ? 'meeting places and routes agreed with every ward' : 'warnings that reach every home');
    else add('time', 'roads', 'What decides the time', 150, data, 'the roads are full, an early start only starts the jam earlier', 'both sides of the main roads out of the area');
  }
  if ((ms.cutOff ?? 0) >= 100) add('cutoff', 'cutoff', 'People who are cut off', 140, [['cut off by blocked roads', of(ms.cutOff!)]], 'nobody can drive to them, no shelter helps them', 'tents, water and first aid in every ward');
  if (ms.unreachablePopulation >= 100) add('noroad', 'noroad', 'People without a road', 110, [['no open road out', of(ms.unreachablePopulation)]], 'a warning alone cannot get them out', 'boats, or shelter where they are');
  const local = ms.localPeople ?? 0;
  if (local >= 0.25 * leave) add('local', 'local', 'Shelter close to home', 90, [['only need a sound building nearby', `${Math.round((100 * local) / leave)}% of those who must leave`]], 'they never use the main roads', 'check which schools and halls would stand');
  const full = ms.shelterLoads.filter((x) => x.capacity > 0 && x.load >= 0.98 * x.capacity).sort((a, b) => b.capacity - a.capacity)[0];
  const none = ms.plannedOverflow ?? 0, far = ms.farFromShelter ?? 0;
  if (none >= 100) add('shelter', 'shelterNone', 'The shelters', 130, [['find every shelter full', round(none)]], 'there are not enough places', 'more shelters outside the danger');
  else if (full) add('shelter', 'shelterFull', 'The shelters', 85, [[`people in ${full.name}`, `${num(full.load)}, every place taken`], ...(far >= 100 ? [['more than 4 hours from a free place', round(far)] as [string, string]] : [])], 'there are places enough, but not where people arrive', `more places near ${full.name}`);
  const road = ms.edgeFlowShare[0];
  if (road && road.share >= 0.1) add('road', 'road', 'The busiest road', 60 + 100 * road.share, [[`${road.label} carries`, `${Math.round(road.share * 100)}% of the people on the move`]], 'if it is cut, all of them need another way', 'keep it clear, plan a second road');
  return out.sort((a, b) => b.weight - a.weight).slice(0, MOST);
}
