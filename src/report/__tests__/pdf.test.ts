import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { analyseBuilding } from '../../analysis/analyse';
import { runMonteCarloSync } from '../../engine/pipeline';
import { TEMPLATES } from '../../templates/catalogue';
import { planHash } from '../../uq/manifest';
import { measuresOf } from '../../results/measures';
import { buildPdfReport, SECTIONS, type PdfReportInput } from '../pdfReport';
import type { FontKey } from '../pdf/document';
import { inflate, parseTrueType, woffToSfnt, type Font } from '../pdf/font';

/**
 * REP-01. The PDF is read back here the way a reader or a screen reader would: every object where the cross-reference
 * table says it is, every stream inflatable, all text inside tagged content or marked as decoration, the text
 * recoverable through the fonts' Unicode maps, and a structure tree with headings, tables and described figures.
 */

const woff = async (p: string, name: string) => parseTrueType(await woffToSfnt(new Uint8Array(readFileSync(`node_modules/@fontsource/${p}`))), name);
let fonts: Record<FontKey, Font>;
let input: PdfReportInput;

beforeAll(async () => {
  fonts = {
    sans: await woff('ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff', 'IBMPlexSans'),
    semi: await woff('ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff', 'IBMPlexSans-SemiBold'),
    bold: await woff('ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff', 'IBMPlexSans-Bold'),
    mono: await woff('ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff', 'IBMPlexMono'),
  };
  const plan = TEMPLATES.find((t) => t.id === 'classroom-block')!.build();
  const { result, trace } = runMonteCarloSync(plan, 20, plan.masterSeed);
  const analysis = analyseBuilding(plan, result, { trace });
  input = { title: plan.name, plan, scenario: null, result, seed: plan.masterSeed, measures: measuresOf(plan, result, analysis), passages: [], signoff: { preparedBy: 'Safety officer', checkedBy: '', approvedBy: '' }, now: new Date('2026-12-07T10:00:00Z') };
}, 120_000);

interface Parsed { objects: Map<number, string>; streams: Map<number, Uint8Array>; text: string; pages: number[] }

async function read(pdf: Uint8Array): Promise<Parsed> {
  const raw = new TextDecoder('latin1').decode(pdf);
  expect(raw.startsWith('%PDF-1.7')).toBe(true);
  expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
  const startxref = Number(/startxref\n(\d+)\n%%EOF/.exec(raw)![1]);
  const xref = raw.slice(startxref);
  const [, count] = /^xref\n0 (\d+)\n/.exec(xref)!;
  const objects = new Map<number, string>();
  const streams = new Map<number, Uint8Array>();
  const entries = xref.split('\n').slice(3, 2 + Number(count));
  for (let i = 0; i < entries.length; i++) {
    const at = Number(entries[i]!.slice(0, 10));
    const id = i + 1;
    expect(raw.startsWith(`${id} 0 obj\n`, at), `object ${id} is where the table says`).toBe(true);
    const end = raw.indexOf('\nendobj\n', at);
    const body = raw.slice(at + `${id} 0 obj\n`.length, end);
    const s = body.indexOf('>>\nstream\n');
    if (s >= 0) {
      const dict = body.slice(0, s + 2);
      const len = Number(/\/Length (\d+) >>$/.exec(dict)![1]);
      const from = at + `${id} 0 obj\n`.length + s + '>>\nstream\n'.length;
      const data = pdf.subarray(from, from + len);
      expect(raw.slice(from + len, from + len + 10), `stream ${id} has the length it states`).toBe('\nendstream');
      streams.set(id, dict.includes('/FlateDecode') ? await inflate(data) : data);
      objects.set(id, dict);
    } else objects.set(id, body);
  }
  // fonts: resource name -> code -> text, through each font's ToUnicode map
  const maps = new Map<string, Map<string, string>>();
  const anyPage = [...objects.values()].find((o) => o.includes('/Type /Page ') )!;
  for (const [, name, ref] of anyPage.matchAll(/\/(F\w+) (\d+) 0 R/g)) {
    const type0 = objects.get(Number(ref))!;
    const tu = Number(/\/ToUnicode (\d+) 0 R/.exec(type0)![1]);
    const cmap = new TextDecoder().decode(streams.get(tu));
    const m = new Map<string, string>();
    for (const [, g, u] of cmap.matchAll(/<([0-9a-f]{4})> <([0-9a-f]+)>/g)) m.set(g!, String.fromCharCode(...u!.match(/.{4}/g)!.map((h) => parseInt(h, 16))));
    maps.set(name!, m);
  }
  const pages = [...objects.entries()].filter(([, o]) => o.includes('/Type /Page ')).map(([id]) => id);
  let text = '';
  for (const p of pages) {
    const content = Number(/\/Contents (\d+) 0 R/.exec(objects.get(p)!)![1]);
    const ops = new TextDecoder().decode(streams.get(content));
    expect(ops, 'no impossible number in the drawing').not.toMatch(/NaN|Infinity/);
    let depth = 0;
    for (const line of ops.split('\n')) {
      if (/ BDC$| BMC$/.test(line)) depth++;
      if (line === 'EMC') depth--;
      expect(depth).toBeGreaterThanOrEqual(0);
      const t = /\/(F\w+) [\d.]+ Tf .* <([0-9a-f]*)> Tj ET$/.exec(line);
      if (!t) continue;
      expect(depth, `text outside tagged content: ${line.slice(0, 60)}`).toBeGreaterThan(0);
      text += (t[2]!.match(/.{4}/g) ?? []).map((g) => maps.get(t[1]!)!.get(g) ?? '�').join('') + '\n';
    }
    expect(depth).toBe(0);
  }
  return { objects, streams, text, pages };
}

describe('the PDF report (REP-01)', () => {
  it('is a well-formed, tagged PDF whose text can be read back', async () => {
    const pdf = await buildPdfReport(input, fonts);
    const r = await read(pdf);
    const catalog = [...r.objects.values()].find((o) => o.includes('/Type /Catalog'))!;
    expect(catalog).toContain('/MarkInfo << /Marked true >>');
    expect(catalog).toMatch(/\/StructTreeRoot \d+ 0 R/);
    expect(catalog).toContain('/Lang ');
    expect(catalog).toContain('/DisplayDocTitle true');
    for (const p of r.pages) expect(r.objects.get(p)).toMatch(/\/StructParents \d+/);
    // every font embedded, with a way back to Unicode
    const descriptors = [...r.objects.values()].filter((o) => o.includes('/Type /FontDescriptor'));
    expect(descriptors.length).toBeGreaterThanOrEqual(3);
    for (const d of descriptors) expect(d).toMatch(/\/FontFile2 \d+ 0 R/);
    expect(r.text).not.toContain('�');
    // the words and numbers on the screen are in the file
    const plan = input.plan!;
    for (const s of [plan.name, 'Worst case', 'Exit A', 'Exit B', planHash(plan), 'Safety officer', `${Math.round(input.result.p95)} s`]) expect(r.text, s).toContain(s);
  }, 60_000);

  it('has a structure tree: one heading per section, tables with headers, every figure described', async () => {
    const r = await read(await buildPdfReport(input, fonts));
    const elems = [...r.objects.values()].filter((o) => o.includes('/Type /StructElem'));
    const of = (t: string) => elems.filter((e) => e.includes(`/S /${t} `));
    // the result stands under the title; the AI wrote nothing here, and this plan has no scan
    expect(of('H1').length).toBe(Object.keys(SECTIONS).length - 2);
    expect(of('Table').length).toBeGreaterThanOrEqual(5);
    expect(of('TH').length).toBeGreaterThan(10);
    expect(of('Figure').length).toBeGreaterThanOrEqual(3);
    for (const f of of('Figure')) expect(f).toMatch(/\/Alt <FEFF[0-9A-F]{40,}>/);
    // the parent tree has one entry for every piece of marked content on every page
    const parent = [...r.objects.values()].find((o) => o.startsWith('<< /Nums'))!;
    const mcrs = elems.reduce((s, e) => s + (e.match(/\/Type \/MCR/g)?.length ?? 0), 0);
    expect(parent.match(/\d+ 0 R/g)!.length).toBe(mcrs);
  }, 60_000);

  it('carries what the AI wrote, and without it says nothing in its place', async () => {
    const without = await read(await buildPdfReport(input, fonts));
    expect(without.text).not.toContain(SECTIONS.insights);
    const r = await read(await buildPdfReport({ ...input, passages: [{ id: 'queue', heading: 'The longest queue', text: 'Most people wait at Exit B.' }] }, fonts));
    expect(r.text).toContain(SECTIONS.insights);
    expect(r.text).toContain('Most people wait at Exit B.');
  }, 60_000);

  it('gives one time and the worst case, and none of the statistics behind them', async () => {
    const { text } = await read(await buildPdfReport(input, fonts));
    expect(text).toContain(`${Math.round(input.result.p50)} s`);
    expect(text).not.toMatch(/percentile|P95|P50|confidence|median|standard deviation|±/i);
  }, 60_000);

  it('reads back in pdf.js (the PDF engine of Firefox): text in reading order, structure, bookmarks, title', async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await buildPdfReport(input, fonts);
    const doc = await pdfjs.getDocument({ data: pdf.slice(), isEvalSupported: false, useSystemFonts: false }).promise;
    expect(doc.numPages).toBeGreaterThanOrEqual(4);
    const meta = await doc.getMetadata();
    expect((meta.info as { Title?: string }).Title).toContain(input.plan!.name);
    expect(meta.metadata?.get('dc:title')).toContain(input.plan!.name);
    const outline = (await doc.getOutline()) ?? [];
    expect(outline.map((o) => o.title)).toEqual(expect.arrayContaining([SECTIONS.plan, SECTIONS.measures, SECTIONS.record]));
    let text = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      text += tc.items.map((it) => ('str' in it ? it.str : '')).join(' ') + '\n';
    }
    for (const s of [SECTIONS.method, 'Exit A', planHash(input.plan!), 'Safety officer']) expect(text, s).toContain(s);
    // the tagged structure as an assistive technology receives it
    const tree = await (await doc.getPage(1)).getStructTree();
    const roles: string[] = [];
    const walk = (n: { role?: string; children?: unknown[] }) => { if (n.role) roles.push(n.role); for (const c of n.children ?? []) walk(c as typeof n); };
    walk(tree as never);
    expect(roles).toEqual(expect.arrayContaining(['H1', 'P', 'Table', 'TR', 'TH', 'TD']));
    await doc.destroy();
  }, 60_000);

  it('comes out the same, byte for byte, from the same result and date', async () => {
    const a = await buildPdfReport(input, fonts);
    const b = await buildPdfReport(input, fonts);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  }, 60_000);
});
