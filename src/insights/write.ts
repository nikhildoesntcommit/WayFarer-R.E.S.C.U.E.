/**
 * The on-device language model writes the insights. It is an ordinary small model (Qwen 2.5, 0.5 billion parameters, a
 * download of about 280 MB), run in the browser; nothing about the building leaves the device.
 *
 * What it can and cannot do was settled by trying it (20 and 21 December 2026). Given the results in any form and asked
 * what they mean, it copies figures and draws false conclusions from them, also with worked examples, with a step of
 * thinking first, or with the beginning of the answer written for it. Given a card with one finding, its cause and effect worked
 * out (notes.ts), and examples of the same kind of argument (examples.ts), it explains it well and in words of its own.
 * Given the finding in sentences it only repeats them. A passage with a number that was never measured is not shown, and is
 * tried again; otherwise it may put things its own way.
 *
 * It has to run on an iPhone, which decides the size. Qwen 3.5 (0.8B), used on 20 and 21 December 2026, wrote better but
 * took up to 2.3 GB of graphics memory on the results page, and an iPhone closed it. This one takes up to 1 GB (both measured
 * in WebKit on a Mac).
 */
import { EXAMPLES, type Card } from './examples';
import { cardText, type Note } from './notes';

export const WRITER = { modelId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5', maxTokens: 170, downloadMB: 280, /** tokens: a card with its examples is under 1,000 */ context: 2048 } as const;
/** Where the model library keeps the model. */
const MODEL_CACHE = 'webllm/model';
/** Where this app's own download of 20 and 21 December 2026 kept unfinished parts. */
const PIECES_CACHE = 'wayfarer-ai-pieces';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

const SYSTEM = 'You are a fire safety adviser talking to the person who runs a place. You get a card with what a simulation of it showed. Explain it to them in two to four natural sentences: what is going on, why, and what to do. Speak to them as "you". Use the numbers and names on the card, and no others.';

/** The examples of the same kind come last, nearest to the question; one of another kind before them shows that the argument changes with the card. */
export function examplesFor(n: Note, seed = 0): { card: Card; say: string }[] {
  const own = EXAMPLES[n.kind] ?? [];
  const others = Object.entries(EXAMPLES).filter(([k]) => k !== n.kind).map(([, v]) => v[0]!);
  const region = REGION.has(n.kind);
  const pool = others.filter((_, k) => REGION.has(Object.keys(EXAMPLES).filter((x) => x !== n.kind)[k]!) === region);
  const turn = seed % Math.max(1, own.length);
  const mine = [...own.slice(turn), ...own.slice(0, turn)];
  return [...Array.from({ length: Math.max(1, 3 - mine.length) }, (_, k) => pool[(seed + 5 * k) % pool.length]!), ...mine].slice(-3);
}
const REGION = new Set(['wait', 'early', 'meet', 'roads', 'cutoff', 'noroad', 'local', 'shelterFull', 'shelterNone', 'road']);

export function messagesFor(n: Note, seed = 0): ChatMessage[] {
  return [{ role: 'system', content: SYSTEM }, ...examplesFor(n, seed).flatMap((x): ChatMessage[] => [{ role: 'user', content: cardText(x.card) }, { role: 'assistant', content: x.say }]), { role: 'user', content: cardText(n.card) }];
}

// ---------------------------------------------------------------------------------------------
// Is the passage about this card?
// ---------------------------------------------------------------------------------------------

/** Every number in a text. "2 min 9 s" is 129; the number in a name ("Class 2") belongs to the name. */
export function numbers(text: string): number[] {
  const t = text.replace(/(\d+) ?min(?:utes?)?(?: and)? (\d+)(?: ?s(?:ec(?:onds?)?)?\b)?/g, (_, m: string, s: string) => `${Number(m) * 60 + Number(s)}`).replace(/\b((?!(?:For|Of|Only|About|With|After|If|As|In|At|Some|Around|Another|Over|Nearly|Almost)\b)\p{Lu}[\p{L}’'-]*) \d+[A-Z]?\b(?!%|[.,]\d| ?(?:s|m|sec|seconds?|metres?|people|hours?|min)\b)/gu, '$1');
  return [...t.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => Number(m[0].replace(/,/g, '')));
}
const exitsIn = (t: string): Set<string> => new Set(t.match(/\bExit [A-Z]\d?\b/g) ?? []);
const words = (t: string): string[] => t.toLowerCase().match(/\p{L}[\p{L}’'-]*/gu) ?? [];
const stem = (w: string): string => w.replace(/[’']s$/, '').replace(/(?:ing|ed|es|s|ly|er|e)$/, '').replace(/(.)\1$/, '$1');
/** Everything an adviser says in the examples: a word from outside it and the card is one the model brought along. */
const known = new Set(Object.values(EXAMPLES).flat().flatMap((x) => words(`${cardText(x.card)} ${x.say}`)).map(stem));

/** The made-up places of the regional examples. */
const placesOfExamples = ['NH 90', 'Rampur', 'Sitapur'];

/**
 * What is wrong with a passage. `never`: it cannot be shown, because it is not prose, has a number or an exit that is not
 * on the card, or turns a comparison round. `doubt`: how far it seems to wander, 0 for not at all; of several tries the
 * one with the least is taken. Beyond that the model may put things its own way, and it may be mistaken: the page says so.
 */
export function check(n: Note, text: string): { never: string | null; doubt: number; why: string[] } {
  const card = cardText(n.card), t = text.trim();
  const never = (w: string) => ({ never: w, doubt: Infinity, why: [w] });
  if (t.length < 60 || t.length > 700) return never('length');
  if (!/[.!?]$/.test(t) || /[<>{}[\]*#`]|https?:|\b(?:the card|to do:|shows:|topic:)/i.test(t)) return never('form');
  const sentences = t.split(/(?<=[.!?])\s+/).map((x) => x.toLowerCase());
  if (new Set(sentences).size < sentences.length) return never('repeats itself');
  const have = numbers(card), got = numbers(t);
  // a difference of two of the figures ("saves 24 seconds") is worked out, not made up
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  for (const g of got) if (!have.some((h) => near(h, g)) && !have.some((a) => have.some((b) => near(Math.round((a - b) * 10) / 10, g)))) return never(`number ${g}`);
  const exits = exitsIn(card);
  for (const x of exitsIn(t)) if (!exits.has(x)) return never(x);
  // "95 seconds would become 64", "64 instead of 95": which way round
  const now = numbers(n.card.data.find(([k]) => k === 'now')?.[1] ?? '')[0];
  if (now !== undefined) {
    const flat = t.replace(/(\d),(\d)/g, '$1$2');
    for (const m of flat.matchAll(/(\d+(?:\.\d+)?)[^.;\d]{0,20}\binstead of (?:the usual )?(\d+(?:\.\d+)?)/g)) if (near(Number(m[1]), now) && have.some((h) => near(h, Number(m[2])))) return never('turned round');
    for (const m of flat.matchAll(/(\d+(?:\.\d+)?)(?: seconds| s)? (?:would |will )?(?:only )?(?:becomes?|turns? into|drops? to|to|into) (\d+(?:\.\d+)?)/g)) if (near(Number(m[2]), now) && !near(Number(m[1]), now)) return never('turned round');
  }
  // "of the 700 people, 900": a part larger than its whole
  for (const m of t.replace(/(\d),(?=\d)/g, '$1').matchAll(/\bof (?:the |all |your )*(\d+) people\b[^.;\d]{0,60}?(\d+)\b(?!\.\d| ?%| hours?| s)/gi)) if (Number(m[2]) > Number(m[1])) return never('a part larger than the whole');
  // a place of the examples ("NH 90 near Rampur") that is not on this card
  if (placesOfExamples.some((x) => t.includes(x) && !card.includes(x))) return never('a place from an example');
  // "twice as soon" with the figure of "twice as long", or the other way round
  const rows = n.card.data.flatMap(([k, v]) => { const w = /twice as (long|soon|quickly)/.exec(k)?.[1]; return w ? [{ w, v: numbers(v)[0] }] : []; });
  if (rows.length > 1) for (const m of t.replace(/(\d),(?=\d)/g, '$1').matchAll(/twice as (long|soon|quickly)[^.;\d]{0,60}?(\d+(?:\.\d+)?)/gi)) {
    const own = rows.find((r) => r.w === m[1]!.toLowerCase()), other = rows.find((r) => r.w !== m[1]!.toLowerCase());
    if (own && other?.v !== undefined && near(Number(m[2]), other.v) && own.v !== other.v) return never('turned round');
  }
  const why: string[] = [];
  if (/\b(?:nobody|no one) (?:would|will) (?:leave|get out|be safe)\b/i.test(t)) why.push('says nobody leaves');
  if (have.length && !got.length) why.push('no figures');
  // the words that turn the sense round when the card has nothing of the kind
  if (/\bno ?(?:one|body) (?:can|could)\b|\bcannot (?:leave|get out)\b/i.test(t) && !/nobody|do not get out|cannot|trap|no open road/i.test(card)) why.push('says somebody cannot');
  const mine = new Set(words(`${card} ${n.heading}`).map(stem));
  const fresh = words(t).filter((w) => w.length > 3 && !mine.has(stem(w)) && !known.has(stem(w)));
  if (fresh.length >= 3) why.push(`brings along: ${fresh.join(' ')}`);
  if (fresh.length >= 6) why.push('and much of it');
  const todo = new Set(words(n.card.todo).filter((w) => w.length > 3).map(stem)), does = new Set(words(t).map(stem));
  if (todo.size && ![...todo].some((w) => does.has(w))) why.push('no advice');
  return { never: null, doubt: why.length, why };
}

/** Its small slips in wording, not in content. */
const tidy = (t: string): string => t.replace(/\b[Tt]he (?:door|exit) (?:of |at )?(Exit [A-Z])/g, '$1').replace(/\bmeters?\b/g, (m) => (m.endsWith('s') ? 'metres' : 'metre')).replace(/"([^"]+?)([,.]?)"/g, '“$1”$2');

/** Runs the model once and hands on what it has written so far as it writes. */
async function say(e: Engine, n: Note, seed: number, temperature: number, onText: (t: string) => void): Promise<string> {
  const clean = (t: string) => tidy(t.replace(/\s+/g, ' ').trim());
  const r = await e.chat.completions.create({ messages: messagesFor(n, seed), max_tokens: WRITER.maxTokens, temperature, seed, stream: true });
  if (!(Symbol.asyncIterator in r)) { const t = clean(r.choices[0]?.message.content ?? ''); onText(t); return t; }
  let t = '';
  for await (const part of r) { t += part.choices[0]?.delta.content ?? ''; onText(clean(t)); }
  return clean(t);
}

/**
 * The model's passage. It gets a few tries, because it is small and some of them go astray; `onText` receives each one as
 * it is written. The first with nothing to doubt is kept, else the least doubtful, else null: nothing is put in its
 * place. `seed` differs from building to building.
 */
export async function writeUp(e: Engine, n: Note, seed = 1, onText: (t: string) => void = () => undefined): Promise<string | null> {
  let best: { text: string; doubt: number } | null = null;
  for (const [k, temperature] of [0.4, 0.3, 0.5, 0.2, 0.2].entries()) {
    if (k >= 4 && best) break;
    const text = await say(e, n, seed + k, temperature, onText);
    const c = check(n, text);
    if (c.never) continue;
    const { doubt } = c;
    if (!best || doubt < best.doubt) best = { text, doubt };
    if (doubt === 0) break;
  }
  return best?.text ?? null;
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

interface Whole { choices: { message: { content: string | null } }[] }
interface Part { choices: { delta: { content?: string | null } }[] }
export interface Engine { chat: { completions: { create: (a: unknown) => Promise<Whole | AsyncIterable<Part>> } }; unload?: () => Promise<void> }

/** In a test build only: a stand-in for the model, since the test browsers have no graphics card. */
interface Stand { downloaded: boolean; load: (onProgress: (share: number) => void) => Promise<Engine> }
const stand = (): Stand | undefined => (import.meta.env.VITE_DISABLE_LLM === '1' && typeof window !== 'undefined' ? (window as unknown as { __writer?: Stand }).__writer : undefined);

let engine: Promise<Engine> | null = null;

/**
 * The model needs a good deal of memory. A browser that cannot go on with it closes the page and opens it again, and the
 * results page would start the model again, round and round. So a mark is left while the model is loaded. If it is still
 * there when the app opens, and no other tab is using the model, the page was closed under it, and the model is not
 * started again unasked.
 */
const RUNNING = 'wayfarer.ai.running.2'; // 2: a crash of the larger model says nothing about this one
let letGo: (() => void) | null = null;
const mark = (on: boolean): void => { try { if (on) localStorage.setItem(RUNNING, '1'); else localStorage.removeItem(RUNNING); } catch { /* no storage, no model either */ } };
function running(on: boolean): void {
  mark(on);
  if (!on) { letGo?.(); letGo = null; return; }
  if (letGo || typeof navigator === 'undefined' || !navigator.locks) return;
  const held = new Promise<void>((done) => { letGo = done; });
  void navigator.locks.request(RUNNING, { mode: 'shared' }, () => held).catch(() => undefined);
}
if (typeof window !== 'undefined') {
  // leaving the page is not a crash, and neither is a tab that the phone closes in the background
  window.addEventListener('pagehide', () => { if (engine) mark(false); });
  document.addEventListener('visibilitychange', () => { if (engine) mark(document.visibilityState === 'visible'); });
}

/** Did the page go down the last time the model was loaded? */
export async function writerCrashed(): Promise<boolean> {
  try {
    if (localStorage.getItem(RUNNING) === null) return false;
    const held = (await navigator.locks?.query())?.held ?? [];
    return !held.some((l) => l.name === RUNNING);
  } catch {
    return false;
  }
}
export const forgetCrash = (): void => mark(false);

/** Does this browser have a usable WebGPU adapter (not just the API object)? Never throws. */
export async function writerSupported(): Promise<boolean> {
  try {
    if (import.meta.env.VITE_DISABLE_LLM === '1') return !!stand();
    if (typeof navigator === 'undefined' || typeof window === 'undefined' || !window.isSecureContext) return false;
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<{ features: { has: (f: string) => boolean } } | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    return !!adapter && adapter.features.has('shader-f16'); // the model is stored in half precision
  } catch {
    return false;
  }
}

/**
 * Frees the room taken by what is no longer used: the larger model of 20 and 21 December 2026 (450 MB), and parts stored
 * by the download the app then had of its own, which Safari could not read back. Those have no address of their own;
 * what the library stores is the answer of the server, which has one.
 */
export async function removeOldModels(): Promise<void> {
  try {
    if (import.meta.env.VITE_DISABLE_LLM === '1') return;
    await caches.delete(PIECES_CACHE);
    for (const name of [MODEL_CACHE, 'webllm/config', 'webllm/wasm']) {
      if (!(await caches.has(name))) continue;
      const cache = await caches.open(name);
      for (const k of await cache.keys()) if (k.url.includes('Qwen3.5') || (k.url.includes(WRITER.modelId) && !(await cache.match(k))?.url)) await cache.delete(k);
    }
  } catch { /* the download is offered again if anything is missing */ }
}

/** Every part of the model is on this device. A download that was cut short leaves some of them, and that is not enough. */
export async function writerDownloaded(): Promise<boolean> {
  try {
    if (import.meta.env.VITE_DISABLE_LLM === '1') return !!stand()?.downloaded;
    if (!(await caches.has(MODEL_CACHE))) return false;
    const cache = await caches.open(MODEL_CACHE);
    const urls = (await cache.keys()).map((k) => k.url).filter((u) => u.includes(WRITER.modelId));
    const index = urls.find((u) => /(?:ndarray|tensor)-cache\.json$/.test(u));
    if (!index) return false;
    const parts = ((await (await cache.match(index))!.json()) as { records: { dataPath: string }[] }).records.map((r) => r.dataPath);
    return parts.length > 0 && parts.every((p) => urls.some((u) => u.endsWith(`/${p}`)));
  } catch {
    return false;
  }
}

/** Take the model off this device and give its room back. */
export async function removeWriter(): Promise<void> {
  await unloadWriter();
  const s = stand();
  if (s) { s.downloaded = false; return; }
  const webllm = await import('@mlc-ai/web-llm');
  await webllm.deleteModelAllInfoInCache(WRITER.modelId);
  // what an unfinished download leaves behind
  const cache = await caches.open(MODEL_CACHE);
  for (const k of await cache.keys()) if (k.url.includes(WRITER.modelId)) await cache.delete(k);
  await caches.delete(PIECES_CACHE);
}

/** Starts the model, which the library downloads first if it is not here yet. */
export function loadWriter(onProgress: (share: number) => void = () => undefined): Promise<Engine> {
  if (!engine) running(true);
  engine ??= (async () => {
    const s = stand();
    if (s) { const e = await s.load(onProgress); s.downloaded = true; return e; }
    const webllm = await import('@mlc-ai/web-llm');
    return (await webllm.CreateMLCEngine(WRITER.modelId, { initProgressCallback: (p: { progress: number }) => onProgress(p.progress) }, { context_window_size: WRITER.context })) as unknown as Engine;
  })();
  engine.catch(() => { engine = null; running(false); });
  return engine;
}

/** Give the memory back: the model takes up to 1 GB of it, and a simulation may be next. */
export async function unloadWriter(): Promise<void> {
  const e = engine;
  engine = null;
  if (!e) return;
  try { await (await e).unload?.(); } catch { /* it is gone either way */ }
  if (!engine) running(false);
}
