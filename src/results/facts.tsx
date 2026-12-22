/**
 * The facts of a building's result as charts and figures. Times share one axis, so that a room, a door and the smoke can
 * be compared by eye; what a row holds in full is read out below the chart when it is pointed at, tapped or focused.
 */
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { DoorFlow } from '../engine/curves';
import { ACCESS } from '../constants';
import type { SimulationResult } from '../types';
import { roundPeople } from '../utils/people';
import { timeTicks } from './charts';
import type { Experiment } from './experiments';
import { clock, heads, PACKED_AT, type GroupMeasure, type Measures } from './measures';

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const persons = (n: number): string => `${heads(n)} ${Math.round(n) === 1 ? 'person' : 'people'}`;
const pct = (v: number): string => `${(100 * Math.max(0, Math.min(1, v))).toFixed(2)}%`;
const MOST = 8;

export function Fact({ title, note, children, testId, className }: { title: string; note?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section className={`panel fact${className ? ` ${className}` : ''}`} data-testid={testId}>
      <h3>{title}</h3>
      {note ? <p className="fact-note">{note}</p> : null}
      {children}
    </section>
  );
}

/** The axis the rows of a chart share. */
function TimeAxis({ maxS }: { maxS: number }) {
  const t = timeTicks(maxS, 4);
  return <div className="t-axis" aria-hidden="true">{t.at.filter((s) => s <= maxS).map((s) => <span key={s} style={{ left: pct(s / maxS) }}>{s === 0 ? '0' : t.label(s)}</span>)}</div>;
}

// ---------------------------------------------------------------------------------------------
// Where the time goes
// ---------------------------------------------------------------------------------------------

interface TimeRow { id: string; name: string; people?: number; react: number; walk: number; wait: number; lastS?: number }

const PARTS = [['react', 'Setting off'], ['walk', 'Walking'], ['wait', 'Queueing']] as const;

/** Each bar is an average person's way out, end to end; the tick is when the last one of the group is out. */
export function TimeGoes({ m }: { m: Measures }) {
  const views = [{ id: 'area', label: 'By area', rows: m.areas }, { id: 'kind', label: 'By kind', rows: m.kinds }].filter((v) => v.rows.length > 1);
  const [view, setView] = useState(views[0]?.id ?? '');
  const [pick, setPick] = useState<string | null>(null);
  if (!m.split) return null;
  const rowOf = (g: GroupMeasure): TimeRow => ({ id: g.id, name: g.name, people: g.people, react: g.reactS, walk: g.walkS, wait: g.waitS, lastS: g.lastS });
  const groups = views.find((v) => v.id === view)?.rows ?? [];
  const rows: TimeRow[] = [{ id: '*', name: 'Everyone', people: m.people, react: m.split.react, walk: m.split.walk, wait: m.split.wait, lastS: m.usualS }, ...groups.slice(0, MOST).map(rowOf)];
  const max = Math.max(...rows.flatMap((r) => [r.lastS ?? 0, r.react + r.walk + r.wait]).filter(Number.isFinite), 1) * 1.02;
  const on = rows.find((r) => r.id === pick) ?? rows[0]!;
  return (
    <Fact title="Where the time goes" testId="m-split" note="An average person's way out, from the alarm to the door.">
      {views.length > 1 ? <div className="choice fact-seg" role="group" aria-label="Which people">{views.map((v) => <button key={v.id} type="button" className={`btn small${v.id === view ? ' active' : ''}`} aria-pressed={v.id === view} onClick={() => { setView(v.id); setPick(null); }}>{v.label}</button>)}</div> : null}
      <ul className="keys">{PARTS.map(([id, label]) => <li key={id}><i className={`key ${id}`} />{label}</li>)}<li><i className="key last" />Last one out</li></ul>
      <ul className="t-rows" onPointerLeave={() => setPick(null)}>
        {rows.map((r) => (
          <li key={r.id} className={r.id === on.id && pick ? 'on' : ''}>
            <button type="button" onPointerEnter={() => setPick(r.id)} onFocus={() => setPick(r.id)} onClick={() => setPick(r.id)} aria-label={`${r.name}: ${clock(r.react)} to set off, ${clock(r.walk)} walking, ${clock(r.wait)} queueing. Last one out after ${clock(r.lastS ?? NaN)}.`}>
              <span className="t-name">{r.name}</span>
              <span className="t-value">{clock(r.lastS ?? NaN)}</span>
              <span className="t-track">
                {PARTS.map(([id]) => <span key={id} className={`t-bar ${id}`} style={{ width: pct(r[id] / max) }} />)}
                {r.lastS !== undefined && Number.isFinite(r.lastS) ? <span className="t-tick" style={{ left: pct(r.lastS / max) }} /> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <TimeAxis maxS={max} />
      <p className="readout"><strong>{on.name}{on.people ? `, ${persons(on.people)}` : ''}</strong> {clock(on.react)} to set off, {clock(on.walk)} walking, {clock(on.wait)} queueing.</p>
      {groups.length > MOST ? <p className="muted chart-note">The {MOST} latest of {groups.length}. The rest are under Tables.</p> : null}
    </Fact>
  );
}

// ---------------------------------------------------------------------------------------------
// How hard each door works
// ---------------------------------------------------------------------------------------------

const CELLS = 48;
/** The share of what a door can pass that it does pass, in equal slices of the time until everybody is out. */
function load(d: DoorFlow, binS: number, spanS: number): number[] {
  return Array.from({ length: CELLS }, (_, k) => {
    const a = Math.floor((k * spanS) / CELLS / binS), b = Math.max(a + 1, Math.ceil(((k + 1) * spanS) / CELLS / binS));
    let s = 0, n = 0;
    for (let i = a; i < b; i++) { s += d.flow[i] ?? 0; n++; }
    return d.capacity > 0 ? Math.min(1, s / n / d.capacity) : 0;
  });
}
const tint = (v: number): CSSProperties => ({ background: v < 0.02 ? undefined : `color-mix(in srgb, var(--load) ${Math.round(14 + 86 * v)}%, var(--surface))` });

export function DoorsAtWork({ m, result }: { m: Measures; result: SimulationResult }) {
  const [pick, setPick] = useState<{ id: string; k: number } | null>(null);
  const c = result.curves;
  const flow = new Map((c?.doors ?? []).map((d) => [d.id, d]));
  const inner = m.queues.filter((q) => q.doorId && !m.exits.some((e) => e.id === q.doorId)).slice(0, 3);
  const rows = [
    ...m.exits.slice(0, MOST).map((e) => ({ id: e.id, name: e.name, where: e.where, people: `${heads(e.people)} people`, sub: [`${e.widthM.toFixed(2)} m wide`, e.blocked ? '' : `average wait ${clock(e.waitS)}`].filter(Boolean).join(', '), warn: e.blocked ? 'Blocked' : e.tooNarrow ? `Too narrow for a wheelchair (under ${ACCESS.wheelchairClearWidthM} m)` : undefined })),
    ...inner.map((q) => ({ id: q.doorId!, name: cap(q.name), where: '', people: q.queued ? `${heads(q.queued)} in the queue` : '', sub: `${q.widthM!.toFixed(2)} m wide, inside the building`, warn: undefined })),
  ];
  const span = m.usualS > 0 && Number.isFinite(m.usualS) ? m.usualS : (c?.bins ?? 0) * (c?.binS ?? 0);
  const on = pick ? rows.find((r) => r.id === pick.id) : null;
  const onLoad = pick && c && flow.get(pick.id) ? load(flow.get(pick.id)!, c.binS, span)[pick.k]! : 0;
  return (
    <Fact title="How hard each door works" testId="m-exits" note="Dark: the door passes as many people as it can, and a queue stands there. Pale: it has room to spare.">
      <ul className="d-rows" onPointerLeave={() => setPick(null)}>
        {rows.map((r) => {
          const d = flow.get(r.id);
          return (
            <li key={r.id}>
              <span className="t-name">{r.name}{r.where ? <span className="muted"> {r.where}</span> : null}</span>
              <span className="t-value">{r.people}</span>
              {d && c ? (
                <span className="d-strip" role="img" aria-label={`${r.name}, in use over ${clock(span)}; at its busiest it passes ${Math.round((100 * d.peak) / Math.max(1e-9, d.capacity))}% of what it can`}
                  onPointerMove={(e) => { const b = e.currentTarget.getBoundingClientRect(); setPick({ id: r.id, k: Math.max(0, Math.min(CELLS - 1, Math.floor(((e.clientX - b.left) / b.width) * CELLS))) }); }}
                  onPointerDown={(e) => { const b = e.currentTarget.getBoundingClientRect(); setPick({ id: r.id, k: Math.max(0, Math.min(CELLS - 1, Math.floor(((e.clientX - b.left) / b.width) * CELLS))) }); }}>
                  {load(d, c.binS, span).map((v, k) => <i key={k} className={pick?.id === r.id && pick.k === k ? 'on' : ''} style={tint(v)} />)}
                </span>
              ) : null}
              <span className="d-sub muted">{r.sub}</span>
              {r.warn ? <span className="d-warn">{r.warn}</span> : null}
            </li>
          );
        })}
      </ul>
      {c ? <TimeAxis maxS={span} /> : null}
      <p className="readout">{on && pick ? <><strong>{on.name}</strong> after {clock(((pick.k + 0.5) * span) / CELLS)}: {onLoad < 0.02 ? 'nobody passes' : `${Math.round(100 * onLoad)}% of what it can pass`}.</> : <span className="ramp"><span>0%</span><i aria-hidden="true" /><span>all it can pass</span></span>}</p>
      {m.exits.length > MOST ? <p className="muted chart-note">The {MOST} busiest of {m.exits.length} exits. The rest are under Tables.</p> : null}
    </Fact>
  );
}

// ---------------------------------------------------------------------------------------------
// What would change it
// ---------------------------------------------------------------------------------------------

/** Every bar starts at the time it takes now: to the left it is over sooner, to the right later. */
export function WhatChangesIt({ tried, total, done, unit, stepS, note, region }: { tried: Experiment[]; total: number; done: boolean; unit: (s: number) => string; stepS: number; note: string; region?: boolean }) {
  if (done && tried.length === 0) return null;
  const rows = tried.filter((e) => Number.isFinite(e.afterS) || e.lostAfter > 0).map((e) => {
    const d = Number.isFinite(e.afterS) ? Math.round(e.afterS / stepS) * stepS - Math.round(e.beforeS / stepS) * stepS : 0;
    // The time counts only those who get away. When the slowest are caught instead, it falls, and that is no gain.
    const caught = d < 0 && e.lostAfter > 1.1 * e.lostBefore + 0.5;
    return { ...e, d: caught ? 0 : d, lost: Math.round(e.lostAfter) - Math.round(e.lostBefore) };
  });
  const left = Math.max(0, ...rows.map((r) => -r.d)), right = Math.max(0, ...rows.map((r) => r.d));
  const zero = left + right > 0 ? Math.max(0.04, Math.min(0.96, left / (left + right))) : 0.5;
  const scale = Math.max(left / Math.max(0.04, zero), right / Math.max(0.04, 1 - zero), stepS);
  const people = (n: number) => `${region ? roundPeople(Math.abs(n)) : Math.abs(n)} ${n > 0 ? 'more' : 'fewer'} ${region ? 'in danger' : 'left inside'}`;
  const list = (r: typeof rows) => (
    <ul className="c-rows">
      {r.map((e) => (
        <li key={e.id}>
          <span className="t-name">{e.label}</span>
          <span className="t-value">{[e.d === 0 ? (e.lost ? '' : 'no difference') : `${unit(Math.abs(e.d))} ${e.d < 0 ? 'sooner' : 'later'}`, e.lost ? people(e.lost) : ''].filter(Boolean).join(', ')}</span>
          <span className="c-track" aria-hidden="true"><i className="c-zero" style={{ left: pct(zero) }} /><i className={`c-bar ${e.d < 0 ? 'good' : 'bad'}`} style={e.d < 0 ? { right: pct(1 - zero), width: pct(-e.d / scale) } : { left: pct(zero), width: pct(e.d / scale) }} /></span>
        </li>
      ))}
    </ul>
  );
  const better = rows.filter((r) => !r.trouble).sort((a, b) => a.d - b.d || a.lost - b.lost), worse = rows.filter((r) => r.trouble);
  return (
    <Fact title="What would change it" testId="m-changes" note={note}>
      {better.length ? list(better) : null}
      {worse.length ? <><h4>If something goes wrong</h4>{list(worse)}</> : null}
      {!done ? <p className="working" role="status"><span className="spin" aria-hidden="true" />{total ? `Trying change ${Math.min(total, tried.length + 1)} of ${total}` : 'Trying changes'}</p> : null}
    </Fact>
  );
}

// ---------------------------------------------------------------------------------------------
// Smoke, people who stay behind, and the rest
// ---------------------------------------------------------------------------------------------

export function SmokeRace({ m }: { m: Measures }) {
  if (!m.fire) return null;
  if (!m.fire.length) return <Fact title="The smoke" testId="m-smoke"><p>Smoke does not come down to head height in any room.</p></Fact>;
  const rows = m.fire.slice(0, MOST);
  const max = Math.max(...rows.flatMap((r) => [r.smokeS, r.lastS]).filter(Number.isFinite), 1) * 1.04;
  return (
    <Fact title="People against smoke" testId="m-smoke" note="How long people are in each room, and when the smoke there is down to head height.">
      <ul className="keys"><li><i className="key inside" />People inside</li><li><i className="key smoke" />Smoke at head height</li></ul>
      <ul className="t-rows">
        {rows.map((r) => {
          const spare = Math.round(r.smokeS) - Math.round(r.lastS);
          return (
            <li key={r.room}><div className="t-row">
              <span className="t-name">{r.room}</span>
              <span className={`t-value${spare < 0 ? ' danger' : ''}`}>{!Number.isFinite(spare) ? '' : spare < 0 ? `${clock(-spare)} too late` : `${clock(spare)} to spare`}</span>
              <span className="t-track"><span className="t-bar inside" style={{ width: pct(r.lastS / max) }} /><span className="t-smoke" style={{ left: pct(r.smokeS / max) }} /></span>
            </div></li>
          );
        })}
      </ul>
      <TimeAxis maxS={max} />
    </Fact>
  );
}

export function LeftInside({ m, result }: { m: Measures; result: SimulationResult }) {
  if (!(m.notOut > 0)) return null;
  return (
    <Fact title="People who do not get out" testId="m-notout" className="alarm">
      <dl className="facts bad">
        <div><dt>No way out</dt><dd data-testid="trapped">{heads(m.noWayOut)}</dd></div>
        <div><dt>Overcome by smoke or heat</dt><dd data-testid="overcome">{heads(m.overcome)}</dd></div>
        <div><dt>Still on the way when the run ended{result.timeLimitS ? ` (${clock(result.timeLimitS)})` : ''}</dt><dd data-testid="not-finished">{heads(m.unfinished)}</dd></div>
        {m.cutOffAreas.map((a) => <div key={a.name}><dt>Cannot reach an exit from</dt><dd>{a.name}</dd></div>)}
      </dl>
    </Fact>
  );
}

export function InNumbers({ m }: { m: Measures }) {
  const rows: [string, string, string?][] = [
    ['People', m.people.toLocaleString('en-IN'), 'people'],
    ['Floor', `${Math.round(m.floorM2).toLocaleString('en-IN')} m²`],
    ['Longest walk to an exit', `${Math.round(m.farthestWalkM)} m`],
    ...(Number.isFinite(m.doorsOnlyS) ? [['The doors alone would need', clock(m.doorsOnlyS)] as [string, string]] : []),
    ...(m.assemblyS !== undefined ? [['Everyone at the assembly point', clock(m.assemblyS), 'assembly-time'] as [string, string, string]] : []),
    ...(Number.isFinite(m.densest) ? [['Tightest crowd', `${m.densest.toFixed(1)} per m²`] as [string, string]] : []),
    [`Packed tighter than ${PACKED_AT} per m²`, m.packed < 0.5 ? 'nobody' : persons(m.packed)],
    ...m.depends.map((d): [string, string] => [`Cut off if ${d.name} is blocked`, persons(d.people)]),
  ];
  return <Fact title="In numbers" testId="m-other"><dl className="facts">{rows.map(([k, v, id]) => <div key={k}><dt>{k}</dt><dd data-testid={id}>{v}</dd></div>)}</dl></Fact>;
}
