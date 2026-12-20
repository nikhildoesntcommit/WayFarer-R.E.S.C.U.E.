import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadModel, timeLeft } from '../download';

const BASE = 'https://models.example/m/';
const PART = 20 * 1024 * 1024;
const body = new Uint8Array(PART).map((_, i) => i % 251);

/** A cache store in memory, and a server with two parts. `cutAt`: the connection breaks after so many bytes of a part. */
function world(cutAt = Infinity) {
  const stores = new Map<string, Map<string, Response>>();
  const url = (k: RequestInfo | URL) => (typeof k === 'string' ? k : k instanceof URL ? k.href : k.url);
  const open = async (name: string) => {
    const m = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, m);
    return { match: async (k: string) => m.get(url(k))?.clone(), put: async (k: string, r: Response) => { m.set(url(k), new Response(await r.blob())); }, delete: async (k: string) => m.delete(url(k)), keys: async () => [...m.keys()].map((u) => ({ url: u })) };
  };
  const asked: string[] = [];
  const state = { cutAt };
  vi.stubGlobal('caches', { open });
  vi.stubGlobal('fetch', async (u: string, init?: { headers?: Record<string, string> }) => {
    const range = init?.headers?.Range;
    asked.push(`${u.slice(BASE.length)}${range ? ` ${range}` : ''}`);
    if (u.endsWith('.json')) return new Response(JSON.stringify({ records: [{ dataPath: 'a.bin', nbytes: PART }, { dataPath: 'b.bin', nbytes: PART }] }));
    let at = range ? Number(/\d+/.exec(range)![0]) : 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) {
      if (at >= state.cutAt) { c.error(new Error('connection lost')); return; }
      if (at >= PART) { c.close(); return; }
      c.enqueue(body.slice(at, at + 1024 * 1024)); at += 1024 * 1024;
    } });
    return new Response(stream, { status: range ? 206 : 200 });
  });
  return { stores, asked, state };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe('downloading the model', () => {
  it('says how far it is inside a part, not only when one is complete', async () => {
    world();
    const shares: number[] = [];
    await downloadModel(BASE, (p) => shares.push(p.share));
    expect(shares[0]).toBe(0);
    expect(shares[shares.length - 1]).toBe(1);
    expect([...shares].sort((a, b) => a - b)).toEqual(shares);
  });

  it('goes on from where it was cut off, and the parts come out whole', async () => {
    const w = world(17 * 1024 * 1024);
    await expect(downloadModel(BASE, () => undefined)).rejects.toThrow('connection lost');
    w.state.cutAt = Infinity;
    const shares: number[] = [];
    await downloadModel(BASE, (p) => shares.push(p.share));
    expect(shares[0]).toBeGreaterThan(0.3); // at once, not after the first part
    expect(w.asked.some((a) => /a\.bin bytes=\d+-/.test(a))).toBe(true);
    const model = w.stores.get('webllm/model')!;
    for (const f of ['a.bin', 'b.bin']) expect(Buffer.from(await model.get(BASE + f)!.clone().arrayBuffer()).equals(Buffer.from(body))).toBe(true);
    expect(w.stores.get('wayfarer-ai-pieces')!.size).toBe(0);
  });

  it('gives the time left only once the speed is known', () => {
    expect(timeLeft([{ t: 0, bytes: 0 }, { t: 500, bytes: 5 }], 100)).toBeUndefined();
    expect(timeLeft([{ t: 0, bytes: 0 }, { t: 10_000, bytes: 50 }], 100)).toBe(10);
  });
});
