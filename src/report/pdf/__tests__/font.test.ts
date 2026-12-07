import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseTrueType, printable, textWidth, woffToSfnt } from '../font';

const file = (p: string) => new Uint8Array(readFileSync(p));
const SANS = 'node_modules/@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff';
const MONO = 'node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff';

describe('fonts for the PDF report', () => {
  it('unpacks the shipped WOFF files and reads their metrics and character map', async () => {
    const f = parseTrueType(await woffToSfnt(file(SANS)), 'IBMPlexSans');
    expect(f.unitsPerEm).toBe(1000);
    expect(f.cmap.get(0x41)).toBeGreaterThan(0); // A
    expect(f.cmap.get(0xb2)).toBeGreaterThan(0); // ²
    expect(f.ascent).toBeGreaterThan(600);
    expect(f.descent).toBeLessThan(0);
    // proportional: "i" is narrower than "m"; widths add up
    expect(textWidth(f, 'i')).toBeLessThan(textWidth(f, 'm'));
    expect(textWidth(f, 'mi')).toBeCloseTo(textWidth(f, 'm') + textWidth(f, 'i'), 9);
    expect(f.fixedPitch).toBe(false);
  });

  it('knows the mono font is fixed-pitch', async () => {
    const f = parseTrueType(await woffToSfnt(file(MONO)), 'IBMPlexMono');
    expect(f.fixedPitch).toBe(true);
    expect(textWidth(f, 'i')).toBeCloseTo(textWidth(f, 'm'), 9);
  });

  it('writes characters the font lacks the way a person would type them', async () => {
    const f = parseTrueType(await woffToSfnt(file(SANS)), 'IBMPlexSans');
    expect(printable(f, 'a → b ≥ 2 m²')).toBe('a -> b >= 2 m²');
    expect(printable(f, '\u{1F525}')).toBe('?');
  });
});
