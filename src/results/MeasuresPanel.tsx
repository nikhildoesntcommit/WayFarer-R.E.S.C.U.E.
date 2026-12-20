import type { ReactNode } from 'react';
import { ACCESS } from '../constants';
import type { SimulationResult } from '../types';
import { clock, heads, PACKED_AT, type GroupMeasure, type Measures } from './measures';

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const MOST = 8;

function Group({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return <section className="mg" data-testid={testId}><h3>{title}</h3>{children}</section>;
}

/** A name, a bar and its value; what else is known about it in small print below. */
function Row({ name, side, share, value, note, warn }: { name: string; side?: string; share: number; value: string; note?: string; warn?: string }) {
  return (
    <li>
      <span className="mr-name">{name}{side ? <span className="muted"> {side}</span> : null}</span>
      <span className="mr-value">{value}</span>
      <span className="mr-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, Math.min(1, share)) * 100}%` }} /></span>
      {note ? <span className="mr-note muted">{note}</span> : null}
      {warn ? <span className="mr-warn">{warn}</span> : null}
    </li>
  );
}

const lastRows = (rows: GroupMeasure[], end: number) => rows.slice(0, MOST).map((a) => <Row key={a.id} name={a.name} share={a.lastS / end} value={clock(a.lastS)} note={`${heads(a.people)} ${Math.round(a.people) === 1 ? 'person' : 'people'}`} />);

/** Everything measured, as labels and values. Nothing here is a sentence about the building: that is the AI's part. */
export function MeasuresPanel({ m, result }: { m: Measures; result: SimulationResult }) {
  const split = m.split ? [{ id: 'react', label: 'Getting ready', s: m.split.react }, { id: 'walk', label: 'Walking', s: m.split.walk }, { id: 'queue', label: 'Waiting behind others', s: m.split.wait }] : [];
  const also: [string, string, string?][] = [
    ['People', m.people.toLocaleString('en-IN'), 'people'],
    ['Floor area', `${Math.round(m.floorM2).toLocaleString('en-IN')} m²`],
    ['Longest walk to an exit', `${Math.round(m.farthestWalkM)} m`],
    ...(Number.isFinite(m.doorsOnlyS) ? [['If people only had to pass the doors', clock(m.doorsOnlyS)] as [string, string]] : []),
    ...(m.assemblyS !== undefined ? [['Everyone at the assembly point', clock(m.assemblyS), 'assembly-time'] as [string, string, string]] : []),
    ...(Number.isFinite(m.densest) ? [['Tightest crowd', `${m.densest.toFixed(1)} people per m²`] as [string, string]] : []),
    [`People packed tighter than ${PACKED_AT} per m²`, heads(m.packed)],
    ...m.depends.map((d): [string, string] => [`Cut off if ${d.name} is blocked`, `${heads(d.people)} people`]),
  ];
  return (
    <section className="panel measures" aria-label="Measurements" data-testid="measures">
      <h2>Measurements</h2>
      <div className="mg-grid">
        {m.notOut > 0 ? (
          <Group title="People who do not get out" testId="m-notout">
            <dl className="facts bad">
              <div><dt>No way out</dt><dd data-testid="trapped">{heads(m.noWayOut)}</dd></div>
              <div><dt>Overcome by smoke or heat</dt><dd data-testid="overcome">{heads(m.overcome)}</dd></div>
              <div><dt>Still on the way when the run ended{result.timeLimitS ? ` (${clock(result.timeLimitS)})` : ''}</dt><dd data-testid="not-finished">{heads(m.unfinished)}</dd></div>
              {m.cutOffAreas.map((a) => <div key={a.name}><dt>Cannot reach an exit from</dt><dd>{a.name}</dd></div>)}
            </dl>
          </Group>
        ) : null}
        {split.length ? (
          <Group title="An average person's time" testId="m-split">
            <div className="split-bar" aria-hidden="true">{split.map((p) => <span key={p.id} className={p.id} style={{ flexGrow: Math.max(0.01, p.s) }} />)}</div>
            <dl className="facts split-key">{split.map((p) => <div key={p.id} className={p.id}><dt>{p.label}</dt><dd>{clock(p.s)}</dd></div>)}</dl>
          </Group>
        ) : null}
        <Group title="Exits" testId="m-exits">
          <ul className="mrows">{m.exits.slice(0, MOST).map((e) => (
            <Row key={e.id} name={e.name} side={e.where} share={e.share} value={`${heads(e.people)} people`} note={`${e.widthM.toFixed(2)} m wide, average wait ${clock(e.waitS)}`}
              warn={e.blocked ? 'Blocked' : e.tooNarrow ? `Too narrow for a wheelchair (under ${ACCESS.wheelchairClearWidthM} m)` : undefined} />
          ))}</ul>
        </Group>
        {m.queues.length ? (
          <Group title="Where people waited" testId="m-queues">
            <ul className="mrows">{m.queues.map((q) => <Row key={q.name} name={cap(q.name)} share={q.share} value={pct(q.share)} note={[q.queued ? `${heads(q.queued)} people in the queue` : '', q.widthM ? `${q.widthM.toFixed(2)} m wide` : ''].filter(Boolean).join(', ') || undefined} />)}</ul>
          </Group>
        ) : null}
        {m.areas.length > 1 ? <Group title="Last person out, by area" testId="m-areas"><ul className="mrows">{lastRows(m.areas, m.usualS)}</ul>{m.areas.length > MOST ? <p className="muted chart-note">The {MOST} latest of {m.areas.length}. All of them are under Tables.</p> : null}</Group> : null}
        {m.kinds.length > 1 ? <Group title="Last person out, by kind" testId="m-kinds"><ul className="mrows">{lastRows(m.kinds, m.usualS)}</ul></Group> : null}
        {m.fire ? (
          <Group title="Smoke" testId="m-smoke">
            {m.fire.length ? (
              <table className="data"><thead><tr><th scope="col">Room</th><th scope="col" className="n">At head height</th><th scope="col" className="n">Last person out</th></tr></thead>
                <tbody>{m.fire.slice(0, MOST).map((r) => <tr key={r.room}><th scope="row">{r.room}</th><td className="n">{clock(r.smokeS)}</td><td className={`n${r.lastS > r.smokeS ? ' danger' : ''}`}>{clock(r.lastS)}</td></tr>)}</tbody></table>
            ) : <p>Smoke does not come down to head height in any room.</p>}
          </Group>
        ) : null}
        <Group title="Other figures" testId="m-other">
          <dl className="facts">{also.map(([k, v, id]) => <div key={k}><dt>{k}</dt><dd data-testid={id}>{v}</dd></div>)}</dl>
        </Group>
      </div>
    </section>
  );
}
