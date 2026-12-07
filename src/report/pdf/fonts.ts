/** The report's fonts in the browser: the WOFF files the app already ships (and caches for offline use). */
import sans from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-400-normal.woff?url';
import semi from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-600-normal.woff?url';
import bold from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff?url';
import mono from '@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff?url';
import { parseTrueType, woffToSfnt, type Font } from './font';
import type { FontKey } from './document';

let loading: Promise<Record<FontKey, Font>> | null = null;

export function loadReportFonts(): Promise<Record<FontKey, Font>> {
  const one = async (url: string, name: string) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`The report font could not be loaded (${r.status}).`);
    return parseTrueType(await woffToSfnt(new Uint8Array(await r.arrayBuffer())), name);
  };
  loading ??= Promise.all([one(sans, 'IBMPlexSans'), one(semi, 'IBMPlexSans-SemiBold'), one(bold, 'IBMPlexSans-Bold'), one(mono, 'IBMPlexMono')])
    .then(([a, b, c, d]) => ({ sans: a, semi: b, bold: c, mono: d }))
    .catch((e: unknown) => { loading = null; throw e; });
  return loading;
}
