/**
 * REP-01. The results as a PDF, made on the device without the print dialog: the answer, what the on-device AI wrote (if it
 * did), the plan, the measurements, what was assumed, and the record. Every figure comes from the same measures and
 * checksums as the screen and the JSON copy.
 */
import { roundPeople } from '../utils/people';
import { exitLabels } from '../ai/rules';
import { ACCESS, APP, DOOR, KNOWLEDGE, PRE_MOVEMENT, WALKING_SPEED } from '../constants';
import { LEAVES } from '../engine/disaster/orders';
import { exitKnowledgeOf } from '../engine/knowledge';
import { roomReactionS } from '../engine/reaction';
import VV from '../engine/vv/summary.json';
import type { Passage } from '../insights/useInsights';
import type { Experiment } from '../results/experiments';
import { WRITER } from '../insights/write';
import { planFileText } from '../model/load';
import { clock, heads, PACKED_AT, type Measures } from '../results/measures';
import { scanQualityRows } from '../scan/scanInfo';
import type { MapScenario, Plan, SimulationResult } from '../types';
import { planHash } from '../uq/manifest';
import { reportSummary } from './generator';
import { integrityOf } from './integrity';
import { CAUTION, DANGER, INK, PASS, PdfDoc, RULE, SOFT, type Graphics, type Inline, type Rgb } from './pdf/document';
import type { Font } from './pdf/font';

export const SECTIONS = { result: 'The result', insights: 'AI insights', plan: 'The plan', measures: 'Measurements', method: 'How it was worked out', record: 'Record', scan: 'How the room was captured' } as const;

export interface PdfReportInput {
  title: string;
  plan: Plan | null;
  scenario: MapScenario | null;
  result: SimulationResult;
  seed: number;
  measures: Measures | null;
  /** what the on-device AI wrote; nothing stands in for it when there is none */
  passages: Passage[];
  /** the changes that were tried on it */
  tried?: Experiment[];
  signoff: { preparedBy: string; checkedBy: string; approvedBy: string };
  now: Date;
  dataTier?: string;
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const RESPONSE: Record<string, string> = { immediate: 'at once (everyone already knows to leave)', drilled: 'drilled (people know the routine)', typical: 'typical', slow: 'slow (people are unsure or reluctant)', asleep: 'asleep (the alarm has to wake them)' };

/** Round axis steps: 1, 2 or 5 times a power of ten. */
function niceStep(range: number, count: number): number {
  const raw = range / Math.max(1, count);
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

/** Axes with ticks; returns the mapping from data to the drawing. */
function axes(g: Graphics, o: { xMax: number; yMax: number; xLabel: string; yLabel: string; left?: number; bottom?: number }) {
  const L = o.left ?? 40;
  const B = o.bottom ?? 26;
  const w = g.width - L - 8;
  const h = g.height - B - 8;
  const X = (v: number) => L + (v / o.xMax) * w;
  const Y = (v: number) => 8 + h - (v / o.yMax) * h;
  const xs = niceStep(o.xMax, 6);
  const ys = niceStep(o.yMax, 4);
  for (let v = 0; v <= o.yMax + 1e-9; v += ys) {
    g.line(L, Y(v), L + w, Y(v), { color: RULE, width: 0.4 });
    g.text(L - 4, Y(v) + 2.5, `${Math.round(v * 100) / 100}`, { align: 'right', size: 7, color: SOFT });
  }
  for (let v = 0; v <= o.xMax + 1e-9; v += xs) g.text(X(v), 8 + h + 10, `${Math.round(v)}`, { align: 'center', size: 7, color: SOFT });
  g.line(L, 8 + h, L + w, 8 + h, { width: 0.75 });
  g.line(L, 8, L, 8 + h, { width: 0.75 });
  g.text(L + w / 2, g.height - 2, o.xLabel, { align: 'center', size: 7.5, color: SOFT });
  g.text(2, 5, o.yLabel, { size: 7.5, color: SOFT });
  return { X, Y, L, w, h };
}

/** The plan as a scaled drawing: walls, furniture, people areas, exits, hazards, a scale bar, north and overall size. */
function drawPlan(doc: PdfDoc, plan: Plan): void {
  const building = [...plan.wallsWorld.flat(), ...plan.buildingPerimeterWorld, ...plan.doors.flatMap((d) => [d.startWorld, d.endWorld])];
  const pts = [...building, ...(plan.assemblyAreas ?? []).flatMap((a) => a.polygonWorld)];
  if (building.length === 0) { doc.para('The plan has no walls to draw.'); return; }
  // the building's own size (assembly areas outside are drawn but not measured)
  const bx0 = Math.min(...building.map((p) => p.x));
  const bx1 = Math.max(...building.map((p) => p.x));
  const by0 = Math.min(...building.map((p) => p.y));
  const by1 = Math.max(...building.map((p) => p.y));
  const minX = Math.min(...pts.map((p) => p.x));
  const maxX = Math.max(...pts.map((p) => p.x));
  const minY = Math.min(...pts.map((p) => p.y));
  const maxY = Math.max(...pts.map((p) => p.y));
  const spanX = Math.max(maxX - minX, 1);
  const spanY = Math.max(maxY - minY, 1);
  const pad = { l: 30, r: 30, t: 30, b: 34 };
  const width = doc.contentWidth;
  const s = Math.min((width - pad.l - pad.r) / spanX, 430 / spanY);
  const height = spanY * s + pad.t + pad.b;
  doc.heading(1, SECTIONS.plan, { keep: height + 30 });
  const P = (x: number, y: number): [number, number] => [pad.l + (x - minX) * s, pad.t + (maxY - y) * s];
  const exits = exitLabels(plan);
  const people = plan.clusters.reduce((a, c) => a + c.people, 0);
  const alt = `Plan of ${plan.name}, ${(bx1 - bx0).toFixed(1)} m by ${(by1 - by0).toFixed(1)} m: ${plan.clusters.length} people areas holding ${people} people, ${plan.doors.filter((d) => d.isExit).length} exits (${Object.values(exits).join(', ')})${plan.hazards.length ? `, ${plan.hazards.length} hazards` : ''}.`;
  doc.figure(alt, height, (g) => {
    for (const z of plan.zones ?? []) g.poly(z.polygonWorld.map((p) => P(p.x, p.y)), { fill: [0.93, 0.93, 0.88], stroke: RULE, width: 0.4 });
    for (const c of plan.clusters) g.poly(c.polygonWorld.map((p) => P(p.x, p.y)), { fill: [0.91, 0.86, 0.8], stroke: CAUTION, width: 0.6, dash: [2, 1.5] });
    for (const a of plan.assemblyAreas ?? []) g.poly(a.polygonWorld.map((p) => P(p.x, p.y)), { fill: [0.85, 0.93, 0.87], stroke: PASS, width: 0.6, dash: [3, 2] });
    for (const o of plan.obstaclesWorld) g.poly(o.map((p) => P(p.x, p.y)), { fill: [0.78, 0.8, 0.83] });
    for (const w of plan.wallsWorld) g.poly(w.map((p) => P(p.x, p.y)), { fill: INK });
    for (const h of plan.hazards) {
      if (h.polygonWorld) g.poly(h.polygonWorld.map((p) => P(p.x, p.y)), { fill: h.kind === 'fire_origin' ? [0.98, 0.8, 0.8] : undefined, stroke: DANGER, width: 0.9, dash: h.kind === 'no_go_zone' ? [3, 2] : undefined });
    }
    for (const d of plan.doors) {
      const [x1, y1] = P(d.startWorld.x, d.startWorld.y);
      const [x2, y2] = P(d.endWorld.x, d.endWorld.y);
      const blocked = plan.hazards.some((h) => h.kind === 'blocked_exit' && h.doorId === d.id);
      g.line(x1, y1, x2, y2, { color: blocked ? DANGER : d.isExit ? PASS : SOFT, width: d.isExit ? 2.6 : 1, cap: 0 });
      if (d.isExit) {
        // the label sits outside the building, beside the exit
        const [cx, cy] = P((bx0 + bx1) / 2, (by0 + by1) / 2);
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const vertical = Math.abs(x2 - x1) < Math.abs(y2 - y1);
        const label = `${exits[d.id]}, ${d.widthM.toFixed(2)} m${blocked ? ' (blocked)' : ''}`;
        const style = { size: 6.5, font: 'semi' as const, color: blocked ? DANGER : PASS };
        if (vertical) g.text(mx + (mx < cx ? -5 : 10), my, label, { ...style, up: true, align: 'center' });
        else g.text(mx, my + (my < cy ? -5 : 11), label, { ...style, align: 'center' });
      }
    }
    for (const c of plan.clusters) {
      const cx = c.polygonWorld.reduce((a, p) => a + p.x, 0) / c.polygonWorld.length;
      const cy = c.polygonWorld.reduce((a, p) => a + p.y, 0) / c.polygonWorld.length;
      const [x, y] = P(cx, cy);
      g.text(x, y + 2, `${c.label}, ${c.people}`, { align: 'center', size: 6.5, font: 'mono' });
    }
    // overall size of the building
    const [ax, ty] = P(bx0, by1);
    const [bx, by] = P(bx1, by0);
    g.line(ax, 6, bx, 6, { width: 0.4, color: SOFT });
    g.line(ax, 3, ax, 9, { width: 0.4, color: SOFT });
    g.line(bx, 3, bx, 9, { width: 0.4, color: SOFT });
    g.text((ax + bx) / 2, 4, `${(bx1 - bx0).toFixed(2)} m`, { align: 'center', size: 6.5, color: SOFT });
    g.line(6, ty, 6, by, { width: 0.4, color: SOFT });
    g.line(3, ty, 9, ty, { width: 0.4, color: SOFT });
    g.line(3, by, 9, by, { width: 0.4, color: SOFT });
    g.text(4, (ty + by) / 2, `${(by1 - by0).toFixed(2)} m`, { up: true, align: 'center', size: 6.5, color: SOFT });
    // scale bar: a round length about a fifth of the drawing
    const bar = niceStep(spanX / 5, 1);
    const y0 = height - 12;
    g.rect(pad.l, y0 - 3, bar * s, 3, { fill: INK });
    g.text(pad.l + bar * s + 4, y0, `${bar} m`, { size: 6.5 });
    // north
    const nd = ((plan.northDeg ?? 0) * Math.PI) / 180;
    const nx = width - 18;
    const ny = height - 18;
    g.line(nx - Math.sin(nd) * 8, ny + Math.cos(nd) * 8, nx + Math.sin(nd) * 8, ny - Math.cos(nd) * 8, { width: 0.8 });
    g.text(nx + Math.sin(nd) * 13, ny - Math.cos(nd) * 13 + 2.5, 'N', { align: 'center', size: 7, font: 'bold' });
  }, { caption: `Drawn to scale. Shaded: people areas with their head count. Green: exits with their width. ${plan.hazards.length ? 'Red: hazards. ' : ''}${plan.obstaclesWorld.length ? 'Grey: furniture and fixed obstacles. ' : ''}The building is ${(bx1 - bx0).toFixed(1)} m by ${(by1 - by0).toFixed(1)} m.` });
}

/** The people out of the building against time, usually and in the worst case. */
function emptying(doc: PdfDoc, result: SimulationResult): void {
  const all = result.curves?.series.find((c) => c.id === 'all');
  if (!all || !Number.isFinite(result.p95) || !(all.meanTotal > 0)) return;
  const binS = result.curves!.binS;
  const everyone = result.remaining + result.casualties === 0;
  doc.figure(`Chart: people out of the building against time. Usually all who get out are out after ${Math.round(result.p50)} s, in the worst case after ${Math.round(result.p95)} s.`, 180, (g) => {
    const { X, Y } = axes(g, { xMax: result.p95 * 1.05, yMax: all.meanTotal, xLabel: 'seconds since the alarm', yLabel: 'people out' });
    const path = (a: ArrayLike<number>, end: number): [number, number][] => {
      const pts: [number, number][] = [[X(0), Y(0)]];
      let last = 0;
      for (let b = 0; (b + 1) * binS < end; b++) { last = a[b] ?? last; pts.push([X((b + 1) * binS), Y(last)]); }
      pts.push([X(end), Y(everyone ? all.meanTotal : last)]);
      return pts;
    };
    const usual = path(all.p50, result.p50);
    g.poly([...usual, [X(result.p50), Y(0)]], { fill: [0.87, 0.95, 0.9] });
    g.line(X(0), Y(0), X(result.p95 * 1.05), Y(0), { width: 0.8 });
    g.poly(path(all.p05, result.p95), { stroke: CAUTION, width: 1.1, close: false, join: 1, dash: [3, 2] });
    g.poly(usual, { stroke: PASS, width: 1.5, close: false, join: 1 });
  }, { caption: 'Green: the usual run. Dashed: the worst case.' });
}

/** Names with a bar and a value each. */
function bars(doc: PdfDoc, title: string, rows: { name: string; share: number; value: string; note?: string; color?: Rgb }[]): void {
  if (!rows.length) return;
  doc.heading(2, title, { keep: rows.length * 25 });
  doc.figure(`Bars. ${rows.map((r) => `${r.name}: ${r.value}${r.note ? `, ${r.note}` : ''}`).join('; ')}.`, rows.length * 25 + 2, (g) => {
    const L = 0, W = g.width;
    rows.forEach((r, k) => {
      const y = k * 25;
      g.text(L, y + 9, r.name, { size: 8.5, font: 'semi' });
      g.text(W, y + 9, r.note ? `${r.value} (${r.note})` : r.value, { size: 8.5, align: 'right' });
      g.rect(L, y + 13, W, 5, { fill: [0.91, 0.93, 0.95] });
      g.rect(L, y + 13, Math.max(0.8, Math.min(1, r.share) * W), 5, { fill: r.color ?? SOFT });
    });
  });
}

export async function buildPdfReport(input: PdfReportInput, fonts: Record<'sans' | 'semi' | 'bold' | 'mono', Font>): Promise<Uint8Array> {
  const { plan, scenario, result, measures: m, passages, signoff, now, title } = input;
  const total = result.totalPeople ?? 0;
  const runs = Math.max(1, result.runs);
  const time = (s: number) => (plan ? clock(s) : Number.isFinite(s) ? `${(s / 3600).toFixed(1)} h` : '—');
  const planFile = plan ? planFileText(plan) : undefined;
  const integrity = plan && planFile ? integrityOf(planFile, plan, reportSummary(result), result) : undefined;
  const fingerprint = plan ? planHash(plan) : undefined;
  const made = `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const kind = plan ? 'Evacuation report' : 'Regional evacuation report';
  const doc = new PdfDoc(fonts, {
    title: `${title}: ${kind}`, subject: `${kind} made with ${APP.name}`, lang: 'en-IN', creator: APP.name, now,
    header: `${title}, ${kind.toLowerCase()}`, footer: `${APP.name}, ${made}${fingerprint ? `, plan ${fingerprint}` : ''}`,
  });

  // ---- the answer ----
  doc.heading(1, title);
  doc.para(kind, { color: SOFT, after: 14 });
  const left = (plan ? result.remaining : 0) + result.casualties, away = plan ? 0 : result.remaining / runs;
  const bad = (text: string): Inline => [{ text, font: 'semi', color: DANGER }];
  const rows: Inline[][] = [
    [plan ? 'The last person is usually out after' : '95 of 100 people who get away are usually safe after', [{ text: time(result.p50), font: 'bold' }]],
    ['Worst case', [{ text: time(result.p95), font: 'bold' }]],
    [plan ? 'People' : 'People who have to leave home', plan ? total.toLocaleString('en-IN') : roundPeople(result.mapStats?.mustLeave ?? total)],
    [plan ? 'People who do not get out' : 'Set off too late, and are caught', left === 0 ? '0' : bad(plan ? heads(left / runs) : roundPeople(left / runs))],
    ...(away >= 1 ? [['Cut off, or still on the road after 72 hours', bad(roundPeople(away))]] : []),
    ...(m?.targetS ? [['Target', m.worstS > m.targetS ? bad(`${clock(m.targetS)}, missed by ${clock(m.worstS - m.targetS)} in the worst case`) : `${clock(m.targetS)}, met`]] : []),
    ...(m?.assemblyS !== undefined ? [['Everyone at the assembly point after', clock(m.assemblyS)]] : []),
    ...(result.conservationPass ? [] : [['Head count', bad('does not add up: do not use this result')]]),
  ];
  doc.table([{ title: SECTIONS.result, share: 4 }, { title: 'Value', share: 4 }], rows, { rowHeaders: true, size: 10.5 });
  if (plan) emptying(doc, result);
  doc.heading(2, 'Sign-off');
  doc.table([{ title: 'Role', share: 2 }, { title: 'Name', share: 3 }, { title: 'Signature and date', share: 3 }], [
    ['Prepared by', signoff.preparedBy || ' ', ' '], ['Checked by', signoff.checkedBy || ' ', ' '], ['Approved by', signoff.approvedBy || ' ', ' '],
  ], { rowHeaders: true, size: 10 });

  if (passages.length) {
    doc.heading(1, SECTIONS.insights, { newPage: true });
    for (const p of passages) { doc.heading(2, p.heading); doc.para(p.text); }
    doc.para(`Written on the device by ${WRITER.name}, a small language model. It can be wrong; the measurements are the result.`, { size: 8, color: SOFT });
  }

  if (plan) {
    drawPlan(doc, plan);
  }

  // ---- measurements ----
  doc.heading(1, SECTIONS.measures, { keep: 140 });
  if (m) {
    if (m.notOut > 0) {
      doc.heading(2, 'People who do not get out');
      doc.table([{ title: 'Reason', share: 5 }, { title: 'People', share: 2, align: 'right' }], [['No way out', heads(m.noWayOut)], ['Overcome by smoke or heat', heads(m.overcome)], ['Still on the way when the run ended', heads(m.unfinished)]], { rowHeaders: true });
      if (m.cutOffAreas.length) doc.para(`Cannot reach an exit: ${m.cutOffAreas.map((a) => a.name).join(', ')}.`);
    }
    if (m.split) {
      const all = Math.max(1, m.split.react + m.split.walk + m.split.wait);
      bars(doc, "An average person's time", [
        { name: 'Setting off', share: m.split.react / all, value: clock(m.split.react) },
        { name: 'Walking', share: m.split.walk / all, value: clock(m.split.walk), color: PASS },
        { name: 'Queueing', share: m.split.wait / all, value: clock(m.split.wait), color: CAUTION },
      ]);
    }
    doc.heading(2, 'Exits');
    doc.table([{ title: 'Exit', share: 5 }, { title: 'Width', share: 2, align: 'right' }, { title: 'People', share: 2, align: 'right' }, { title: 'Share', share: 2, align: 'right' }, { title: 'Average wait', share: 2.4, align: 'right' }, { title: 'Can pass', share: 2.6, align: 'right' }],
      m.exits.map((e) => [`${e.name} (${e.where})${e.blocked ? ', blocked' : e.tooNarrow ? `, under ${ACCESS.wheelchairClearWidthM} m: too narrow for a wheelchair` : ''}`, `${e.widthM.toFixed(2)} m`, heads(e.people), pct(e.share), clock(e.waitS), `${e.perS.toFixed(1)} a second`]), { rowHeaders: true });
    bars(doc, 'Where people waited', m.queues.map((q) => ({ name: cap(q.name), share: q.share, value: `${pct(q.share)} of all waiting`, note: q.queued ? `${heads(q.queued)} people in the queue` : undefined, color: CAUTION })));
    const end = Math.max(1, m.usualS);
    const people = (n: number) => `${heads(n)} ${Math.round(n) === 1 ? 'person' : 'people'}`;
    if (m.areas.length > 1) bars(doc, 'Last person out, by area', m.areas.slice(0, 24).map((a) => ({ name: a.name, share: a.lastS / end, value: clock(a.lastS), note: people(a.people) })));
    if (m.kinds.length > 1) bars(doc, 'Last person out, by kind', m.kinds.map((a) => ({ name: a.name, share: a.lastS / end, value: clock(a.lastS), note: people(a.people) })));
    if (m.fire) {
      doc.heading(2, 'Smoke');
      if (m.fire.length) doc.table([{ title: 'Room', share: 4 }, { title: 'Smoke at head height', share: 3, align: 'right' }, { title: 'Last person out', share: 3, align: 'right' }], m.fire.map((r) => [r.room, clock(r.smokeS), r.lastS > r.smokeS ? bad(clock(r.lastS)) : clock(r.lastS)]), { rowHeaders: true });
      else doc.para('Smoke does not come down to head height in any room.');
    }
    doc.heading(2, 'Other figures');
    doc.table([{ title: 'Measured', share: 5 }, { title: 'Value', share: 3 }], [
      ['Floor area', `${Math.round(m.floorM2).toLocaleString('en-IN')} m²`],
      ['Longest walk to an exit', `${Math.round(m.farthestWalkM)} m`],
      ...(Number.isFinite(m.doorsOnlyS) ? [['If people only had to pass the doors', clock(m.doorsOnlyS)]] : []),
      ...(Number.isFinite(m.densest) ? [['Tightest crowd', `${m.densest.toFixed(1)} people per m²`]] : []),
      [`People packed tighter than ${PACKED_AT} per m²`, heads(m.packed)],
      ...m.depends.map((d) => [`Cut off if ${d.name} is blocked`, `${heads(d.people)} people`]),
    ], { rowHeaders: true });
  }
  const ms = result.mapStats;
  if (ms) {
    const leave = ms.mustLeave ?? (result.totalPeople ?? 0) + ms.unreachablePopulation, near = ms.localSafe ?? 0;
    const fate: [string, number, boolean][] = [['Reach safety by road', result.evacuated / runs - near, false], ['Find a sound building near home', near, false], ['Stay at home although it is not safe', ms.stayed ?? 0, true], ['Set off too late, and are caught', result.casualties / runs, true], ['Cut off, every road blocked', ms.cutOff ?? 0, true], ['No open road from the start', ms.unreachablePopulation, true], ['Still on the road after 72 hours, when the simulation stops', ms.unfinished ?? 0, true]];
    doc.heading(2, `What becomes of the ${roundPeople(leave)} people who have to leave home`);
    doc.table([{ title: 'They', share: 5 }, { title: 'People', share: 2, align: 'right' }], fate.filter(([, v]) => v >= 1).map(([name, v, wrong]) => [name, wrong ? bad(roundPeople(v)) : roundPeople(v)]), { rowHeaders: true });
    if ((ms.plannedOverflow ?? 0) >= 1 || (ms.farFromShelter ?? 0) >= 1) doc.para(`${[...((ms.plannedOverflow ?? 0) >= 1 ? [`${roundPeople(ms.plannedOverflow!)} of those who reach safety find every shelter full`] : []), ...((ms.farFromShelter ?? 0) >= 1 ? [`${roundPeople(ms.farFromShelter!)} have to drive more than four hours to a free place`] : [])].join(', and ')}.`);
    doc.para('People who are hurt by the disaster itself, such as in a collapsing house, are not counted.');
    const used = ms.shelterLoads.filter((x) => x.load > 0).sort((a, b) => b.load - a.load).slice(0, 15);
    if (used.length) {
      doc.heading(2, 'Shelters used');
      doc.table([{ title: 'Shelter', share: 5 }, { title: 'People', share: 2, align: 'right' }, { title: 'Room for', share: 2, align: 'right' }], used.map((x) => [x.name, roundPeople(x.load), roundPeople(x.capacity)]), { rowHeaders: true });
    }
    bars(doc, 'Busiest roads (one journey uses several, so these add up to more than 100%)', ms.edgeFlowShare.slice(0, 8).map((e) => ({ name: e.label.charAt(0).toUpperCase() + e.label.slice(1), share: e.share, value: pct(e.share) })));
  }

  if (input.tried?.length) {
    doc.heading(2, 'What would change it');
    doc.para(plan ? 'The same people again, with one thing changed at a time.' : 'The same disaster again, with one thing changed at a time.');
    const lost = (v: number) => (plan ? heads(v) : roundPeople(v));
    doc.table([{ title: 'Changed', share: 6 }, { title: plan ? 'Last person out' : '95 of 100 safe', share: 3, align: 'right' }, { title: plan ? 'Do not get out' : 'Still in danger', share: 3, align: 'right' }],
      [['Nothing', time(result.p50), lost(input.tried[0]!.lostBefore)], ...input.tried.map((e): Inline[] => [e.label, time(e.afterS), e.lostAfter > e.lostBefore + 0.5 ? bad(lost(e.lostAfter)) : lost(e.lostAfter)])], { rowHeaders: true });
  }

  // ---- how ----
  doc.heading(1, SECTIONS.method, { newPage: true });
  if (plan) {
    doc.para(`The evacuation was simulated ${result.runs} times on the device, person by person, with people standing in different places and reacting and walking at different speeds each time. The usual time is the middle one of those runs. The worst case is the time that only one run in twenty exceeds.`);
    doc.heading(2, 'What was assumed');
    const exits = exitLabels(plan);
    doc.list([
      `The alarm sounds at ${plan.alarmTimeSeconds} s. Response: ${RESPONSE[plan.response ?? 'typical'] ?? plan.response}. ${plan.response === 'asleep' ? `A room usually starts to leave after about ${roomReactionS('asleep', 20).toFixed(0)} s, some much later.` : `People in a 20 m² room start after about ${roomReactionS(plan.response, 20).toFixed(0)} s and in a 400 m² room after about ${roomReactionS(plan.response, 400).toFixed(0)} s, each a little differently.`}${plan.hazards.length ? ` Those beside a danger start up to ${PRE_MOVEMENT.hazardLeadS} s sooner.` : ''} These times follow recorded evacuations of schools, cinemas, shops and hotels; they were not measured in this building.`,
      `Walking speed on average: adults ${WALKING_SPEED.adultMean} m/s, children ${WALKING_SPEED.childMean} m/s, older adults ${WALKING_SPEED.elderlyMean} m/s, wheelchair users ${WALKING_SPEED.wheelchairMean} m/s.`,
      `A door passes at most ${DOOR.specificFlowDefault} people a second for each metre of width, with ${DOOR.boundaryLayerPerSide} m on each side not used (SFPE Handbook).`,
      ...(plan.doors.filter((d) => d.isExit).length > 1 ? [{
        all: 'Everybody knows every exit.',
        regular: `People use the building: about ${Math.round(100 * KNOWLEDGE.onlyEverydayShare.regular)} in 100 think only of the door they come in by.`,
        visitors: `People are visitors: about ${Math.round(100 * KNOWLEDGE.onlyEverydayShare.visitors)} in 100 go back to the door they came in by.`,
      }[exitKnowledgeOf(plan)]] : []),
      'Each person takes the exit they expect to be quickest, of those they know, and may change when they see a queue. They learn of a fire or a blocked exit when they see it or are told.',
      ...plan.hazards.map((h) => `${h.kind === 'fire_origin' ? 'A fire starts' : h.kind === 'blocked_exit' ? `${exits[h.doorId ?? ''] ?? 'An exit'} is blocked` : 'An area is closed'} at ${h.activeAtSeconds} s.`),
      ...(plan.zones?.length ? [`${plan.zones.length === 1 ? 'One area' : `${plan.zones.length} areas`} where people move more slowly, such as stairs.`] : []),
    ]);
    doc.heading(2, 'What it does not know');
    doc.list([
      'It has not been compared with a drill in this building. Time a real drill and compare.',
      'It cannot certify that a building is safe. For that, ask a qualified fire safety professional.',
      ...(plan.scanInfo ? ['The plan comes from a scan. Check one wall with a tape.'] : []),
    ]);
    doc.heading(2, 'Checks on the simulation');
    const met = VV.cases.filter((c) => c.met).length;
    doc.para(`The simulation is compared with ${VV.cases.length} cases whose answer is known; it meets ${met}. The cases are listed in VALIDATION.md, with the code of the app.`);
  } else {
    doc.para(`The evacuation of the area was simulated ${result.runs} times on the device. The usual time is the middle one of those runs. The worst case is the time that only one run in twenty exceeds.`);
    if (scenario) doc.para('Where people live comes from the Census of India 2011, spread evenly over each district. Heights, roads and rivers come from NOAA ETOPO1 and Natural Earth. The shelters are assumed.');
    if (scenario && LEAVES[scenario.disasterKind] < 1) doc.para(`Not everybody who should leave does. Surveys after real disasters in the region found that about ${Math.round(100 * LEAVES[scenario.disasterKind])} in 100 did, and that is the share used here.`);
    doc.para('This is a model for planning and teaching, not a forecast. Follow the instructions of the local authorities.');
  }

  // ---- the record ----
  doc.heading(1, SECTIONS.record);
  if (plan) doc.para('“Verify a report” under Plans compares a saved data file of this report with these checksums.');
  const man = result.manifest;
  doc.table([{ title: 'Item', share: 3 }, { title: 'Value', share: 6 }], [
    ['App', `${APP.name}, ${plan ? APP.modelVersion.replace(/^[^(]*\(|\)$/g, '') : 'regional model'}`], ['Seed', String(input.seed)], ['Runs', String(result.runs)],
    ...(fingerprint ? [['Plan fingerprint', fingerprint]] : []),
    ...(integrity ? [['Plan checksum', integrity.planChecksum], ['Figures checksum', integrity.summaryChecksum]] : []),
    ...(man ? [['Constants', man.constantsHash], ['Computed on', man.device]] : []),
    ['Made', made],
  ], { rowHeaders: true });
  if (plan?.scanInfo) {
    doc.heading(1, SECTIONS.scan);
    doc.table([{ title: 'Item', share: 3 }, { title: 'Value', share: 6 }], scanQualityRows(plan.scanInfo).map((r) => [r.label, r.warn ? [{ text: r.value, font: 'semi', color: CAUTION }] : r.value]), { rowHeaders: true });
  }
  return doc.finish();
}
