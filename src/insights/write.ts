/**
 * The on-device language model writes the insights. It is an ordinary small model (Qwen 2.5, 0.5 billion parameters, a
 * download of about 280 MB), run in the browser; nothing about the building leaves the device.
 *
 * What it can and cannot do was settled by trying it (20 and 21 December 2026). Given the results in any form and asked
 * what they mean, it copies figures and draws false conclusions from them, also with worked examples, with a step of
 * thinking first, or with the beginning of the answer written for it. Given a card with one finding, its cause and effect worked
 * out (notes.ts), and examples of the same kind of argument (examples.ts), it explains it well and in words of its own.
 * Given the finding in sentences it only repeats them. Left to its own words it goes wrong again, so a passage has to stay
 * close to the examples (`check`); one that does not is not kept, and it tries again.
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

/**
 * The examples whose card looks most like this one come last, nearest to the question. Where a kind has fewer than three,
 * one of another kind before them shows that the argument changes with the card.
 */
export function examplesFor(n: Note, seed = 0): { card: Card; say: string }[] {
  const own = EXAMPLES[n.kind] ?? [];
  const about = (c: Card): Set<string> => new Set(words([...c.data.map(([k, v]) => `${k} ${v}`), c.shows, c.todo].join(' ')));
  const mine = about(n.card);
  const alike = (c: Card): number => { const w = about(c); let both = 0; for (const x of w) if (mine.has(x)) both++; return both / (w.size + mine.size - both); };
  const turn = seed % Math.max(1, own.length);
  const nearest = [...own.slice(turn), ...own.slice(0, turn)].map((x) => ({ x, a: Math.round(10 * alike(x.card)) })).sort((p, q) => p.a - q.a).slice(-3).map((p) => p.x);
  const pool = Object.keys(EXAMPLES).filter((k) => k !== n.kind && REGION.has(k) === REGION.has(n.kind)).map((k) => EXAMPLES[k]![0]!);
  return [...Array.from({ length: Math.max(1, 3 - nearest.length) }, (_, k) => pool[(seed + 5 * k) % pool.length]!), ...nearest].slice(-3);
}
const REGION = new Set(['wait', 'early', 'meet', 'roads', 'cutoff', 'noroad', 'stayed', 'local', 'shelterFull', 'shelterNone', 'road']);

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
const words = (t: string): string[] => t.toLowerCase().match(/\p{L}[\p{L}’'-]*/gu) ?? [];
const stem = (w: string): string => w.replace(/[’']s$/, '').replace(/(?:ing|ed|es|s|ly|er|e)$/, '').replace(/(.)\1$/, '$1');

// How the worked examples of its kind put things, two and three words at a time. A figure and a name are written there as
// the row of the card they come from ("#1 instead of #0"), so the same words with another card's figures are the same phrase.
const UNITS = new Set(['seconds', 'second', 's', 'minutes', 'minute', 'min', 'hours', 'hour']);
const sentencesOf = (t: string): string[] => t.trim().split(/(?<=[.!?;:])\s+/).filter(Boolean);
const NAME = /\p{Lu}[\p{L}’'-]*(?: (?:\p{Lu}[\p{L}’'-]*|\d+[A-Z]?)(?![\p{L}\d]))*/gu;
function phrase(sentence: string, card: Card): string[] {
  const rows = card.data.map(([k, v]) => ({ text: `${k} ${v}`, n: [...numbers(v), ...numbers(k)] }));
  const row = (hit: (r: (typeof rows)[number]) => boolean, other: string): string => { const r = rows.findIndex(hit); return r < 0 ? other : String(r); };
  const t = sentence
    .replace(/(\d+) ?min(?:utes?)?(?: and)? (\d+)(?: ?s(?:ec(?:onds?)?)?\b)?/g, (_, m: string, x: string) => `${Number(m) * 60 + Number(x)}`)
    .replace(/^(\p{Lu})(?=\p{Ll}* (?!\p{Lu}|\d))/u, (c) => c.toLowerCase()) // the first word, unless it begins a name
    .replace(/\b(?:nobody|no difference)\b/gi, (m) => ` #${row((r) => r.text.endsWith(` ${m.toLowerCase()}`), '')} `) // a figure too: "nobody" is not 97
    .replace(NAME, (m) => ` @${row((r) => r.text.includes(m), cardText(card).includes(m) ? 'c' : '')} `);
  return ['^', ...(t.match(/[@#]\w*|\d[\d,]*(?:\.\d+)?|\p{L}[\p{L}’'-]*/gu) ?? []).flatMap((w) => {
    if (/^[@#]/.test(w)) return [w];
    if (/^\d/.test(w)) { const v = Number(w.replace(/,/g, '')); return [`#${row((r) => r.n.some((x) => Math.abs(x - v) < 1e-6), '')}`]; }
    const l = w.toLowerCase().replace(/’/g, "'");
    return UNITS.has(l) ? [] : [l];
  }), '$'];
}
const runs = (t: string[], n: number): string[] => Array.from({ length: Math.max(0, t.length - n + 1) }, (_, i) => t.slice(i, i + n).join(' '));
const learned = new Map<string, Set<string>>();
function phrasesOf(kind: string): Set<string> {
  let all = learned.get(kind);
  if (!all) learned.set(kind, (all = new Set((EXAMPLES[kind] ?? []).flatMap((x) => sentencesOf(x.say).flatMap((s) => { const t = phrase(s, x.card); return [...runs(t, 2), ...runs(t, 3)]; })))));
  return all;
}
/** Figures without digits: they stand in for one on the card and are never right ("a million" for 10,76,000). */
const COUNTS = /^(?:few|half|dozens?|hundreds?|thousands?|lakhs?|crores?|[mb]illions?|thirds?)$/;
/** The least share of a sentence that has to be put as in the examples or on the card, and the most words in a row that may not be. */
const CLOSE = { share: 0.7, stray: 2 } as const;

/**
 * What is wrong with a passage, or null. The model is small: with words of its own it soon says something else ("9,200 of
 * 57,700 are safe", of the people who are not). So it may change a word here and there and mix the examples of its kind,
 * and it is refused when a sentence leaves them, or puts a figure or a name where they have another one. Found by reading
 * 256 passages on 64 cards of eleven buildings and five disasters (22 December 2026).
 */
export function check(n: Note, text: string): string | null {
  const card = cardText(n.card), t = text.trim();
  if (t.length < 60 || t.length > 700) return 'length';
  if (!/[.!?]$/.test(t) || /[<>{}[\]*#`@^$]|https?:|\b(?:the card|to do:|shows:|topic:|the wider)/i.test(t)) return 'form';
  const have = numbers(card), got = numbers(t);
  // a difference of two of the figures ("saves 24 seconds") is worked out, not made up
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  for (const g of got) if (!have.some((h) => near(h, g)) && !have.some((a) => have.some((b) => near(Math.round((a - b) * 10) / 10, g)))) return `number ${g}`;
  if (have.length && !got.length) return 'no figures';
  const sentences = sentencesOf(t);
  if (new Set(sentences.map((x) => x.toLowerCase())).size < sentences.length) return 'repeats itself';
  const known = phrasesOf(n.kind);
  const onCard = new Set([n.card.topic, n.card.shows, n.card.todo, ...n.card.data.map(([k]) => k)].flatMap((l) => runs(phrase(l, n.card).slice(1, -1), 2)));
  for (const s of sentences) {
    const p = phrase(s, n.card), own = runs(p, 2).map((x) => !known.has(x) && !onCard.has(x));
    if (own.filter(Boolean).length > (1 - CLOSE.share) * own.length) return `not from the examples: ${s}`;
    const vague = words(s).find((w) => COUNTS.test(w) && ![...known].some((x) => x.split(' ').includes(w)));
    if (vague) return `a figure in words: ${vague}`;
    let row = 0;
    for (const x of own) { row = x ? row + 1 : 0; if (row > CLOSE.stray) return `wanders off: ${s}`; }
    for (let i = 1; i < p.length - 1; i++) {
      if (!/^[#@]/.test(p[i]!)) continue;
      const around = [p.slice(Math.max(0, i - 2), i + 1), p.slice(i - 1, i + 2), p.slice(i, i + 3)].filter((x) => x.length === 3);
      if (!around.some((x) => known.has(x.join(' '))) || own[i - 1] || own[i]) return `out of place: ${p.slice(i - 1, i + 2).join(' ')}`;
    }
  }
  const todo = new Set(words(n.card.todo).filter((w) => w.length > 3).map(stem)), does = new Set(words(t).map(stem));
  return todo.size && ![...todo].some((w) => does.has(w)) ? 'no advice' : null;
}

/** Its small slips in wording, not in content. */
const tidy = (t: string): string => t.replace(/\b[Tt]he (?:door|exit) (?:of |at )?(Exit [A-Z])/g, '$1').replace(/\bmeters?\b/g, (m) => (m.endsWith('s') ? 'metres' : 'metre')).replace(/"([^"]+?)([,.]?)"/g, '“$1”$2');

/** Runs the model once. */
async function say(e: Engine, n: Note, seed: number, temperature: number): Promise<string> {
  const clean = (t: string) => tidy(t.replace(/\s+/g, ' ').trim());
  const r = await e.chat.completions.create({ messages: messagesFor(n, seed), max_tokens: WRITER.maxTokens, temperature, seed, stream: true });
  if (!(Symbol.asyncIterator in r)) return clean(r.choices[0]?.message.content ?? '');
  let t = '';
  for await (const part of r) t += part.choices[0]?.delta.content ?? '';
  return clean(t);
}

/** How freely it writes, try by try: less and less, because it strays less then. */
const TRIES = [0.4, 0.3, 0.3, 0.2, 0.2, 0.1, 0.1, 0.1] as const;

/**
 * The model's passage. It gets several tries, a second or two each, because it is small and many of them go astray. The first
 * that holds is returned, else null: nothing is put in its place. No try is shown before it is checked, because a wrong
 * sentence is read as fast as a right one. `seed` differs from building to building.
 */
export async function writeUp(e: Engine, n: Note, seed = 1): Promise<string | null> {
  for (const [k, temperature] of TRIES.entries()) {
    const text = await say(e, n, seed + k, temperature);
    if (check(n, text) === null) return text;
  }
  return null;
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
