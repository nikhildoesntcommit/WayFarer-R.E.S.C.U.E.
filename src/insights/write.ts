/**
 * The on-device language model writes the insights. It is an ordinary small model (Qwen 2.5, 0.5 billion parameters, a
 * download of about 280 MB), run in the browser; nothing about the building leaves the device.
 *
 * What it is and is not trusted with was settled by trying it (20 December 2026). Given the raw results, every model small
 * enough to run here copied the figures and drew false conclusions from them. Given one subject at a time with what follows
 * from the figures already worked out (notes.ts), this one writes it up faithfully. `problemWith` compares each passage
 * with its note before anything is shown. A passage that fails is tried again, and then left out: the page still has every
 * measurement, and nothing that reads like a filled-in form takes its place.
 *
 * It has to run on an iPhone, which decides the size. Qwen 3.5 (0.8B), used on 20 and 21 December 2026, wrote better but
 * took up to 2.3 GB of graphics memory on the results page, and an iPhone closed it. This one takes up to 1 GB (both measured
 * in WebKit on a Mac), and 19 of 23 of its passages on five of the examples said what their notes say.
 */
import { noteText, type Note } from './notes';

export const WRITER = { modelId: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', name: 'Qwen 2.5', maxTokens: 170, downloadMB: 280, /** tokens: a note with its examples is under 1,000 */ context: 2048 } as const;
/** Where the model library keeps the model. */
const MODEL_CACHE = 'webllm/model';
/** Where this app's own download of 20 and 21 December 2026 kept unfinished parts. */
const PIECES_CACHE = 'wayfarer-ai-pieces';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

const SYSTEM = 'You are a fire safety adviser talking to the person who runs a building. You get a note about one thing a simulation of their building showed. Say it in your own words, in two to four short, natural sentences, as you would to their face. Start with what matters most and end with what to do. Speak to them as "you". Keep every number, every name and what each number means exactly as in the note. Add nothing that is not in the note.';

const SHOTS: [string, string][] = [
  ['An average person spends 4 seconds getting ready, 31 seconds walking and 9 seconds waiting behind others. Walking takes the most time, so the distance to the exits decides how long this takes, not the doors. Wider doors would not help much; a closer exit would.',
    'It is the distance that slows you down here, not the doors. An average person spends 31 seconds walking, against 4 seconds getting ready and 9 seconds waiting behind others. Wider doors would not help much, so if you ever add something, make it a closer exit.'],
  ['45 people leave by Exit D (beside Kitchen 1) and 12 people leave by Exit C (on the left). People wait 14 seconds at Exit D and 2 seconds at Exit C. Exit D is crowded while Exit C has room to spare. Tell the people in Kitchen 2 to leave by Exit C, and test it in a drill.',
    'Exit C on the left has room to spare: only 12 people leave that way, and they wait 2 seconds. Exit D beside Kitchen 1 is crowded, with 45 people and a wait of 14 seconds. Ask the people in Kitchen 2 to leave by Exit C, and test it in a drill.'],
  ['The last of the 20 children is out after 48 seconds. The last of the adults is out after 35 seconds. They walk more slowly. Seat them nearest an exit and decide who helps them.',
    'The children are the last to get out, after 48 seconds. The last of the adults is out after 35 seconds. The children walk more slowly, so seat them nearest an exit and decide now who helps them.'],
];

export function messagesFor(n: Note): ChatMessage[] {
  return [{ role: 'system', content: SYSTEM }, ...SHOTS.flatMap(([u, a]): ChatMessage[] => [{ role: 'user', content: u }, { role: 'assistant', content: a }]), { role: 'user', content: noteText(n) }];
}

// ---------------------------------------------------------------------------------------------
// Does the passage say what the note says?
// ---------------------------------------------------------------------------------------------

/** Judgements a passage may only repeat, never add: they are claims about the figures. */
const JUDGES = ['better', 'best', 'worse', 'worst', 'significantly', 'considerably', 'dramatically', 'greatly', 'huge', 'safe', 'safer', 'unsafe', 'dangerous', 'impossible', 'always', 'guarantee', 'law', 'legal', 'code', 'regulations', 'die', 'death', 'deaths', 'killed', 'fastest', 'slowest', 'equal', 'equally', 'win', 'wins', 'good', 'perfect', 'fine'];
/** Words that carry no facts: a passage may use them freely. */
const FREE = new Set(('a an the this that these those it its is are was were be been being to of in on at by for from with without and or but so because since if when while as then than only just also even still not no nor do does did done have has had will would can could may might must one ones all both each every any some many most more less few your you they them their there here who which what how out up down into over under after before until your own building people person everyone everybody anyone time times takes take taking took using use used uses leaves leave leaving left get gets getting got goes go going make makes making made means mean same other others another instead once now usual usually normal normally compared rather than through behind same way ways happens alone own together against about around need needs needed want think keep sure help helps helps simulation shows show shown end ends always lose lost slow slows slowed slower quick quickly soon enough long longer much very too main mainly reason spend spends spent start starts minute minutes min second seconds metre metres meter meters square scenario case extra difference simply here now try ask tell so far ever instead big biggest most half part wide width only').split(' '));
FREE.delete('always');

const stem = (w: string): string => w.toLowerCase().replace(/[’']s$/, '').replace(/(?:ing|ed|es|s|ly|er|e)$/, '').replace(/(.)\1$/, '$1');
const words = (t: string): string[] => t.match(/[A-Za-z][A-Za-z’'-]*/g) ?? [];

/** Every figure in a text with its unit, and the clause and sentence it stands in. Minutes and seconds become seconds. */
export function figures(text: string): { n: string; unit: string; clause: string; sentence: string }[] {
  const t = text.replace(/(\d+) ?min(?:utes?)?(?: and)? (\d+) ?s(?:ec(?:onds?)?)?\b/g, (_, m: string, s: string) => `${Number(m) * 60 + Number(s)} seconds`).replace(/(\d+) ?min(?:utes?)?\b/g, (_, m: string) => `${Number(m) * 60} seconds`);
  return t.split(/(?<!\d)[.!?]|[.!?](?!\d)/).flatMap((sentence) => sentence.split(/(?<!\d)[,;:]|[,;:](?!\d)|\b(?:while|whereas|but|because|since|and|against|compared)\b/i).flatMap((clause) => [...clause.matchAll(/\d[\d,]*(?:\.\d+)?/g)]
    // the number in a name ("Class 2") is part of the name
    .filter((m) => !/[A-Z][\w’'-]* $/.test(clause.slice(0, m.index)) || /^ ?(?:%|s\b|sec|m\b|people)/.test(clause.slice(m.index + m[0].length)))
    .map((m) => {
      const rest = clause.slice(m.index + m[0].length);
      const unit = /^ ?(?:%|per ?cent)/i.test(rest) ? '%' : /^[ -]?(?:s\b|sec)/i.test(rest) ? 's' : /^ ?(?:m\b|met(?:er|re)s?\b)/i.test(rest) ? 'm' : /^ ?hours?/i.test(rest) ? 'h' : '';
      return { n: String(Number(m[0].replace(/,/g, ''))), unit, clause, sentence };
    })));
}

const exitsIn = (t: string): Set<string> => new Set(t.match(/\bExit [A-Z]\d?\b/g) ?? []);
const NEGATIVE = /\b(?:no|not|nothing|never|without|cannot|nobody|none|neither)\b|n[’']t\b/gi;

/** True as far as it goes, but general: the only fault that does not keep a passage off the page. */
const NO_FIGURES = 'no figures';

/** Null if the passage may be shown, else what is wrong with it. */
export function problemWith(n: Note, text: string): string | null {
  const note = noteText(n);
  const t = text.trim();
  if (t.length < 40 || t.length > note.length * 1.6 + 80) return 'length';
  if (!/[.!]$/.test(t) || /[<>{}[\]*#`]|https?:|\b(?:so|advice|average person|note):|\bthe (?:note|facts)\b/i.test(t)) return 'form';
  const have = figures(note), got = figures(t);
  const known = exitsIn(note), said = exitsIn(t);
  for (const g of got) {
    if (!have.some((h) => h.n === g.n && h.unit === g.unit)) return `figure ${g.n} ${g.unit}`;
    // it stands with what it belongs to: in its own clause, or failing that in its sentence
    const mine = n.ties.filter(([f]) => f === g.n).map(([, w]) => w);
    if (!mine.length) continue;
    const others = n.ties.some(([f, w]) => f !== g.n && w.test(g.clause));
    const alone = figures(g.clause).length === 1;
    if (mine.some((w) => w.test(g.clause)) && !(others && alone)) continue;
    if (others) return `${g.n} with the wrong thing`;
    // another exit in that sentence could be the one it is taken to belong to
    const rival = [...exitsIn(g.sentence)].some((e) => known.has(e) && !mine.some((w) => w.test(e)));
    if (rival || !mine.some((w) => w.test(g.sentence))) return `${g.n} on its own`;
  }
  // every exit the advice names
  for (const e of said) if (!known.has(e)) return e;
  for (const e of exitsIn(n.advice)) if (!said.has(e)) return `missing ${e}`;
  const said2 = new Set(words(t.toLowerCase())), had = new Set(words(`${note} ${n.heading}`.toLowerCase()));
  for (const w of JUDGES) if (said2.has(w) && !had.has(w)) return `adds "${w}"`;
  // a "not" lost or gained turns a sentence round
  const nots = (x: string) => x.match(NEGATIVE)?.length ?? 0;
  if (nots(note) === 0 && nots(t) > 0) return 'negative added';
  if (nots(note) > 0 && nots(t) === 0) return 'negative lost';
  // the advice is all there
  const todo = new Set(words(n.advice).filter((w) => !FREE.has(w.toLowerCase())).map(stem)), does = new Set(words(t).map(stem));
  if ([...todo].filter((w) => does.has(w)).length < 0.7 * todo.size) return 'advice changed';
  // or turned into its opposite
  const forbids = /\b(?:do not|don[’']t|never|avoid|no need to|instead of|rather than)\b/gi;
  for (const f of t.match(forbids) ?? []) if (!note.toLowerCase().includes(f.toLowerCase())) return `adds "${f}"`;
  // little that the note does not say
  const stems = new Set(words(`${note} ${n.heading}`).map(stem));
  const content = words(t).filter((w) => !FREE.has(w.toLowerCase()));
  const fresh = content.filter((w) => !stems.has(stem(w)));
  if (fresh.length > Math.max(3, 0.25 * content.length)) return `adds: ${fresh.join(' ')}`;
  // it is about this building: at least one of the figures, if there are any. Last, because `writeUp` may let it pass
  if (have.length && !got.length) return NO_FIGURES;
  return null;
}

/** Its small slips in wording, not in content. */
const tidy = (t: string): string => t.replace(/\bWider (?=both|it\b|Exit)/g, 'Widen ').replace(/\b[Tt]he (?:door|exit) (?:of |at )?(Exit [A-Z])/g, '$1').replace(/\bmeters?\b/g, (m) => (m.endsWith('s') ? 'metres' : 'metre')).replace(/"([^"]+?)([,.]?)"/g, '“$1”$2');

/** How much of the note is repeated word for word, 0 to 1 (runs of four words). */
export function copied(note: string, text: string): number {
  const runs = (x: string) => { const w = words(x.toLowerCase()); return w.slice(3).map((_, k) => w.slice(k, k + 4).join(' ')); };
  const had = new Set(runs(note)), got = runs(text);
  return got.length ? got.filter((r) => had.has(r)).length / got.length : 1;
}

/** The model's passage, or null when no try said what the note says. Of those that do, the one most in its own words. `seed` differs from building to building. */
export async function writeUp(e: Engine, n: Note, seed = 1): Promise<string | null> {
  let best: { text: string; copied: number } | null = null, general: string | null = null;
  // more freedom than this made livelier sentences and wrong advice
  for (const [k, temperature] of [0.5, 0.5, 0.3, 0.1].entries()) {
    if (k >= 2 && (best ?? general)) break;
    const r = await e.chat.completions.create({ messages: messagesFor(n), max_tokens: WRITER.maxTokens, temperature, seed: seed + k });
    const text = (r.choices[0]?.message.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\s+/g, ' ').trim();
    const wrong = problemWith(n, text);
    if (wrong === NO_FIGURES) general ??= tidy(text);
    if (wrong) continue;
    const c = copied(noteText(n), text);
    if (!best || c < best.copied) best = { text: tidy(text), copied: c };
    if (best.copied < 0.7) break;
  }
  return best?.text ?? general;
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

export interface Engine { chat: { completions: { create: (a: unknown) => Promise<{ choices: { message: { content: string | null } }[] }> } }; unload?: () => Promise<void> }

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
