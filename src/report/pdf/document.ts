/**
 * REP-01. A small tagged-PDF writer, made for the report and nothing else: A4 pages of headings, paragraphs, lists,
 * tables and vector figures, with fonts embedded and every piece of content placed in a structure tree (so a screen
 * reader can read it in order, tables keep their headers, and each figure has a text alternative). Running headers,
 * footers and rules are marked as artifacts. Output is deterministic: the same input and date give the same bytes.
 */
import { deflate, printable, textWidth, type Font } from './font';

export type FontKey = 'sans' | 'semi' | 'bold' | 'mono';
export type Rgb = readonly [number, number, number];
export interface Run { text: string; font?: FontKey; color?: Rgb }
export type Inline = string | Run[];

export const INK: Rgb = [0.043, 0.071, 0.125];
export const SOFT: Rgb = [0.169, 0.212, 0.275];
export const FAINT: Rgb = [0.357, 0.4, 0.459];
export const RULE: Rgb = [0.706, 0.733, 0.776];
export const PANEL: Rgb = [0.89, 0.902, 0.922];
export const DANGER: Rgb = [0.816, 0.063, 0.188];
export const CAUTION: Rgb = [0.702, 0.361, 0];
export const PASS: Rgb = [0.043, 0.478, 0.231];

const A4 = { w: 595.28, h: 841.89 };
const M = { left: 56, right: 56, top: 64, bottom: 62 };
const CONTENT_W = A4.w - M.left - M.right;

const n = (v: number): string => (Math.round(v * 100) / 100).toString();
const rgb = (c: Rgb, op: 'rg' | 'RG'): string => `${n(c[0])} ${n(c[1])} ${n(c[2])} ${op}`;

/** A PDF text string: UTF-16BE with its byte-order mark, in hex, so any character survives. */
export function pdfText(s: string): string {
  let h = 'FEFF';
  for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${h}>`;
}

class StructElem {
  kids: (StructElem | { page: number; mcid: number })[] = [];
  id = 0;
  constructor(public type: string, public parent: StructElem | null, public extra = '') {}
  add(type: string, extra = ''): StructElem {
    const e = new StructElem(type, this, extra);
    this.kids.push(e);
    return e;
  }
}

interface Page { ops: string[]; mcids: StructElem[] }

/** Drawing inside a figure: x right and y down from the figure's top-left corner, in points. */
export interface Graphics {
  width: number;
  height: number;
  line(x1: number, y1: number, x2: number, y2: number, o?: { width?: number; color?: Rgb; dash?: number[]; cap?: 0 | 1 | 2 }): void;
  rect(x: number, y: number, w: number, h: number, o?: { fill?: Rgb; stroke?: Rgb; width?: number }): void;
  poly(pts: readonly (readonly [number, number])[], o?: { fill?: Rgb; stroke?: Rgb; width?: number; close?: boolean; dash?: number[]; join?: 0 | 1 | 2 }): void;
  circle(x: number, y: number, r: number, o?: { fill?: Rgb; stroke?: Rgb; width?: number }): void;
  /** `up`: rotated a quarter turn anticlockwise, reading upwards */
  text(x: number, y: number, s: string, o?: { font?: FontKey; size?: number; color?: Rgb; align?: 'left' | 'center' | 'right'; up?: boolean }): void;
  measure(s: string, size: number, font?: FontKey): number;
}

export interface DocInfo { title: string; subject?: string; lang: string; creator: string; now: Date; header: string; footer: string }

export class PdfDoc {
  readonly contentWidth = CONTENT_W;
  private pages: Page[] = [];
  private y = 0;
  private root = new StructElem('Document', null);
  private open: { elem: StructElem; page: number } | null = null;
  private used = new Map<FontKey, Map<number, string>>();
  private outline: { title: string; page: number; y: number; level: number }[] = [];

  constructor(private fonts: Record<FontKey, Font>, private info: DocInfo) {
    this.newPage();
  }

  get pageCount(): number { return this.pages.length; }
  private get page(): Page { return this.pages[this.pages.length - 1]!; }
  private get pageIndex(): number { return this.pages.length - 1; }
  /** room left on this page (pt) */
  get room(): number { return A4.h - M.bottom - this.y; }

  newPage(): void {
    this.close();
    this.pages.push({ ops: [], mcids: [] });
    this.y = M.top;
  }

  /** Start a new page unless this much room is left. */
  ensure(h: number): void { if (h > this.room && this.y > M.top + 1) this.newPage(); }
  space(h: number): void { this.y += h; }

  // ---- marked content ----
  private mark(elem: StructElem): void {
    if (this.open && this.open.elem === elem && this.open.page === this.pageIndex) return;
    this.close();
    const page = this.page;
    const mcid = page.mcids.length;
    page.mcids.push(elem);
    elem.kids.push({ page: this.pageIndex, mcid });
    page.ops.push(`/${elem.type} <</MCID ${mcid}>> BDC`);
    this.open = { elem, page: this.pageIndex };
  }
  private close(): void {
    if (!this.open) return;
    this.pages[this.open.page]!.ops.push('EMC');
    this.open = null;
  }
  /** Decoration that carries no meaning (rules, fills behind text). */
  private artifact(ops: string[]): void {
    this.close();
    this.page.ops.push('/Artifact BMC', ...ops, 'EMC');
  }

  // ---- text ----
  private glyphs(font: FontKey, s: string): string {
    const f = this.fonts[font];
    let used = this.used.get(font);
    if (!used) { used = new Map(); this.used.set(font, used); }
    let hex = '';
    for (const ch of s) {
      const gid = f.cmap.get(ch.codePointAt(0)!) ?? 0;
      if (!used.has(gid)) used.set(gid, ch);
      hex += gid.toString(16).padStart(4, '0');
    }
    return `<${hex}>`;
  }
  private show(font: FontKey, size: number, x: number, baseline: number, s: string, color: Rgb, up = false): string {
    return `BT ${rgb(color, 'rg')} /F${font} ${n(size)} Tf ${up ? '0 1 -1 0' : '1 0 0 1'} ${n(x)} ${n(A4.h - baseline)} Tm ${this.glyphs(font, s)} Tj ET`;
  }
  width(s: string, size: number, font: FontKey = 'sans'): number { return textWidth(this.fonts[font], printable(this.fonts[font], s)) * size; }

  /** Break runs into lines no wider than `w`. */
  private wrap(runs: Run[], size: number, w: number): Run[][] {
    const lines: Run[][] = [];
    let line: Run[] = [];
    let lineW = 0;
    const push = () => { lines.push(line); line = []; lineW = 0; };
    for (const r of runs) {
      const font = r.font ?? 'sans';
      const f = this.fonts[font];
      const parts = printable(f, r.text).split(/(\n| +)/);
      for (const part of parts) {
        if (part === '') continue;
        if (part === '\n') { push(); continue; }
        const isSpace = /^ +$/.test(part);
        if (isSpace && line.length === 0) continue;
        let pw = textWidth(f, part) * size;
        if (!isSpace && lineW + pw > w && lineW > 0) {
          // drop the trailing space of the line being closed
          const last = line[line.length - 1];
          if (last && /^ +$/.test(last.text)) line.pop();
          push();
        }
        let text = part;
        // a word wider than the whole line is broken where it must be
        while (!isSpace && pw > w) {
          let cut = text.length - 1;
          while (cut > 1 && textWidth(f, text.slice(0, cut)) * size > w) cut--;
          line.push({ ...r, font, text: text.slice(0, cut) });
          push();
          text = text.slice(cut);
          pw = textWidth(f, text) * size;
        }
        line.push({ ...r, font, text });
        lineW += pw;
      }
    }
    if (line.length) push();
    // neighbouring pieces in the same style are shown together: a reader then finds whole phrases
    const merged = lines.map((l) => l.reduce<Run[]>((out, r) => {
      const last = out[out.length - 1];
      if (last && last.font === r.font && last.color === r.color) last.text += r.text;
      else out.push({ ...r });
      return out;
    }, []));
    return merged.length ? merged : [[]];
  }

  private runs(t: Inline, font: FontKey = 'sans', color: Rgb = INK): Run[] {
    return typeof t === 'string' ? [{ text: t, font, color }] : t.map((r) => ({ font, color, ...r }));
  }

  /** Lines of text into `elem`, from the cursor; moves to a new page when one is full. */
  private flow(elem: StructElem, t: Inline, o: { size: number; font?: FontKey; color?: Rgb; x?: number; w?: number; lead?: number }): void {
    const lh = o.size * (o.lead ?? 1.38);
    const x0 = M.left + (o.x ?? 0);
    const lines = this.wrap(this.runs(t, o.font, o.color), o.size, o.w ?? CONTENT_W - (o.x ?? 0));
    for (const line of lines) {
      if (lh > this.room) this.newPage();
      this.mark(elem);
      let x = x0;
      const baseline = this.y + o.size * 1.02;
      for (const r of line) {
        const font = r.font ?? 'sans';
        if (r.text) this.page.ops.push(this.show(font, o.size, x, baseline, r.text, r.color ?? INK));
        x += textWidth(this.fonts[font], r.text) * o.size;
      }
      this.y += lh;
    }
    this.close();
  }

  heading(level: 1 | 2 | 3, text: string, o: { newPage?: boolean; bookmark?: boolean; /** height of what must stay on the same page as the heading */ keep?: number } = {}): void {
    const size = level === 1 ? 17 : level === 2 ? 12.5 : 10.5;
    if (o.newPage && this.y > M.top + 1) this.newPage();
    else this.ensure(size * 1.4 + Math.max(70, (o.keep ?? 0) + 30)); // keep a heading with the start of what follows
    if (this.y > M.top + 1) this.space(level === 1 ? 14 : 10);
    if (o.bookmark ?? level <= 2) this.outline.push({ title: text, page: this.pageIndex, y: this.y, level });
    this.flow(this.root.add(`H${level}`), text, { size, font: level === 3 ? 'semi' : 'bold', lead: 1.25 });
    if (level === 1) this.artifact([`${rgb(INK, 'RG')} 1.4 w ${n(M.left)} ${n(A4.h - this.y - 2)} m ${n(M.left + CONTENT_W)} ${n(A4.h - this.y - 2)} l S`]);
    this.space(level === 1 ? 10 : 4);
  }

  para(t: Inline, o: { size?: number; font?: FontKey; color?: Rgb; indent?: number; after?: number; tag?: string } = {}): void {
    const size = o.size ?? 9.5;
    this.flow(this.root.add(o.tag ?? 'P'), t, { size, font: o.font, color: o.color, x: o.indent });
    this.space(o.after ?? size * 0.55);
  }

  /** A bulleted or numbered list. */
  list(items: Inline[], o: { size?: number; numbered?: boolean } = {}): void {
    const size = o.size ?? 9.5;
    const L = this.root.add('L', o.numbered ? '/A <</O /List /ListNumbering /Decimal>>' : '/A <</O /List /ListNumbering /Disc>>');
    items.forEach((it, i) => {
      const li = L.add('LI');
      const label = o.numbered ? `${i + 1}.` : '•';
      if (size * 1.38 > this.room) this.newPage();
      const lbl = li.add('Lbl');
      this.mark(lbl);
      this.page.ops.push(this.show('sans', size, M.left + 2, this.y + size * 1.02, printable(this.fonts.sans, label), SOFT));
      this.close();
      this.flow(li.add('LBody'), it, { size, x: 16 });
      this.space(size * 0.3);
    });
    this.space(size * 0.3);
  }

  /** A note set off by a bar in the margin (a finding, a warning). */
  callout(title: string, body: Inline[], o: { color?: Rgb; size?: number } = {}): void {
    const size = o.size ?? 9.5;
    const color = o.color ?? SOFT;
    this.ensure(size * 4);
    const sect = this.root.add('Sect');
    const startPage = this.pageIndex;
    const top = this.y;
    this.flow(sect.add('P'), [{ text: title, font: 'semi', color }], { size: size - 0.5, x: 10 });
    for (const b of body) { this.flow(sect.add('P'), b, { size, x: 10 }); this.space(2); }
    // the bar: on each page the note covers
    for (let p = startPage; p <= this.pageIndex; p++) {
      const y1 = p === startPage ? top : M.top;
      const y2 = p === this.pageIndex ? this.y : A4.h - M.bottom;
      this.pages[p]!.ops.push('/Artifact BMC', `${rgb(color, 'rg')} ${n(M.left)} ${n(A4.h - y2)} 3 ${n(y2 - y1)} re f`, 'EMC');
    }
    this.space(size * 0.8);
  }

  /** A table; the header row is repeated on each page it runs onto. Column widths are shares of the line. */
  table(cols: { title: string; share: number; align?: 'left' | 'right' }[], rows: Inline[][], o: { size?: number; rowHeaders?: boolean; summary?: string } = {}): void {
    const size = o.size ?? 8.5;
    const pad = 3.5;
    const lh = size * 1.3;
    const total = cols.reduce((s, c) => s + c.share, 0);
    const ws = cols.map((c) => (c.share / total) * CONTENT_W);
    const xs = ws.map((_, i) => M.left + ws.slice(0, i).reduce((s, v) => s + v, 0));
    const T = this.root.add('Table', o.summary ? `/A <</O /Table /Summary ${pdfText(o.summary)}>>` : '');
    const head = cols.map((c, i) => this.wrap(this.runs(c.title, 'semi', INK), size, ws[i]! - 2 * pad));
    const headH = Math.max(...head.map((l) => l.length)) * lh + 2 * pad;
    const drawRow = (cells: Run[][][], parent: StructElem | null, header: boolean, cellTags: string[]) => {
      const h = Math.max(...cells.map((l) => l.length)) * lh + 2 * pad;
      if (header) this.artifact([`${rgb(PANEL, 'rg')} ${n(M.left)} ${n(A4.h - this.y - h)} ${n(CONTENT_W)} ${n(h)} re f`]);
      const tr = parent?.add('TR') ?? null;
      cells.forEach((lines, i) => {
        const tag = cellTags[i]!;
        const cell = tr ? tr.add(tag, tag === 'TH' ? `/A <</O /Table /Scope /${header ? 'Column' : 'Row'}>>` : '') : null;
        lines.forEach((line, k) => {
          const lw = line.reduce((s, r) => s + textWidth(this.fonts[r.font ?? 'sans'], r.text) * size, 0);
          let x = cols[i]!.align === 'right' ? xs[i]! + ws[i]! - pad - lw : xs[i]! + pad;
          const ops: string[] = [];
          for (const r of line) {
            if (r.text) ops.push(this.show(r.font ?? 'sans', size, x, this.y + pad + k * lh + size * 1.0, r.text, r.color ?? INK));
            x += textWidth(this.fonts[r.font ?? 'sans'], r.text) * size;
          }
          if (cell) { this.mark(cell); this.page.ops.push(...ops); } else this.artifact(ops);
        });
        if (cell && lines.every((l) => l.length === 0)) { /* an empty cell still has its place in the tree */ }
      });
      this.close();
      this.y += h;
      this.artifact([`${rgb(RULE, 'RG')} 0.5 w ${n(M.left)} ${n(A4.h - this.y)} m ${n(M.left + CONTENT_W)} ${n(A4.h - this.y)} l S`]);
    };
    this.ensure(headH + lh * 2 + 2 * pad);
    drawRow(head, T, true, cols.map(() => 'TH'));
    for (const row of rows) {
      const cells = row.map((c, i) => this.wrap(this.runs(c, o.rowHeaders && i === 0 ? 'semi' : 'sans', INK), size, ws[i]! - 2 * pad));
      const h = Math.max(...cells.map((l) => l.length)) * lh + 2 * pad;
      if (h > this.room) {
        this.newPage();
        drawRow(head, null, true, cols.map(() => 'TH')); // the repeat is decoration: the tree has the header once
      }
      drawRow(cells, T, false, row.map((_, i) => (o.rowHeaders && i === 0 ? 'TH' : 'TD')));
    }
    this.space(size);
  }

  /** A figure drawn with vector graphics, with the text a screen reader reads in its place. */
  figure(alt: string, height: number, draw: (g: Graphics) => void, o: { caption?: string; width?: number } = {}): void {
    const width = o.width ?? CONTENT_W;
    this.ensure(height + (o.caption ? 24 : 6));
    const x0 = M.left;
    const y0 = this.y;
    const P = (x: number, y: number) => `${n(x0 + x)} ${n(A4.h - y0 - y)}`;
    const fig = this.root.add('Figure', `/Alt ${pdfText(alt)} /A <</O /Layout /BBox [${n(x0)} ${n(A4.h - y0 - height)} ${n(x0 + width)} ${n(A4.h - y0)}] /Placement /Block>>`);
    this.mark(fig);
    const ops = this.page.ops;
    const paint = (o2: { fill?: Rgb; stroke?: Rgb; width?: number; dash?: number[] }, path: string) => {
      const parts = ['q'];
      if (o2.fill) parts.push(rgb(o2.fill, 'rg'));
      if (o2.stroke) parts.push(rgb(o2.stroke, 'RG'), `${n(o2.width ?? 0.75)} w`);
      if (o2.dash) parts.push(`[${o2.dash.map(n).join(' ')}] 0 d`);
      parts.push(path, o2.fill && o2.stroke ? 'B' : o2.fill ? 'f' : 'S', 'Q');
      ops.push(parts.join(' '));
    };
    const g: Graphics = {
      width,
      height,
      line: (x1, y1, x2, y2, s = {}) => {
        ops.push(`q ${rgb(s.color ?? INK, 'RG')} ${n(s.width ?? 0.75)} w ${s.cap !== undefined ? `${s.cap} J ` : ''}${s.dash ? `[${s.dash.map(n).join(' ')}] 0 d ` : ''}${P(x1, y1)} m ${P(x2, y2)} l S Q`);
      },
      rect: (x, y, w, h, s = {}) => paint(s.fill || s.stroke ? s : { stroke: INK }, `${P(x, y + h)} ${n(w)} ${n(h)} re`),
      poly: (pts, s = {}) => {
        if (pts.length < 2) return;
        const path = pts.map((p, i) => `${P(p[0], p[1])} ${i ? 'l' : 'm'}`).join(' ') + (s.close === false ? '' : ' h');
        paint(s.fill || s.stroke ? s : { stroke: INK }, `${s.join !== undefined ? `${s.join} j ` : ''}${path}`);
      },
      circle: (x, y, r, s = {}) => {
        const k = 0.5523 * r;
        const path = `${P(x + r, y)} m ${P(x + r, y - k)} ${P(x + k, y - r)} ${P(x, y - r)} c ${P(x - k, y - r)} ${P(x - r, y - k)} ${P(x - r, y)} c ${P(x - r, y + k)} ${P(x - k, y + r)} ${P(x, y + r)} c ${P(x + k, y + r)} ${P(x + r, y + k)} ${P(x + r, y)} c h`;
        paint(s.fill || s.stroke ? s : { stroke: INK }, path);
      },
      text: (x, y, s, o2 = {}) => {
        const font = o2.font ?? 'sans';
        const size = o2.size ?? 7.5;
        const t = printable(this.fonts[font], s);
        const w = textWidth(this.fonts[font], t) * size;
        const d = o2.align === 'center' ? -w / 2 : o2.align === 'right' ? -w : 0;
        ops.push(o2.up ? this.show(font, size, x0 + x, y0 + y - d, t, o2.color ?? INK, true) : this.show(font, size, x0 + x + d, y0 + y, t, o2.color ?? INK));
      },
      measure: (s, size, font = 'sans') => this.width(s, size, font),
    };
    draw(g);
    this.close();
    this.y += height;
    if (o.caption) { this.space(4); this.flow(this.root.add('Caption'), o.caption, { size: 8, color: SOFT }); }
    this.space(8);
  }

  // ---- output ----
  async finish(): Promise<Uint8Array> {
    this.close();
    const enc = new TextEncoder();
    const objs: Uint8Array[] = [];
    const alloc = () => { objs.push(new Uint8Array()); return objs.length; };
    const put = (id: number, s: string) => { objs[id - 1] = enc.encode(s); };
    const putStream = (id: number, dict: string, data: Uint8Array) => {
      const head = enc.encode(`<< ${dict} /Length ${data.length} >>\nstream\n`);
      const tail = enc.encode('\nendstream');
      const b = new Uint8Array(head.length + data.length + tail.length);
      b.set(head, 0); b.set(data, head.length); b.set(tail, head.length + data.length);
      objs[id - 1] = b;
    };

    const catalog = alloc();
    const pagesId = alloc();
    const structRoot = alloc();
    const parentTree = alloc();
    const outlinesId = alloc();
    const metaId = alloc();
    const infoId = alloc();
    const pageIds = this.pages.map(() => alloc());

    // running header and footer, as pagination artifacts
    const total = this.pages.length;
    this.pages.forEach((p, i) => {
      const small = (s: string, x: number, y: number, align: 'left' | 'right') => {
        const t = printable(this.fonts.sans, s);
        const w = textWidth(this.fonts.sans, t) * 7.5;
        return this.show('sans', 7.5, align === 'right' ? x - w : x, y, t, FAINT);
      };
      const head = i === 0 ? [] : [
        '/Artifact <</Type /Pagination /Subtype /Header>> BDC',
        small(this.info.header, M.left, 38, 'left'),
        `${rgb(RULE, 'RG')} 0.5 w ${n(M.left)} ${n(A4.h - 44)} m ${n(M.left + CONTENT_W)} ${n(A4.h - 44)} l S`,
        'EMC',
      ];
      const foot = [
        '/Artifact <</Type /Pagination /Subtype /Footer>> BDC',
        small(this.info.footer, M.left, A4.h - 34, 'left'),
        small(`Page ${i + 1} of ${total}`, M.left + CONTENT_W, A4.h - 34, 'right'),
        'EMC',
      ];
      p.ops.unshift(...head);
      p.ops.push(...foot);
    });

    // fonts: one Type 0 font per face, glyphs addressed by their number (Identity-H), with a map back to Unicode
    const fontRefs: string[] = [];
    for (const key of ['sans', 'semi', 'bold', 'mono'] as FontKey[]) {
      const used = this.used.get(key);
      if (!used) continue;
      const f = this.fonts[key];
      const [type0, cid, desc, file, tounicode] = [alloc(), alloc(), alloc(), alloc(), alloc()];
      putStream(file, `/Filter /FlateDecode /Length1 ${f.data.length}`, await deflate(f.data));
      put(desc, `<< /Type /FontDescriptor /FontName /${f.name} /Flags ${f.fixedPitch ? 33 : 32} /FontBBox [${f.bbox.join(' ')}] /ItalicAngle ${f.italicAngle} /Ascent ${Math.round(f.ascent)} /Descent ${Math.round(f.descent)} /CapHeight ${Math.round(f.capHeight)} /StemV ${key === 'bold' ? 140 : key === 'semi' ? 110 : 80} /FontFile2 ${file} 0 R >>`);
      const gids = [...used.keys()].sort((a, b) => a - b);
      put(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${f.name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 1000 /W [${gids.map((g) => `${g} [${f.widths[g]}]`).join(' ')}] >>`);
      const cmapLines: string[] = [];
      for (let i = 0; i < gids.length; i += 100) {
        const chunk = gids.slice(i, i + 100);
        cmapLines.push(`${chunk.length} beginbfchar`);
        for (const g of chunk) {
          const ch = used.get(g)!;
          let u = '';
          for (let k = 0; k < ch.length; k++) u += ch.charCodeAt(k).toString(16).padStart(4, '0');
          cmapLines.push(`<${g.toString(16).padStart(4, '0')}> <${u}>`);
        }
        cmapLines.push('endbfchar');
      }
      const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${cmapLines.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
      putStream(tounicode, '/Filter /FlateDecode', await deflate(enc.encode(cmap)));
      put(type0, `<< /Type /Font /Subtype /Type0 /BaseFont /${f.name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${tounicode} 0 R >>`);
      fontRefs.push(`/F${key} ${type0} 0 R`);
    }
    const resources = `<< /Font << ${fontRefs.join(' ')} >> /ProcSet [/PDF /Text] >>`;

    for (let i = 0; i < this.pages.length; i++) {
      const content = alloc();
      putStream(content, '/Filter /FlateDecode', await deflate(enc.encode(this.pages[i]!.ops.join('\n'))));
      put(pageIds[i]!, `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources ${resources} /Contents ${content} 0 R /StructParents ${i} /Tabs /S >>`);
    }
    put(pagesId, `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] /Count ${pageIds.length} >>`);

    // the structure tree
    const elems: StructElem[] = [];
    const visit = (e: StructElem) => { e.id = alloc(); elems.push(e); for (const k of e.kids) if (k instanceof StructElem) visit(k); };
    visit(this.root);
    for (const e of elems) {
      const kids = e.kids.map((k) => (k instanceof StructElem ? `${k.id} 0 R` : `<< /Type /MCR /Pg ${pageIds[k.page]} 0 R /MCID ${k.mcid} >>`));
      const P = e.parent ? `${e.parent.id} 0 R` : `${structRoot} 0 R`;
      const lang = e === this.root ? ` /Lang ${pdfText(this.info.lang)}` : '';
      put(e.id, `<< /Type /StructElem /S /${e.type} /P ${P}${lang} ${e.extra} /K [${kids.join(' ')}] >>`);
    }
    put(structRoot, `<< /Type /StructTreeRoot /K [${this.root.id} 0 R] /ParentTree ${parentTree} 0 R /ParentTreeNextKey ${this.pages.length} >>`);
    put(parentTree, `<< /Nums [${this.pages.map((p, i) => `${i} [${p.mcids.map((e) => `${e.id} 0 R`).join(' ')}]`).join(' ')}] >>`);

    // bookmarks: sections, with their subsections beneath
    const tops = this.outline.filter((o) => o.level === 1);
    if (this.outline.length) {
      const ids = this.outline.map(() => alloc());
      const dest = (o: { page: number; y: number }) => `[${pageIds[o.page]} 0 R /XYZ 0 ${n(A4.h - o.y + 6)} 0]`;
      const groups: { top: number; kids: number[] }[] = [];
      this.outline.forEach((o, i) => {
        if (o.level === 1 || groups.length === 0) groups.push({ top: i, kids: [] });
        else groups[groups.length - 1]!.kids.push(i);
      });
      groups.forEach((g, gi) => {
        const o = this.outline[g.top]!;
        const prev = gi > 0 ? ` /Prev ${ids[groups[gi - 1]!.top]} 0 R` : '';
        const next = gi < groups.length - 1 ? ` /Next ${ids[groups[gi + 1]!.top]} 0 R` : '';
        const kids = g.kids.length ? ` /First ${ids[g.kids[0]!]} 0 R /Last ${ids[g.kids[g.kids.length - 1]!]} 0 R /Count -${g.kids.length}` : '';
        put(ids[g.top]!, `<< /Title ${pdfText(o.title)} /Parent ${outlinesId} 0 R${prev}${next}${kids} /Dest ${dest(o)} >>`);
        g.kids.forEach((k, ki) => {
          const c = this.outline[k]!;
          const p2 = ki > 0 ? ` /Prev ${ids[g.kids[ki - 1]!]} 0 R` : '';
          const n2 = ki < g.kids.length - 1 ? ` /Next ${ids[g.kids[ki + 1]!]} 0 R` : '';
          put(ids[k]!, `<< /Title ${pdfText(c.title)} /Parent ${ids[g.top]} 0 R${p2}${n2} /Dest ${dest(c)} >>`);
        });
      });
      put(outlinesId, `<< /Type /Outlines /First ${ids[groups[0]!.top]} 0 R /Last ${ids[groups[groups.length - 1]!.top]} 0 R /Count ${groups.length} >>`);
    } else put(outlinesId, '<< /Type /Outlines /Count 0 >>');
    void tops;

    const iso = this.info.now.toISOString().replace(/\.\d+Z$/, 'Z');
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const xmp = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<dc:format>application/pdf</dc:format>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(this.info.title)}</rdf:li></rdf:Alt></dc:title>
${this.info.subject ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${esc(this.info.subject)}</rdf:li></rdf:Alt></dc:description>\n` : ''}<dc:language><rdf:Bag><rdf:li>${esc(this.info.lang)}</rdf:li></rdf:Bag></dc:language>
<xmp:CreatorTool>${esc(this.info.creator)}</xmp:CreatorTool><xmp:CreateDate>${iso}</xmp:CreateDate>
<pdf:Producer>${esc(this.info.creator)}</pdf:Producer>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
    putStream(metaId, '/Type /Metadata /Subtype /XML', enc.encode(xmp));
    const d = iso.replace(/[-:T]/g, '').replace('Z', '');
    put(infoId, `<< /Title ${pdfText(this.info.title)}${this.info.subject ? ` /Subject ${pdfText(this.info.subject)}` : ''} /Creator ${pdfText(this.info.creator)} /Producer ${pdfText(this.info.creator)} /CreationDate (D:${d}Z) >>`);
    put(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R /StructTreeRoot ${structRoot} 0 R /MarkInfo << /Marked true >> /Lang ${pdfText(this.info.lang)} /ViewerPreferences << /DisplayDocTitle true >> /Metadata ${metaId} 0 R /Outlines ${outlinesId} 0 R /PageMode /UseOutlines >>`);

    // the file: header, objects, cross-reference table, trailer
    const header = new Uint8Array([...enc.encode('%PDF-1.7\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
    const chunks: Uint8Array[] = [header];
    const offsets: number[] = [];
    let at = header.length;
    objs.forEach((body, i) => {
      offsets.push(at);
      const a = enc.encode(`${i + 1} 0 obj\n`);
      const b = enc.encode('\nendobj\n');
      chunks.push(a, body, b);
      at += a.length + body.length + b.length;
    });
    let fp = 0x811c9dc5;
    for (const c of chunks) for (let i = 0; i < c.length; i += 97) fp = Math.imul(fp ^ c[i]!, 16777619) >>> 0;
    const id = `${fp.toString(16).padStart(8, '0')}${((fp ^ 0x5bd1e995) >>> 0).toString(16).padStart(8, '0')}`.repeat(2);
    const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
    chunks.push(enc.encode(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R /ID [<${id}> <${id}>] >>\nstartxref\n${at}\n%%EOF\n`));
    const size = chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(size);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}
