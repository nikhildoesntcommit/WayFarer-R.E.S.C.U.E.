/**
 * REP-01. Fonts for the PDF: the same IBM Plex files the app already ships (WOFF), unpacked to TrueType on the device and
 * embedded whole, so the report reads the same as the screen and its text can be copied and read aloud.
 */

export async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** WOFF 1.0 to the TrueType (or OpenType) file it wraps. */
export async function woffToSfnt(woff: Uint8Array): Promise<Uint8Array> {
  const v = new DataView(woff.buffer, woff.byteOffset, woff.byteLength);
  if (v.getUint32(0) !== 0x774f4646) throw new Error('not a WOFF file');
  const flavor = v.getUint32(4);
  const n = v.getUint16(12);
  const tables: { tag: number; checksum: number; data: Uint8Array }[] = [];
  for (let i = 0; i < n; i++) {
    const at = 44 + i * 20;
    const tag = v.getUint32(at);
    const offset = v.getUint32(at + 4);
    const compLength = v.getUint32(at + 8);
    const origLength = v.getUint32(at + 12);
    const checksum = v.getUint32(at + 16);
    const raw = woff.subarray(offset, offset + compLength);
    const data = compLength < origLength ? await inflate(raw) : raw.slice();
    if (data.length !== origLength) throw new Error('damaged WOFF table');
    tables.push({ tag, checksum, data });
  }
  tables.sort((a, b) => a.tag - b.tag);
  let size = 12 + 16 * n;
  for (const t of tables) size += (t.data.length + 3) & ~3;
  const out = new Uint8Array(size);
  const o = new DataView(out.buffer);
  let p2 = 1;
  let log = 0;
  while (p2 * 2 <= n) { p2 *= 2; log++; }
  o.setUint32(0, flavor);
  o.setUint16(4, n);
  o.setUint16(6, p2 * 16);
  o.setUint16(8, log);
  o.setUint16(10, n * 16 - p2 * 16);
  let at = 12 + 16 * n;
  tables.forEach((t, i) => {
    const r = 12 + i * 16;
    o.setUint32(r, t.tag);
    o.setUint32(r + 4, t.checksum);
    o.setUint32(r + 8, at);
    o.setUint32(r + 12, t.data.length);
    out.set(t.data, at);
    at += (t.data.length + 3) & ~3;
  });
  return out;
}

/** What the PDF needs from a TrueType font. */
export interface Font {
  /** PostScript-style name for the PDF */
  name: string;
  data: Uint8Array;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
  italicAngle: number;
  fixedPitch: boolean;
  /** advance widths in 1/1000 em, by glyph */
  widths: Uint16Array;
  /** code point -> glyph */
  cmap: Map<number, number>;
}

export function parseTrueType(data: Uint8Array, name: string): Font {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = v.getUint16(4);
  const dir = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < n; i++) {
    const r = 12 + i * 16;
    const tag = String.fromCharCode(data[r]!, data[r + 1]!, data[r + 2]!, data[r + 3]!);
    dir.set(tag, { offset: v.getUint32(r + 8), length: v.getUint32(r + 12) });
  }
  const t = (tag: string) => {
    const d = dir.get(tag);
    if (!d) throw new Error(`font ${name} has no ${tag} table`);
    return d.offset;
  };
  if (!dir.has('glyf')) throw new Error(`font ${name} is not TrueType-outlined`);
  const head = t('head');
  const unitsPerEm = v.getUint16(head + 18);
  const k = 1000 / unitsPerEm;
  const bbox: [number, number, number, number] = [v.getInt16(head + 36) * k, v.getInt16(head + 38) * k, v.getInt16(head + 40) * k, v.getInt16(head + 42) * k].map(Math.round) as [number, number, number, number];
  const hhea = t('hhea');
  const numberOfHMetrics = v.getUint16(hhea + 34);
  const numGlyphs = v.getUint16(t('maxp') + 4);
  const hmtx = t('hmtx');
  const widths = new Uint16Array(numGlyphs);
  let last = 0;
  for (let g = 0; g < numGlyphs; g++) {
    if (g < numberOfHMetrics) last = v.getUint16(hmtx + g * 4);
    widths[g] = Math.round(last * k);
  }
  const os2 = dir.has('OS/2') ? t('OS/2') : -1;
  const ascent = os2 >= 0 ? v.getInt16(os2 + 68) * k : v.getInt16(hhea + 4) * k;
  const descent = os2 >= 0 ? v.getInt16(os2 + 70) * k : v.getInt16(hhea + 6) * k;
  const capHeight = os2 >= 0 && v.getUint16(os2) >= 2 ? v.getInt16(os2 + 88) * k : ascent * 0.7;
  const post = t('post');
  const italicAngle = v.getInt32(post + 4) / 65536;
  const fixedPitch = v.getUint32(post + 12) !== 0;

  const cmap = new Map<number, number>();
  const c = t('cmap');
  const subtables = v.getUint16(c + 2);
  let best = -1;
  let bestFormat = 0;
  for (let i = 0; i < subtables; i++) {
    const platform = v.getUint16(c + 4 + i * 8);
    const encoding = v.getUint16(c + 6 + i * 8);
    const offset = c + v.getUint32(c + 8 + i * 8);
    const format = v.getUint16(offset);
    if ((platform === 3 && encoding === 10 && format === 12) || (platform === 0 && format === 12)) { best = offset; bestFormat = 12; break; }
    if (((platform === 3 && encoding === 1) || platform === 0) && format === 4 && bestFormat !== 4) { best = offset; bestFormat = 4; }
  }
  if (bestFormat === 12) {
    const groups = v.getUint32(best + 12);
    for (let i = 0; i < groups; i++) {
      const g = best + 16 + i * 12;
      const start = v.getUint32(g);
      const end = v.getUint32(g + 4);
      const gid = v.getUint32(g + 8);
      for (let cp = start; cp <= end; cp++) cmap.set(cp, gid + cp - start);
    }
  } else if (bestFormat === 4) {
    const seg = v.getUint16(best + 6) / 2;
    const ends = best + 14;
    const starts = ends + seg * 2 + 2;
    const deltas = starts + seg * 2;
    const ranges = deltas + seg * 2;
    for (let i = 0; i < seg; i++) {
      const end = v.getUint16(ends + i * 2);
      const start = v.getUint16(starts + i * 2);
      const delta = v.getInt16(deltas + i * 2);
      const range = v.getUint16(ranges + i * 2);
      for (let cp = start; cp <= end && cp !== 0xffff; cp++) {
        let gid: number;
        if (range === 0) gid = (cp + delta) & 0xffff;
        else {
          const at = ranges + i * 2 + range + (cp - start) * 2;
          gid = v.getUint16(at);
          if (gid !== 0) gid = (gid + delta) & 0xffff;
        }
        if (gid !== 0) cmap.set(cp, gid);
      }
    }
  } else throw new Error(`font ${name} has no Unicode character map`);
  return { name, data, unitsPerEm, ascent, descent, capHeight, bbox, italicAngle, fixedPitch, widths, cmap };
}

/** Characters the shipped fonts lack, written the way a person would type them. */
const FALLBACK: Record<string, string> = {
  '→': '->', '←': '<-', '≤': '<=', '≥': '>=', '≈': '~', '≠': '!=', '√': 'sqrt', '∞': 'infinity', '−': '-', '⚙': '', '✓': 'yes', '✗': 'no', '✘': 'no',
  ' ': ' ', ' ': ' ', ' ': ' ', '​': '',
};

/** Text with every character the font cannot show replaced by its fallback (or "?"). */
export function printable(font: Font, text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (font.cmap.has(cp) || cp === 0x0a) { out += ch; continue; }
    const f = FALLBACK[ch];
    out += f !== undefined ? f : '?';
  }
  return out;
}

/** Width of text at 1 pt, in points; the text must already be printable. */
export function textWidth(font: Font, text: string): number {
  let w = 0;
  for (const ch of text) w += font.widths[font.cmap.get(ch.codePointAt(0)!) ?? 0]!;
  return w / 1000;
}
