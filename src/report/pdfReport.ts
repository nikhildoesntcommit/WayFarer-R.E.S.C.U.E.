/**
 * REP-01. The report as a PDF, made on the device without the print dialog. Each section can be left out (R6). Every
 * figure in it comes from the same result, analysis and checksums as the screen and the JSON copy; a section that has
 * nothing to say for this project says so rather than disappearing.
 */
import { describeEvidence } from '../ai/evidence';
import { situationSummary } from '../ai/summary';
import { exitLabels } from '../ai/rules';
import type { BuildingAnalysis, Indicator } from '../analysis/analyse';
import { ACCESS, APP, DOOR, PRE_MOVEMENT, RESPONSE_PRESETS, WALKING_SPEED } from '../constants';
import VV from '../engine/vv/summary.json';
import { planFileText } from '../model/load';
import { scanQualityRows } from '../scan/scanInfo';
import type { Finding, MapScenario, Plan, SimulationResult } from '../types';
import { planHash } from '../uq/manifest';
import { sensitivity } from '../uq/sensitivity';
import { trialTable } from '../uq/table';
import { peopleSources } from '../utils/sources';
import { reportSummary, type ReportModel } from './generator';
import { integrityOf } from './integrity';
import { CAUTION, DANGER, FAINT, INK, PASS, PdfDoc, RULE, SOFT, type Graphics, type Inline, type Rgb } from './pdf/document';
import type { Font } from './pdf/font';
import type { Outcome } from '../insights/experiments';
import type { InsightReport } from '../insights/useInsights';
import { WRITER } from '../insights/write';
import { byEffect, effectOf } from './TriedChart';

export const REPORT_SECTIONS = {
  cover: 'Cover and sign-off',
  summary: 'Summary for decision-makers',
  insights: 'What to do',
  plan: 'The plan',
  scenario: 'Scenario and assumptions',
  method: 'Method',
  results: 'Results',
  findings: 'Findings',
  checks: 'Checks against stated targets',
  rset: 'Escape time and fire margin (RSET and ASET)',
  sensitivity: 'Sensitivity and uncertainty',
  limitations: 'Limitations',
  validation: 'Validation summary',
  manifest: 'Manifest and checksums',
  appendix: 'Appendices',
} as const;
export type ReportSection = keyof typeof REPORT_SECTIONS;
export const ALL_SECTIONS = Object.keys(REPORT_SECTIONS) as ReportSection[];

export interface PdfReportInput {
  plan: Plan | null;
  scenario: MapScenario | null;
  result: SimulationResult;
  findings: Finding[];
  analysis: BuildingAnalysis | null;
  model: ReportModel;
  /** null: the app has not finished trying changes yet */
  insights?: InsightReport | null;
  signoff: { preparedBy: string; checkedBy: string; approvedBy: string };
  now: Date;
  sections?: ReportSection[];
}

const sec = (v: number): string => (!Number.isFinite(v) ? 'never' : v < 90 ? `${Math.round(v)} s` : `${(v / 60).toFixed(1)} min (${Math.round(v)} s)`);
/** The second colour of the chart of changes: told from the green by people who are colour-blind too. */
const LONGER: Rgb = [0.604, 0.204, 0.071];
const pct = (v: number): string => `${Math.round(v * 100)} %`;
const STATE: Record<Indicator['state'], { word: string; color: Rgb }> = {
  ok: { word: 'Good', color: PASS },
  attention: { word: 'Needs attention', color: CAUTION },
  serious: { word: 'Serious', color: DANGER },
  'not-assessed': { word: 'Not assessed', color: FAINT },
};
const SEVERITY: Record<Finding['severity'], Rgb> = { critical: DANGER, warning: CAUTION, note: SOFT };
const RESPONSE: Record<string, string> = { immediate: 'at once (everyone already knows to leave)', drilled: 'drilled (people know the routine)', typical: 'typical', slow: 'slow (people are unsure or reluctant)' };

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
        const label = `${exits[d.id]} · ${d.widthM.toFixed(2)} m${blocked ? ' (blocked)' : ''}`;
        const style = { size: 6.5, font: 'semi' as const, color: blocked ? DANGER : PASS };
        if (vertical) g.text(mx + (mx < cx ? -5 : 10), my, label, { ...style, up: true, align: 'center' });
        else g.text(mx, my + (my < cy ? -5 : 11), label, { ...style, align: 'center' });
      }
    }
    for (const c of plan.clusters) {
      const cx = c.polygonWorld.reduce((a, p) => a + p.x, 0) / c.polygonWorld.length;
      const cy = c.polygonWorld.reduce((a, p) => a + p.y, 0) / c.polygonWorld.length;
      const [x, y] = P(cx, cy);
      g.text(x, y + 2, `${c.label} · ${c.people}`, { align: 'center', size: 6.5, font: 'mono' });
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

function clearanceCurve(doc: PdfDoc, result: SimulationResult): void {
  const all = result.curves?.series.find((c) => c.id === 'all');
  if (!all) return;
  const bins = all.mean.length;
  const tMax = bins * result.curves!.binS;
  let last = bins;
  while (last > 2 && all.p05[last - 2]! >= all.meanTotal - 1e-6 && all.p95[last - 2]! >= all.meanTotal - 1e-6) last--;
  const xMax = Math.min(tMax, (last + 2) * result.curves!.binS);
  const yMax = Math.max(1, all.meanTotal);
  const t50 = result.p50;
  doc.figure(`Chart: people out of the building against time. The mean curve rises to ${Math.round(all.meanTotal)} people; half the trials have everyone out by ${Math.round(t50)} s and 95 % by ${Math.round(result.p95)} s. A band shows the spread from the 5th to the 95th percentile of trials.`, 190, (g) => {
    const { X, Y } = axes(g, { xMax, yMax, xLabel: 'time since the alarm (s)', yLabel: 'people out' });
    const binS = result.curves!.binS;
    const n = Math.min(bins, Math.ceil(xMax / binS));
    const band: [number, number][] = [];
    for (let b = 0; b < n; b++) band.push([X((b + 1) * binS), Y(all.p95[b]!)]);
    for (let b = n - 1; b >= 0; b--) band.push([X((b + 1) * binS), Y(all.p05[b]!)]);
    g.poly(band, { fill: [0.86, 0.88, 0.92] });
    const line: [number, number][] = [[X(0), Y(0)]];
    for (let b = 0; b < n; b++) line.push([X((b + 1) * binS), Y(all.mean[b]!)]);
    g.poly(line, { stroke: INK, width: 1.2, close: false, join: 1 });
    for (const [v, label] of [[result.p50, 'P50'], [result.p95, 'P95']] as const) {
      if (v > xMax) continue;
      g.line(X(v), Y(yMax), X(v), Y(0), { color: CAUTION, width: 0.6, dash: [2, 2] });
      g.text(X(v) + 2, Y(yMax) + 8, `${label} ${Math.round(v)} s`, { size: 6.5, color: CAUTION, font: 'semi' });
    }
  }, { caption: `People out against time: mean of ${result.runs} trials (line) and the 5th to 95th percentile across trials (band).` });
}

function histogram(doc: PdfDoc, result: SimulationResult): void {
  const t = Array.from(result.exitTimes).filter(Number.isFinite); // the last person out, one value per trial
  if (t.length < 5) return;
  const max = Math.max(...t);
  const min = Math.min(...t);
  const step = niceStep(Math.max(1, max - min), 14);
  const lo = Math.floor(min / step) * step;
  const counts = new Array<number>(Math.floor((max - lo) / step) + 1).fill(0);
  for (const v of t) counts[Math.floor((v - lo) / step)]!++;
  const yMax = Math.max(...counts);
  doc.figure(`Histogram of the time the last person was out in each of ${t.length} trials, from ${Math.round(min)} s to ${Math.round(max)} s; median ${Math.round(result.p50)} s, 95th percentile ${Math.round(result.p95)} s.`, 150, (g) => {
    const xMax = lo + (counts.length + 1) * step;
    const { X, Y } = axes(g, { xMax, yMax, xLabel: 'last person out (s)', yLabel: 'trials' });
    counts.forEach((c, k) => { if (c) g.rect(X(lo + k * step) + 0.5, Y(c), X(lo + (k + 1) * step) - X(lo + k * step) - 1, Y(0) - Y(c), { fill: SOFT }); });
    for (const [v, label] of [[result.p50, 'P50'], [result.p95, 'P95']] as const) {
      g.line(X(v), Y(yMax), X(v), Y(0), { color: CAUTION, width: 0.6, dash: [2, 2] });
      g.text(X(v) + 2, Y(yMax) + 8, label, { size: 6.5, color: CAUTION, font: 'semi' });
    }
  }, { caption: 'How long the whole evacuation took, trial by trial. The spread is the honest range of the answer, not error.' });
}

/** What each change did: to the left of the line sooner, to the right longer. */
function triedChart(doc: PdfDoc, outcomes: Outcome[]): void {
  if (!outcomes.length) return;
  const rows = byEffect(outcomes);
  const size = (o: Outcome) => (o.sure ? o.deltaS : 0);
  const down = Math.max(0, ...rows.map((o) => -size(o))), up = Math.max(0, ...rows.map(size));
  doc.heading(2, 'What was tried');
  doc.figure(`Bar chart of the changes tried. ${rows.map((o) => `${o.label}: ${effectOf(o)}`).join('; ')}.`, rows.length * 17 + 6, (g) => {
    const L = 190, R = 100;
    const W = g.width - L - R;
    const X = (v: number) => L + ((v + down) / Math.max(1, down + up)) * W;
    rows.forEach((o, k) => {
      const y = 4 + k * 17, v = size(o);
      g.text(L - 8, y + 9, o.label, { align: 'right', size: 7.5 });
      if (v) g.rect(Math.min(X(0), X(v)), y + 2, Math.abs(X(v) - X(0)), 9, { fill: v < 0 ? PASS : LONGER });
      g.text(g.width - R + 8, y + 9, effectOf(o), { size: 7.5, color: v ? INK : SOFT });
    });
    g.line(X(0), 2, X(0), g.height - 2, { width: 0.6, color: SOFT });
  }, { caption: 'How much sooner or later the last person gets out with each change, with the same people each time.' });
}

export async function buildPdfReport(input: PdfReportInput, fonts: Record<'sans' | 'semi' | 'bold' | 'mono', Font>): Promise<Uint8Array> {
  const { plan, scenario, result, findings, analysis, model, signoff, now } = input;
  const want = new Set(input.sections ?? ALL_SECTIONS);
  const isMap = !!result.mapStats;
  const total = result.totalPeople ?? 0;
  const exits = exitLabels(plan);
  const planFile = plan ? planFileText(plan) : undefined;
  const integrity = plan && planFile ? integrityOf(planFile, plan, reportSummary(result), result) : undefined;
  const fingerprint = plan ? planHash(plan) : undefined;
  const generated = `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  const doc = new PdfDoc(fonts, {
    title: `${model.title}: ${model.subtitle}`,
    subject: `${model.subtitle} made with ${APP.name} ${APP.version}`,
    lang: 'en-IN',
    creator: `${APP.name} ${APP.version}`,
    now,
    header: `${model.title} · ${model.subtitle}`,
    footer: `${APP.name} ${APP.version} · seed ${model.footer.seed} · ${result.runs} trials${fingerprint ? ` · plan ${fingerprint}` : ''} · ${generated}`,
  });
  let first = true;
  const section = (id: ReportSection, title: string = REPORT_SECTIONS[id]) => {
    doc.heading(1, title, { newPage: !first });
    first = false;
  };
  const summary = situationSummary(result, findings, plan, scenario);

  if (want.has('cover')) {
    doc.space(90);
    doc.para(model.subtitle.toUpperCase(), { size: 9, font: 'semi', color: SOFT, tag: 'P' });
    doc.heading(1, model.title, { bookmark: true });
    doc.para(summary.headline, { size: 12, after: 18 });
    doc.table([{ title: 'Item', share: 2 }, { title: 'Value', share: 5 }], [
      ['Prepared with', `${APP.name} ${APP.version}`],
      ['Generated', generated],
      ['People modelled', total.toLocaleString('en-IN')],
      ['Trials', `${result.runs} (seed ${model.footer.seed})`],
      ...(fingerprint ? [['Plan fingerprint', fingerprint]] : []),
    ], { rowHeaders: true, size: 9 });
    doc.space(16);
    doc.heading(2, 'Sign-off');
    doc.table([{ title: 'Role', share: 2 }, { title: 'Name', share: 3 }, { title: 'Signature and date', share: 3 }], [
      ['Prepared by', signoff.preparedBy || ' ', ' '],
      ['Checked by', signoff.checkedBy || ' ', ' '],
      ['Approved by', signoff.approvedBy || ' ', ' '],
    ], { rowHeaders: true, size: 10 });
    doc.space(10);
    first = false;
  }

  if (want.has('summary')) {
    section('summary');
    doc.para(summary.headline, { size: 11, font: 'semi' });
    if (summary.points.length) doc.list(summary.points);
    const inds = model.indicators;
    if (inds.length) {
      doc.heading(2, 'Indicators');
      doc.table([{ title: 'Question', share: 3 }, { title: 'Answer', share: 3 }, { title: 'State', share: 2 }, { title: 'What it rests on', share: 6 }],
        inds.map((i) => [i.title, i.headline, [{ text: STATE[i.state].word, font: 'semi', color: STATE[i.state].color }], i.basis]), { rowHeaders: true });
    }
    const advice = input.insights?.insights.slice(0, 3) ?? [];
    const top = findings.filter((f) => f.severity !== 'note').slice(0, 3);
    doc.heading(2, 'What to do first');
    if (advice.length) doc.list(advice.map((i) => [{ text: `${i.title}. `, font: 'semi' }, { text: i.points.todo }]), { numbered: true });
    else if (top.length === 0) doc.para(findings.length ? 'Nothing was graded as a warning; the notes in Findings are worth reading.' : 'No rule was triggered.');
    else doc.list(top.map((f) => [{ text: `${f.message} `, font: 'sans' }, { text: f.recommendation, font: 'semi' }]), { numbered: true });
  }

  if (want.has('insights') && !isMap) {
    section('insights');
    const r = input.insights;
    if (!r) doc.para('The app was still trying changes on this building when this file was made. Wait until the advice is on the screen and download it again.');
    else {
      doc.para(r.headline, { size: 11, font: 'semi' });
      for (const i of r.insights) {
        doc.callout(i.title, [i.text, ...(i.points.todo ? [[{ text: i.points.todo, font: 'semi' as const }]] : [])], { color: i.tone === 'danger' ? DANGER : i.tone === 'change' ? PASS : SOFT });
      }
      const written = r.insights.filter((i) => i.byModel).length;
      if (written) doc.para(`${WRITER.name}, a small language model running on the device, worded ${written} of these ${r.insights.length}. The app checked every figure.`, { size: 8, color: SOFT });
      triedChart(doc, r.outcomes);
    }
  }

  if (want.has('plan') && plan && !isMap) {
    section('plan');
    drawPlan(doc, plan);
    const ex = plan.doors.filter((d) => d.isExit);
    doc.heading(2, 'Exits');
    doc.table([{ title: 'Exit', share: 2 }, { title: 'Width', share: 2, align: 'right' }, { title: 'Usable width', share: 2, align: 'right' }, { title: 'Handbook capacity', share: 3, align: 'right' }],
      ex.map((d) => {
        const usable = Math.max(0, d.widthM - 2 * DOOR.boundaryLayerPerSide);
        return [exits[d.id] ?? d.id, `${d.widthM.toFixed(2)} m`, `${usable.toFixed(2)} m`, `${(usable * DOOR.specificFlowDefault).toFixed(2)} people/s`];
      }), { rowHeaders: true });
    doc.heading(2, 'People');
    const src = peopleSources(plan);
    doc.table([{ title: 'Area', share: 4 }, { title: 'People', share: 2, align: 'right' }, { title: 'Children', share: 2, align: 'right' }, { title: 'Older adults', share: 2, align: 'right' }, { title: 'Wheelchair users', share: 2, align: 'right' }],
      plan.clusters.map((c) => [src.find((x) => x.id === c.id)?.label ?? c.label, String(c.people), pct(c.groupMix.child), pct(c.groupMix.elderly), pct(c.groupMix.wheelchair)]), { rowHeaders: true });
  }

  if (want.has('scenario')) {
    section('scenario');
    if (isMap) doc.para(`Regional scenario: ${model.title}.`);
    if (plan) {
      const items: Inline[] = [
        `${total.toLocaleString('en-IN')} people in ${plan.clusters.length} areas, placed at random inside their areas in every trial.`,
        `Alarm at ${plan.alarmTimeSeconds} s. Response: ${RESPONSE[plan.response ?? 'typical'] ?? plan.response}. Each room starts to move after a lognormal delay with a median of ${RESPONSE_PRESETS[plan.response ?? 'typical'].median} s, and each person in it after a further ${PRE_MOVEMENT.personMedian} s (median); both are cut at their 99th percentile.`,
        `Walking speeds on the level: adults ${WALKING_SPEED.adultMean} m/s, children ${WALKING_SPEED.childMean} m/s, older adults ${WALKING_SPEED.elderlyMean} m/s, wheelchair users ${WALKING_SPEED.wheelchairMean} m/s on average, varying from person to person.`,
        `Doors pass at most ${DOOR.specificFlowDefault} people per second per metre of usable width (SFPE), after ${DOOR.boundaryLayerPerSide} m is kept clear on each side.`,
        ...(plan.hazards.length ? plan.hazards.map((h) => `${h.kind === 'fire_origin' ? 'A fire starts' : h.kind === 'blocked_exit' ? `${exits[h.doorId ?? ''] ?? 'An exit'} is blocked` : 'An area is closed'} at ${h.activeAtSeconds} s.`) : ['No fire, blocked exit or closed area was marked.']),
        ...(plan.zones?.length ? [`${plan.zones.length} areas where people move more slowly (stairs, ramps, seating, rough ground).`] : []),
        ...(plan.targetTimeS ? [`Target time to evacuate: ${sec(plan.targetTimeS)}${plan.targetSource ? ` (${plan.targetSource})` : ''}.`] : []),
        ...(plan.assemblyAreas?.length ? [`${plan.assemblyAreas.length} assembly areas outside.`] : []),
      ];
      doc.list(items);
    }
  }

  if (want.has('method')) {
    section('method');
    doc.para(`Each trial is a full evacuation of individual people, run on this device. ${APP.modelVersion}.`);
    doc.list([
      'Routes: every point of the floor gets its walking time to the nearest usable exit by a fast-marching solution of the eikonal equation on a 0.25 m grid around the real walls; people follow it and may change exit when they see a queue.',
      'Movement: the collision-free speed model (Tordeux, Chraibi and Seyfried 2016). Nobody walks faster than the gap to the person ahead allows; people steer away from neighbours and walls; walls cannot be crossed.',
      'Doors: flow through every opening is capped at its handbook capacity.',
      `Trials: ${result.runs} trials${result.convergence ? ` (stopped when the 95th percentile was known to within ${Math.round(result.convergence.targetRel * 100)} %: ${result.convergence.converged ? 'reached' : 'not reached'})` : ''}. Starting places, reaction times, speeds and choices are drawn afresh in each; the seed makes the run repeatable.`,
      'Statistics: the median (P50) and the 95th percentile (P95) of the time the last person is out, each with a bootstrap 95 % confidence interval.',
      `A conservation check after every run: people out, casualties and people still inside add up to the people who started (${result.conservationPass ? 'passed' : 'FAILED'}).`,
    ]);
  }

  if (want.has('results')) {
    section('results');
    doc.table([{ title: 'Quantity', share: 5 }, { title: 'Value', share: 6 }], model.rows.map((r) => [r.label, r.value]), { rowHeaders: true });
    if (!isMap) { clearanceCurve(doc, result); histogram(doc, result); }
    if (model.exits.length) {
      doc.heading(2, 'Exits');
      doc.table([{ title: 'Exit', share: 3 }, { title: 'Share of crowd', share: 2, align: 'right' }, { title: 'People per trial', share: 2, align: 'right' }, { title: 'Mean queue', share: 2, align: 'right' }], model.exits.map((e) => [e.name, e.share, e.load, e.queue]), { rowHeaders: true });
    }
    if (result.byKind?.length) {
      doc.heading(2, 'By kind of person');
      doc.table([{ title: 'Kind', share: 3 }, { title: 'People', share: 2, align: 'right' }, { title: 'Mean time out', share: 2, align: 'right' }, { title: 'Reacting', share: 2, align: 'right' }, { title: 'Walking', share: 2, align: 'right' }, { title: 'Held up', share: 2, align: 'right' }],
        result.byKind.map((k) => [k.kind, k.people.toFixed(0), sec(k.meanTime), sec(k.react), sec(k.free), sec(k.delayed)]), { rowHeaders: true });
    }
  }

  if (want.has('findings')) {
    section('findings');
    if (findings.length === 0) doc.para('No rule was triggered.');
    findings.forEach((f, i) => {
      const ev = describeEvidence(f, { runs: result.runs });
      doc.callout(`${i + 1}. ${f.severity} · ${f.category.replace(/_/g, ' ')}`, [
        f.message,
        [{ text: 'Recommendation. ', font: 'semi' }, { text: f.recommendation }],
        [{ text: 'Why. ', font: 'semi' }, { text: ev.summary }],
        ...ev.rows.map((r): Inline => [{ text: `${r.label}: `, font: 'semi', color: SOFT }, { text: r.value, color: SOFT }]),
      ], { color: SEVERITY[f.severity] });
    });
  }

  if (want.has('checks') && plan && !isMap) {
    section('checks');
    doc.para('Screening checks against the targets in the plan and common rules of thumb. They are not a check against a building code: no code pack is loaded in this version.', { color: SOFT });
    const ex = plan.doors.filter((d) => d.isExit);
    const rows: Inline[][] = [];
    const verdict = (ok: boolean | null): Inline => (ok === null ? [{ text: 'not assessed', color: FAINT }] : [{ text: ok ? 'met' : 'not met', font: 'semi', color: ok ? PASS : DANGER }]);
    const left = (result.trapped ?? result.remaining) / result.runs;
    rows.push(['Everyone with a way out gets out', `${left.toFixed(1)} people per trial left inside`, verdict(left < 0.05)]);
    rows.push(['Target time', plan.targetTimeS ? `P95 ${sec(result.p95)} against ${sec(plan.targetTimeS)}${plan.targetSource ? ` (${plan.targetSource})` : ''}` : 'No target time set in the plan', verdict(plan.targetTimeS ? result.p95 <= plan.targetTimeS : null)]);
    rows.push(['More than one way out', `${ex.length} exit${ex.length === 1 ? '' : 's'}`, verdict(ex.length >= 2)]);
    const narrow = ex.filter((d) => d.widthM < ACCESS.wheelchairClearWidthM);
    rows.push([`Exits wide enough for a wheelchair (${ACCESS.wheelchairClearWidthM} m)`, narrow.length ? `Narrower: ${narrow.map((d) => `${exits[d.id]} (${d.widthM.toFixed(2)} m)`).join(', ')}` : 'All exits', verdict(narrow.length === 0)]);
    if (analysis) {
      const lost = analysis.weakest.filter((w) => w.cutOff >= 0.5);
      rows.push(['Nobody depends on a single opening', lost.length ? `Losing ${lost.map((w) => w.label).join(' or ')} leaves people with no way out` : 'Any one opening can be lost', verdict(lost.length === 0)]);
      rows.push(['Door capacity against the crowd', `The openings alone need ${sec(analysis.capacity.drainTimeS)} to pass everybody`, verdict(plan.targetTimeS ? analysis.capacity.drainTimeS <= plan.targetTimeS : null)]);
    }
    doc.table([{ title: 'Check', share: 4 }, { title: 'Here', share: 6 }, { title: 'Result', share: 2 }], rows, { rowHeaders: true });
  }

  if (want.has('rset') && !isMap) {
    section('rset');
    doc.para('RSET (required safe escape time) is the time people need to get out. ASET (available safe escape time) is the time before conditions become untenable. The margin between them is what matters.');
    const split = result.timeSplit;
    doc.table([{ title: 'Quantity', share: 5 }, { title: 'Value', share: 5 }], [
      ['RSET, 95th percentile of trials', `${sec(result.p95)} (95 % CI ${Math.round(result.ci95P95Lower)}–${Math.round(result.ci95P95Upper)} s)`],
      ['RSET, median', sec(result.p50)],
      ...(split ? [
        ['Mean time a person spends reacting', sec(split.react)],
        ['… walking freely', sec(split.free)],
        ['… held up by others and queues', sec(split.delayed)],
      ] : []),
    ], { rowHeaders: true });
    const fire = model.indicators.find((i) => i.id === 'fire-margin');
    doc.heading(2, 'ASET');
    if (fire && fire.state !== 'not-assessed') doc.para([{ text: `${fire.headline}. `, font: 'semi', color: STATE[fire.state].color }, { text: fire.basis }]);
    else doc.para(fire?.basis ?? 'No fire was marked in this scenario, so the time available is not assessed. Mark a fire origin to see how long the smoke leaves.');
  }

  if (want.has('sensitivity') && !isMap) {
    section('sensitivity');
    let s = null;
    try { const t = trialTable(result); s = t ? sensitivity(t) : null; } catch { s = null; }
    if (!s) doc.para('The trials did not record the inputs needed to say which assumption matters most (run the simulation again to include it).');
    else {
      doc.para(`Which assumption moves the answer most. Each bar shows the time the last person is out with one input at the low and the high end of what the trials used, the others held at their mean. Together the inputs explain ${pct(s.explained)} of the spread.`);
      const lo = Math.min(...s.bars.map((b) => Math.min(b.low, b.high)), s.centre);
      const hi = Math.max(...s.bars.map((b) => Math.max(b.low, b.high)), s.centre);
      const range = Math.max(1, hi - lo);
      doc.figure(`Tornado chart around a centre of ${Math.round(s.centre)} s. ${s.bars.map((b) => `${b.label}: ${Math.round(b.low)} to ${Math.round(b.high)} s`).join('; ')}.`, 30 + s.bars.length * 22, (g) => {
        const L = 150;
        const W = g.width - L - 40;
        const X = (v: number) => L + ((v - lo + range * 0.05) / (range * 1.1)) * W;
        s!.bars.forEach((b, k) => {
          const y = 12 + k * 22;
          g.text(L - 6, y + 10, b.label, { align: 'right', size: 7.5 });
          const a = Math.min(b.low, b.high);
          const c = Math.max(b.low, b.high);
          g.rect(X(a), y + 2, Math.max(0.8, X(c) - X(a)), 12, { fill: SOFT });
          g.text(X(c) + 3, y + 11, `${Math.round(a)}–${Math.round(c)} s`, { size: 6.5, color: SOFT });
        });
        g.line(X(s!.centre), 4, X(s!.centre), g.height - 6, { color: CAUTION, dash: [2, 2] });
        g.text(X(s!.centre), g.height, `${Math.round(s!.centre)} s`, { align: 'center', size: 6.5, color: CAUTION });
      });
      doc.para(`Two kinds of uncertainty: from not knowing this crowd exactly (−${Math.round(s.knowledge.low)} to +${Math.round(s.knowledge.high)} s, would shrink if measured) and from one evacuation differing from the next (−${Math.round(s.variability.low)} to +${Math.round(s.variability.high)} s, cannot be removed).`);
    }
  }

  if (want.has('limitations')) {
    section('limitations');
    const known = VV.cases.filter((c) => !c.met);
    doc.list([
      'Behaviour (reaction times, speeds, exit choice) uses textbook values; it has not been calibrated against drills of this building.',
      'Group sizes, how long companions wait for each other and the smoke dose times are assumed, not measured.',
      ...known.map((c) => `Known deviation: ${c.title.toLowerCase()}. ${'knownDeviation' in c ? String(c.knownDeviation) : ''}`),
      ...(plan?.scanInfo ? ['The plan comes from a scan: its accuracy is stated in the appendix. Check one wall with a tape.'] : []),
    ]);
  }

  if (want.has('validation')) {
    section('validation');
    doc.para(`The model is checked on every change against ${VV.cases.length} cases with a known answer and ${VV.routing.cases} routes of exactly known length; ${VV.cases.filter((c) => c.met).length} cases are met and the largest route error is ${VV.routing.worstErrorPct.toFixed(2)} % (limit ${VV.routing.gatePct} %). The ${VV.figures} figures are locked. None of this is a comparison with a real evacuation. Full record: VALIDATION.md in the source.`);
    doc.table([{ title: 'Case', share: 5 }, { title: 'Expected', share: 5 }, { title: 'Measured', share: 4 }, { title: 'Met', share: 1.4 }],
      VV.cases.map((c) => [c.title, c.expected, c.measured, [{ text: c.met ? 'yes' : 'no', font: 'semi', color: c.met ? PASS : DANGER }]]), { size: 7.5 });
  }

  if (want.has('manifest')) {
    section('manifest');
    doc.para('What this report was made from. The JSON copy of the report carries the plan itself and the same checksums; "Verify a report" on the home screen checks it.');
    const m = result.manifest;
    doc.table([{ title: 'Item', share: 3 }, { title: 'Value', share: 6 }], [
      ['Application', `${APP.name} ${APP.version}`],
      ['Engine', APP.modelVersion],
      ['Seed', String(model.footer.seed)],
      ['Trials', String(result.runs)],
      ...(fingerprint ? [['Plan fingerprint', fingerprint]] : []),
      ...(integrity ? [['Plan file checksum', integrity.planChecksum], ['Figures checksum', integrity.summaryChecksum]] : []),
      ...(m ? [['Constants', m.constantsHash], ['Computed on', m.device], ['Result made', m.createdAt]] : []),
      ['Report generated', generated],
      ...(model.footer.dataTier ? [['Data tier', model.footer.dataTier]] : []),
    ], { rowHeaders: true });
  }

  if (want.has('appendix') && plan?.scanInfo) {
    section('appendix', 'Appendix: how the room was captured');
    doc.table([{ title: 'Item', share: 3 }, { title: 'Value', share: 6 }], scanQualityRows(plan.scanInfo).map((r) => [r.label, r.warn ? [{ text: r.value, font: 'semi', color: CAUTION }] : r.value]), { rowHeaders: true });
  }

  return doc.finish();
}
