/**
 * Fetches the parts of the on-device model into the cache the model library reads (`webllm/model`), and says how far it
 * is byte by byte. The library's own download reports only when a whole part has arrived, and the largest is 127 MB: the
 * figure stood at 0% for over a minute and looked broken (until 20 December 2026). Parts already here are kept, so a
 * download that was cut short goes on from where it was, give or take 8 MB.
 */
export interface Progress { /** 0 to 1 */ share: number; /** seconds still to go at the speed of the last few seconds; undefined until that is known */ leftS?: number }

export const MODEL_CACHE = 'webllm/model';
/** Pieces of the parts that are still arriving. Emptied as each part is complete. */
export const PIECES_CACHE = 'wayfarer-ai-pieces';
const PIECE = 8 * 1024 * 1024;
const AT_ONCE = 3;
/** No byte for this long means the connection is gone, not slow. */
const STALLED_MS = 45_000;

/** Seconds left, from the last few seconds of arrivals. Pure, for the tests. */
export function timeLeft(samples: readonly { t: number; bytes: number }[], total: number): number | undefined {
  const a = samples[0], z = samples[samples.length - 1];
  if (!a || !z || z.t - a.t < 3000 || z.bytes <= a.bytes) return undefined;
  return ((total - z.bytes) * (z.t - a.t)) / (z.bytes - a.bytes) / 1000;
}

export async function downloadModel(base: string, onProgress: (p: Progress) => void): Promise<void> {
  const cache = await caches.open(MODEL_CACHE);
  const stop = new AbortController();
  const indexUrl = new URL('tensor-cache.json', base).href;
  let index = await cache.match(indexUrl);
  if (!index) {
    const r = await fetch(indexUrl, { signal: stop.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    await cache.put(indexUrl, r);
    index = (await cache.match(indexUrl))!;
  }
  const records = ((await index.json()) as { records: { dataPath: string; nbytes: number }[] }).records;
  const total = records.reduce((a, r) => a + r.nbytes, 0);
  const here = new Set((await cache.keys()).map((k) => k.url));
  const parts = records.map((r) => ({ url: new URL(r.dataPath, base).href, nbytes: r.nbytes }));
  const pieces = await caches.open(PIECES_CACHE);
  const pieceUrl = (url: string, k: number) => `${url}?piece=${k}`;
  /** how much of each unfinished part is here: whole pieces, in order from its start */
  const saved = new Map<string, Blob[]>();
  for (const p of parts) if (!here.has(p.url)) {
    const list: Blob[] = [];
    for (let m = await pieces.match(pieceUrl(p.url, 0)); m; m = await pieces.match(pieceUrl(p.url, list.length))) list.push(await m.blob());
    saved.set(p.url, list);
  }
  const size = (b: Blob[]) => b.reduce((a, x) => a + x.size, 0);
  let got = parts.reduce((a, p) => a + (here.has(p.url) ? p.nbytes : size(saved.get(p.url)!)), 0);
  const samples: { t: number; bytes: number }[] = [];
  let last = 0, heard = performance.now();
  const say = (force = false) => {
    const now = performance.now();
    if (!force && now - last < 250) return;
    last = now;
    samples.push({ t: now, bytes: got });
    while (samples.length > 2 && now - samples[0]!.t > 12_000) samples.shift();
    onProgress({ share: total > 0 ? Math.min(1, got / total) : 0, leftS: timeLeft(samples, total) });
  };
  say(true);
  const watch = setInterval(() => { if (performance.now() - heard > STALLED_MS) stop.abort(new Error('The download stalled.')); }, 5000);
  const todo = parts.filter((p) => !here.has(p.url));
  const worker = async () => {
    for (let p = todo.shift(); p; p = todo.shift()) {
      const list = saved.get(p.url)!;
      const drop = () => { got -= size(list); list.length = 0; };
      let r: Response | null = null;
      if (size(list) > 0 && size(list) < p.nbytes) {
        // the rest of it; a server that will not continue sends it all again
        r = await fetch(p.url, { signal: stop.signal, headers: { Range: `bytes=${size(list)}-` } }).catch((e: unknown) => { if (stop.signal.aborted) throw e; return null; });
        if (r?.status !== 206) { drop(); if (r?.status !== 200) r = null; }
      }
      if (size(list) < p.nbytes) {
        r ??= await fetch(p.url, { signal: stop.signal });
        if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
        const reader = r.body.getReader();
        let bits: BlobPart[] = [], held = 0;
        const put = async () => {
          const piece = new Blob(bits);
          bits = []; held = 0;
          await pieces.put(pieceUrl(p!.url, list.length), new Response(piece));
          list.push(piece);
        };
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bits.push(value as BlobPart);
          held += value.byteLength;
          got += value.byteLength;
          heard = performance.now();
          say();
          if (held >= PIECE) await put();
        }
        if (held > 0) await put();
      }
      const blob = new Blob(list, { type: 'application/octet-stream' });
      if (blob.size !== p.nbytes) for (let k = 0; k < list.length; k++) await pieces.delete(pieceUrl(p.url, k));
      if (blob.size !== p.nbytes) throw new Error('A part of the download is incomplete.');
      await cache.put(p.url, new Response(blob));
      for (let k = 0; k < list.length; k++) await pieces.delete(pieceUrl(p.url, k));
      saved.delete(p.url);
      heard = performance.now();
    }
  };
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    say(true);
  } catch (e) {
    stop.abort(); // the other parts stop with it
    throw e;
  } finally {
    clearInterval(watch);
  }
}
