/**
 * The on-device language model puts the insights into words. It is an ordinary small model (Qwen 3.5, 0.8 billion
 * parameters, a download of about 450 MB), run in the browser; nothing about the building leaves the device.
 *
 * What it is and is not trusted with was settled by trying it (20 December 2026). Given the raw results, every model small
 * enough to run here copied the figures and drew false conclusions from them. Given one finding at a time with its reason
 * already worked out, this one writes it up faithfully. So the conclusions come from the experiments (reason.ts), the model
 * writes them up, what to do is always in the app's own words, and `problemWith` compares the meaning of each figure before
 * anything is shown. A write-up that fails is tried once more and then dropped in favour of the app's own sentences.
 *
 * Also tried on the same notes: Gemma 3 (1B) and Qwen 2.5 (1.5B) left many of them unanswered; Qwen 3.5 (2B) is three
 * times the download, slower, and added judgements of its own ("26 seconds, which is better than 30").
 */
import type { Insight } from './reason';
import { textOf } from './reason';

export const WRITER = { modelId: 'Qwen3.5-0.8B-q4f16_1-MLC', name: 'Qwen 3.5', maxTokens: 150, downloadMB: 450 } as const;

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }

const SYSTEM = 'You are a fire safety adviser talking to the person who runs a building. You get a note about one finding from a simulation of their building. Say it in your own words in two or three short, natural sentences, as you would to their face: what was found, and why. Speak to them as "you". Keep every number, every name and what each number means exactly as in the note. If the note says "longer", say "longer". Add nothing that is not in the note, and do not give advice.';

const SHOTS: [string, string][] = [
  ['Building: Library.\nFound: Widening only the front door saves 4 seconds, and widening only the hall door saves 2 seconds, but doing both saves 15 seconds.\nWhy: There are two queues, one after the other. Fix only one and people reach the other sooner and wait there instead.',
    'If you widen the front door alone you save 4 seconds, and the hall door alone saves 2 seconds. Widen both and you save 15 seconds. There are two queues here, so fixing one only sends people into the other sooner.'],
  ['Building: Canteen.\nFound: With Exit B (beside Kitchen 1) locked, the building takes 31 seconds longer to empty. With Exit A (on the left) locked, it takes only 3 seconds longer.\nWhy: Exit A then has to take all 60 people instead of 14.',
    'If Exit B beside Kitchen 1 is locked, it takes 31 seconds longer to empty your building, because Exit A then has to take all 60 people instead of 14. If Exit A on the left is locked, it takes only 3 seconds longer.'],
  ['Building: Gym.\nFound: With 20 more people it takes 8 seconds longer, about 4 seconds for every 10 people.\nWhy: The doors are already busy, so anyone extra joins the back of a queue.',
    'Your doors are already busy, so anyone extra ends up at the back of a queue. Let in 20 more people and it takes 8 seconds longer to get everyone out, about 4 seconds for every 10 people.'],
];

export const noteOf = (i: Insight, building: string): string => `Building: ${building}.\nFound: ${i.points.found}${i.points.why ? `\nWhy: ${i.points.why}` : ''}`;

export function messagesFor(i: Insight, building: string): ChatMessage[] {
  return [{ role: 'system', content: SYSTEM }, ...SHOTS.flatMap(([u, a]): ChatMessage[] => [{ role: 'user', content: u }, { role: 'assistant', content: a }]), { role: 'user', content: noteOf(i, building) }];
}

// ---------------------------------------------------------------------------------------------
// Does the write-up say what the note says?
// ---------------------------------------------------------------------------------------------

type Sense = 'longer' | 'shorter' | 'plain';
const LONGER = /\b(longer|costs?|slower|later|extra|adds?|added|delays?|after everyone|more time|additional)\b/i;
const SHORTER = /\b(sav(?:es?|ing|ed)|sooner|faster|quicker|earlier|shorter|gains?|less time)\b/i;
/** Judgements a write-up may only repeat, never add: they are claims about the figures. */
const JUDGES = ['only', 'just', 'better', 'best', 'worse', 'worst', 'significantly', 'considerably', 'dramatically', 'greatly', 'huge', 'safe', 'safer', 'unsafe', 'dangerous', 'impossible', 'always', 'guarantee'];
/** Words that carry no facts: a write-up may use them freely. */
const FREE = new Set(('a an the this that these those it its is are was were be been being to of in on at by for from with without and or but so because since if when while as then than only just also even still not no nor do does did done have has had will would can could may might must one ones all both each every any some many most more less few your you their they them there here who which what how out up down into over under after before until your own building people person everyone everybody anyone time times takes take taking took using use used uses leaves leave leaving left get gets getting got goes go going make makes making made means mean same other others another instead once now usual usually normal normally compared rather than through behind same way ways happens alone own together').split(' '));

const stem = (w: string): string => w.toLowerCase().replace(/[’']s$/, '').replace(/(?:ing|ed|es|s|ly|er|e)$/, '').replace(/(.)\1$/, '$1');
const words = (t: string): string[] => t.match(/[A-Za-z][A-Za-z’'-]*/g) ?? [];

/** Every figure in a text, with whether it is a time and whether it is said to be longer or shorter than usual. */
export function figures(text: string): { n: string; time: boolean; sense: Sense }[] {
  const t = text.replace(/(\d+) ?min(?:utes?)?(?: and)? (\d+) ?s(?:ec(?:onds?)?)?\b/g, (_, m: string, s: string) => `${Number(m) * 60 + Number(s)} seconds`).replace(/(\d+) ?min(?:utes?)?\b/g, (_, m: string) => `${Number(m) * 60} seconds`);
  // a clause ends at punctuation or at a word that turns to something else
  return t.split(/(?<!\d)[.,;:]|[.,;:](?!\d)|\b(?:while|whereas|but|because|since|and|against|compared)\b/i).flatMap((clause) => {
    const out: { n: string; time: boolean; sense: Sense }[] = [];
    for (const m of clause.matchAll(/\d[\d,]*(?:\.\d+)?/g)) {
      const rest = clause.slice(m.index + m[0].length);
      const time = /^ ?(?:s\b|sec)/i.test(rest);
      const up = LONGER.test(clause), down = SHORTER.test(clause);
      // "to 50 seconds" states a total, whatever else the clause says
      const total = time && /\bto (?:only |just |about |roughly )?$/i.test(clause.slice(0, m.index));
      out.push({ n: String(Number(m[0].replace(/,/g, ''))), time, sense: !time || total || up === down ? 'plain' : up ? 'longer' : 'shorter' });
    }
    return out;
  });
}

/** Figures that are set against each other or said to be everybody. */
const pairs = (t: string): string[] => {
  const x = t.replace(/(\d),(\d)/g, '$1$2');
  const out: string[] = [];
  for (const [word, tag] of [['instead of', '/'], ['rather than', '/'], ['up from', '^'], ['of the', '%'], ['of', '%']] as const) {
    for (const m of x.matchAll(new RegExp(`\\b${word} (?:the (?:usual )?)?(\\d+)\\b`, 'g'))) {
      if (tag === '%' && /instead $/.test(x.slice(0, m.index))) continue;
      out.push(`${x.slice(0, m.index).match(/\d+(?:\.\d+)?/g)?.pop() ?? ''}${tag}${m[1]}`);
    }
  }
  for (const m of x.matchAll(/\ball (?:the |of the )?(\d+)/g)) out.push(`all ${m[1]}`);
  return out;
};

const exitsIn = (t: string): Set<string> => new Set(t.match(/\bExit [A-Z]\d?\b/g) ?? []);
const NEGATIVE = /\b(?:no|not|nothing|never|without|cannot|nobody|none)\b|n[’']t\b/gi;

/** Null if the write-up may be shown, else what is wrong with it. */
export function problemWith(i: Insight, text: string): string | null {
  const note = textOf(i);
  const t = text.trim();
  if (t.length < 40 || t.length > note.length * 1.7 + 60) return 'length';
  if (!/[.!]$/.test(t) || /[<>{}[\]*#`]|https?:|\b(?:note|found|why|building):|\bnote\b/i.test(t)) return 'form';
  const have = figures(note), got = figures(t);
  for (const g of got) {
    const same = have.filter((h) => h.n === g.n && h.time === g.time);
    if (!same.length) return `figure ${g.n}`;
    if (g.time && !same.some((h) => h.sense === g.sense)) return `sense of ${g.n}`;
  }
  // every figure of the finding itself is there
  for (const h of figures(i.points.found)) if (h.time && !got.some((g) => g.n === h.n)) return `missing ${h.n}`;
  const ex = exitsIn(note), said = exitsIn(t);
  for (const e of said) if (!ex.has(e)) return e;
  for (const e of exitsIn(i.points.found)) if (!said.has(e)) return `missing ${e}`;
  // the same exits go with the same times ("Exit B locked, 50 seconds longer")
  const parts = (x: string): string[] => x.split(/(?<!\d)\.|\.(?!\d)|;|, and\b|\b(?:while|whereas|but|against|because|since|so|as)\b/i);
  const exitsWith = (x: string, n: string): string => {
    const found = parts(x).filter((q) => figures(q).some((f) => f.time && f.n === n && f.sense !== 'plain')).flatMap((q) => [...exitsIn(q)]);
    return [...new Set(found)].sort().join();
  };
  for (const g of got) if (g.time && g.sense !== 'plain' && exitsWith(note, g.n) !== exitsWith(t, g.n)) return `exits with ${g.n}`;
  // figures that are compared are the same two, the same way round: "124 people instead of 60", "36, up from 11"
  const known2 = new Set(pairs(note));
  for (const q of pairs(t)) if (!known2.has(q)) return `pair ${q}`;
  // whoever or whatever is named in the finding is named as often
  for (const name of new Set(i.points.found.replace(/\([^)]*\)/g, '').match(/“[^”]+”|\b[A-Z][a-z]+ \d+\b/g) ?? [])) {
    const bare = name.replace(/[“”]/g, '');
    const count = (x: string) => x.toLowerCase().split(bare.toLowerCase()).length - 1;
    if (count(t) < count(i.points.found.replace(/\([^)]*\)/g, ''))) return `missing ${bare}`;
  }
  // "locked" is said of each exit it is true of, and "no clear difference" stays that
  const many = (x: string, re: RegExp) => x.match(re)?.length ?? 0;
  if (many(t, /\block(?:ed|ing)?\b/gi) < many(i.points.found, /\blocked\b/gi)) return 'missing locked';
  if (/no clear difference/.test(note) !== /no (?:clear|real) difference/.test(t)) return 'difference';
  if (/\blonger to (?!empty|get|clear|leave|evacuate)/i.test(t)) return 'longer to what';
  // the exit that is lost cannot be the one that takes the crowd
  for (const part of t.split(/(?<!\d)\.|\.(?!\d)/)) {
    const lost = /(Exit [A-Z]\d?)\b[^.;]*?\b(?:locked|lost|closed|shut)\b/.exec(part)?.[1] ?? /\b(?:lose|losing|locking|lock|closing)\b[^.;]*?(Exit [A-Z]\d?)\b/i.exec(part)?.[1];
    if (lost && new RegExp(`${lost}\\b(?: then| alone| now)? (?:has|have|must|will|would|takes|needs)\\b`).test(part.replace(/\([^)]*\)/g, ''))) return `${lost} both lost and used`;
  }
  // a judgement the note does not make
  const said2 = new Set(words(t.toLowerCase())), had = new Set(words(`${note} ${i.title}`.toLowerCase()));
  for (const w of JUDGES) if (said2.has(w) && !had.has(w)) return `adds "${w}"`;
  // a "not" lost or gained turns a sentence round
  if ((note.match(NEGATIVE)?.length ?? 0) === 0 && (t.match(NEGATIVE)?.length ?? 0) > 0) return 'negative added';
  // little that the note does not say
  const known = new Set(words(`${note} ${i.title}`).map(stem));
  const content = words(t).filter((w) => !FREE.has(w.toLowerCase()));
  const fresh = content.filter((w) => !known.has(stem(w)));
  if (fresh.length > Math.max(3, 0.3 * content.length)) return `adds: ${fresh.join(' ')}`;
  return null;
}

// ---------------------------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------------------------

export interface Engine { chat: { completions: { create: (a: unknown) => Promise<{ choices: { message: { content: string | null } }[] }> } }; unload?: () => Promise<void> }
let engine: Promise<Engine> | null = null;

/** Does this browser have a usable WebGPU adapter (not just the API object)? Never throws. */
export async function writerSupported(): Promise<boolean> {
  try {
    if (import.meta.env.VITE_DISABLE_LLM === '1') return false;
    if (typeof navigator === 'undefined' || typeof window === 'undefined' || !window.isSecureContext) return false;
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: () => Promise<{ features: { has: (f: string) => boolean } } | null> } }).gpu;
    const adapter = await gpu?.requestAdapter();
    return !!adapter && adapter.features.has('shader-f16'); // the model is stored in half precision
  } catch {
    return false;
  }
}

/** The model has been downloaded before, so using it again needs no network. */
export async function writerDownloaded(): Promise<boolean> {
  try {
    if (!(await caches.has('webllm/model'))) return false;
    return (await (await caches.open('webllm/model')).keys()).some((k) => k.url.includes(WRITER.modelId));
  } catch {
    return false;
  }
}

export function loadWriter(onProgress: (share: number) => void): Promise<Engine> {
  engine ??= (async () => {
    const webllm = await import('@mlc-ai/web-llm');
    return (await webllm.CreateMLCEngine(WRITER.modelId, { initProgressCallback: (p: { progress: number }) => onProgress(p.progress) })) as unknown as Engine;
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

/** The insight in the model's words, or null when neither try said what the note says. */
export async function writeUp(e: Engine, i: Insight, building: string): Promise<string | null> {
  for (const [temperature, seed] of [[0.5, 1], [0.2, 2]] as const) {
    const r = await e.chat.completions.create({ messages: messagesFor(i, building), max_tokens: WRITER.maxTokens, temperature, seed, extra_body: { enable_thinking: false } });
    const text = (r.choices[0]?.message.content ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/\s+/g, ' ').trim();
    if (!problemWith(i, text)) return text;
  }
  return null;
}
