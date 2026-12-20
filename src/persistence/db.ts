import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MapScenario, Plan, SimulationResult, Underlay } from '../types';
import type { ResultManifest } from '../uq/manifest';
import { EMPTY_SIGNOFF, useApp, type Signoff } from '../store';
import { loadPlan, parsePlanFile, planFileText } from '../model/load';
import { faultOn } from '../diagnostics/faults';
import { logEvent } from '../diagnostics/log';

/** MODEL-07: a finished run, kept with the plan it was made from (so it can be compared, replayed and checked for staleness). */
export interface StoredResult {
  id: string;
  planId: string;
  createdAt: number;
  manifest: ResultManifest;
  result: SimulationResult;
  plan: Plan;
}

/**
 * MODEL-05, RES-08: what the library knows about a plan beyond the plan itself. A project groups its scenarios (each a
 * complete plan); `deletedAt` marks a plan deleted but still recoverable (undo) until it is purged.
 */
export interface PlanMeta {
  id: string;
  projectId: string;
  scenarioName: string;
  archived?: boolean;
  deletedAt?: number;
  /** what the library shows of the newest result without reading the result itself */
  lastResult?: { id: string; createdAt: number; planHash: string; engine: string; constantsHash: string; p50: number; p95: number; runs: number; people: number; notOut: number };
}

export interface WayfarerDB extends DBSchema {
  plans: { key: string; value: Plan; indexes: { 'by-updated': number } };
  results: { key: string; value: StoredResult; indexes: { 'by-plan': string } };
  meta: { key: string; value: PlanMeta; indexes: { 'by-project': string } };
  /** MODEL-04: traced pictures and other attachments, stored once, referenced from plans by hash */
  attachments: { key: string; value: { hash: string; dataUrl: string; bytes: number } };
  scenarios: { key: string; value: MapScenario };
  settings: { key: string; value: { name: string; value: unknown } };
  /** EDIT-03: the editor's named undo and redo history of each plan, so that it survives a reload */
  history: { key: string; value: StoredHistory };
}

/** One step of the editor's history: the plan before a command, and the command's name ("Move wall"). */
export interface HistoryEntry { label: string; plan: Plan }

export interface StoredHistory {
  planId: string;
  /** `updatedAt` of the plan this history leads to: a history that does not end at the stored plan is not used */
  current: number;
  undo: HistoryEntry[];
  redo: HistoryEntry[];
}

const DB_NAME = 'wayfarer-db';
const AUTOSAVE_DEBOUNCE_MS = 500;

let dbPromise: Promise<IDBPDatabase<WayfarerDB>> | null = null;

export function db(): Promise<IDBPDatabase<WayfarerDB>> {
  if (!dbPromise) {
    dbPromise = openDB<WayfarerDB>(DB_NAME, 4, {
      upgrade(d, oldVersion) {
        if (oldVersion < 1) {
          const plans = d.createObjectStore('plans', { keyPath: 'id' });
          plans.createIndex('by-updated', 'updatedAt');
          d.createObjectStore('scenarios', { keyPath: 'id' });
          d.createObjectStore('settings', { keyPath: 'name' });
        }
        if (oldVersion < 2) {
          d.createObjectStore('results', { keyPath: 'id' }).createIndex('by-plan', 'planId');
          d.createObjectStore('meta', { keyPath: 'id' }).createIndex('by-project', 'projectId');
        }
        if (oldVersion < 3) d.createObjectStore('attachments', { keyPath: 'hash' });
        if (oldVersion < 4) d.createObjectStore('history', { keyPath: 'planId' });
      },
    });
  }
  return dbPromise;
}

/** The last autosave: how long it took and how large the stored plan was (MODEL-04; shown on the Diagnostics page). */
export const saveStats = { lastMs: NaN, lastBytes: 0, count: 0 };

export async function savePlan(plan: Plan): Promise<void> {
  if (faultOn('storage')) throw new DOMException('Injected fault: storage', 'QuotaExceededError');
  const t0 = performance.now();
  const stored = await detachAttachments(plan);
  await (await db()).put('plans', stored);
  saveStats.lastMs = performance.now() - t0;
  saveStats.lastBytes = JSON.stringify(stored).length;
  saveStats.count++;
}

// ---- MODEL-04: attachments live outside the plan's JSON ----
/** The marker a stored plan carries in place of a picture: `attachment:<hash>`. */
const REF = 'attachment:';
let lastPicture: { dataUrl: string; hash: string } | null = null;

/** One picture replaced by a reference; the picture is stored once by its hash. */
async function detachOne(u: Underlay): Promise<Underlay> {
  if (!u.dataUrl.startsWith('data:')) return u;
  // hashing a picture of several megabytes on every autosave would cost more than writing it: the last one is remembered
  let hash: string;
  if (lastPicture && lastPicture.dataUrl === u.dataUrl) hash = lastPicture.hash;
  else {
    const { textHash } = await import('../uq/manifest');
    hash = `${textHash(u.dataUrl)}-${u.dataUrl.length.toString(36)}`;
    const d = await db();
    if (!(await d.getKey('attachments', hash))) await d.put('attachments', { hash, dataUrl: u.dataUrl, bytes: u.dataUrl.length });
    lastPicture = { dataUrl: u.dataUrl, hash };
  }
  return { ...u, dataUrl: REF + hash };
}

let lastEvidence: { text: string; ref: string } | null = null;

/** SCAN-02: a scan's evidence is stored once, like a picture, and the plan keeps `attachment:<hash>` in its place. */
async function detachEvidence(text: string): Promise<string> {
  if (text.startsWith(REF)) return text;
  if (lastEvidence?.text === text) return lastEvidence.ref;
  const { textHash } = await import('../uq/manifest');
  const hash = `${textHash(text)}-${text.length.toString(36)}`;
  const d = await db();
  // the attachment's content is kept in the `dataUrl` field whatever it is (the field predates evidence)
  if (!(await d.getKey('attachments', hash))) await d.put('attachments', { hash, dataUrl: text, bytes: text.length });
  lastEvidence = { text, ref: REF + hash };
  return lastEvidence.ref;
}

/** A stored copy of the plan with its traced pictures and scan evidence replaced by references (MODEL-04; every picture, EDIT-18; SCAN-02). */
export async function detachAttachments(plan: Plan): Promise<Plan> {
  if (!plan.underlay && !plan.moreUnderlays?.length && !plan.scanEvidence) return plan;
  return {
    ...plan,
    ...(plan.underlay ? { underlay: await detachOne(plan.underlay) } : {}),
    ...(plan.moreUnderlays?.length ? { moreUnderlays: await Promise.all(plan.moreUnderlays.map(detachOne)) } : {}),
    ...(plan.scanEvidence ? { scanEvidence: await detachEvidence(plan.scanEvidence) } : {}),
  };
}

async function attachOne(u: Underlay): Promise<Underlay | null> {
  if (!u.dataUrl.startsWith(REF)) return u;
  const row = await (await db()).get('attachments', u.dataUrl.slice(REF.length));
  return row ? { ...u, dataUrl: row.dataUrl } : null;
}

/** The plan with its pictures and scan evidence back in place (a missing one is dropped, never left as a broken reference). */
export async function attachAttachments(plan: Plan): Promise<Plan> {
  if (!plan.underlay && !plan.moreUnderlays?.length && !plan.scanEvidence) return plan;
  const main = plan.underlay ? await attachOne(plan.underlay) : null;
  const more = plan.moreUnderlays ? (await Promise.all(plan.moreUnderlays.map(attachOne))).filter((u): u is Underlay => !!u) : [];
  const evidence = plan.scanEvidence?.startsWith(REF) ? (await (await db()).get('attachments', plan.scanEvidence.slice(REF.length)))?.dataUrl : plan.scanEvidence;
  const { underlay: _u, moreUnderlays: _m, scanEvidence: _e, ...rest } = plan;
  void _u; void _m; void _e;
  return { ...rest, ...(main ? { underlay: main } : {}), ...(more.length ? { moreUnderlays: more } : {}), ...(evidence ? { scanEvidence: evidence } : {}) } as Plan;
}

/** Every attachment a stored plan refers to (for the purge of unreferenced attachments). */
export function attachmentRefs(plan: Plan): string[] {
  return [plan.underlay?.dataUrl ?? '', ...(plan.moreUnderlays ?? []).map((u) => u.dataUrl), plan.scanEvidence ?? '']
    .filter((u) => u.startsWith(REF)).map((u) => u.slice(REF.length));
}

/** A storage failure in words a person can act on. */
export function describeSaveError(e: unknown): string {
  const name = e instanceof DOMException || e instanceof Error ? e.name : '';
  if (name === 'QuotaExceededError') return 'The storage this browser allows the app is full.';
  if (name === 'SecurityError' || name === 'InvalidStateError') return 'This browser is not letting the app store anything (private browsing, or storage is blocked).';
  return 'The browser could not write to its storage.';
}

export async function loadLastPlan(): Promise<Plan | null> {
  const d = await db();
  const tx = d.transaction(['plans', 'meta'], 'readonly');
  let cursor = await tx.objectStore('plans').index('by-updated').openCursor(null, 'prev');
  while (cursor) {
    const meta = await tx.objectStore('meta').get(cursor.value.id);
    if (!meta?.deletedAt) return cursor.value; // a plan deleted in the library is not reopened
    cursor = await cursor.continue();
  }
  return null;
}

export async function saveScenario(s: MapScenario): Promise<void> {
  await (await db()).put('scenarios', s);
}

export async function loadLastScenario(): Promise<MapScenario | null> {
  const all = await (await db()).getAll('scenarios');
  if (all.length === 0) return null;
  return all.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
}

export async function getSetting<T>(name: string): Promise<T | undefined> {
  const row = await (await db()).get('settings', name);
  return row?.value as T | undefined;
}

export async function setSetting(name: string, value: unknown): Promise<void> {
  await (await db()).put('settings', { name, value });
}

/** The plan as a project file (format version 3, see src/model/format.ts). Results are not in it: they are regenerated from the seed. */
export function exportPlanJSON(plan: Plan): string {
  return planFileText(plan);
}

/** A plan file of any version -> a validated plan. Throws PlanFormatError (with the reasons) if the file is not acceptable. */
export function importPlanJSON(text: string): Plan {
  return parsePlanFile(text).plan;
}

/** MODEL-07: show the stored result of a plan at once, but only if it still belongs to the plan as it now stands. */
export async function restoreResult(plan: Plan): Promise<boolean> {
  try {
    const { latestResult } = await import('./library');
    const found = await latestResult(plan);
    if (!found || !found.current || useApp.getState().plan?.id !== plan.id) return false;
    const { analyseBuilding } = await import('../analysis/analyse');
    const analysis = analyseBuilding(plan, found.stored.result);
    if (useApp.getState().plan?.id !== plan.id) return false;
    useApp.getState().setResult(found.stored.result, analysis.findings, analysis);
    return true;
  } catch (e) {
    logEvent('storage', 'A stored result could not be read', e instanceof Error ? e.message : String(e));
    return false;
  }
}

/**
 * Restore the last-used plan into the store, then autosave every plan edit with a 500 ms debounce.
 * Persistence is best-effort: a failure (private mode, quota) must never break the app.
 */
export async function initPersistence(): Promise<void> {
  const store = useApp;
  // what was saved is restored only where nothing has been opened meanwhile: a tap during loading wins
  let restored: Plan | null = null;
  let restoredScenario: MapScenario | null = null;
  try {
    const [plan, scenario, signoff, analyst, mentor] = await Promise.all([
      loadLastPlan(),
      loadLastScenario(),
      getSetting<Partial<Signoff>>('signoff'),
      // names typed into version 4, which had two lines (analyst and mentor): carried over, never dropped
      getSetting<string>('analystName'),
      getSetting<string>('mentorName'),
    ]);
    if (plan) {
      try {
        // a stored plan is checked as strictly as an opened file: storage can hold a plan from any earlier version
        const loaded = loadPlan(await attachAttachments(plan));
        if (!store.getState().plan) {
          store.setState({ plan: loaded.plan, source: loaded.plan.source });
          restored = loaded.plan;
          await restoreResult(loaded.plan);
        }
      } catch (e) {
        // it stays in storage untouched (a later version may read it); the app starts without it
        logEvent('storage', 'The plan saved on this device could not be read and was not opened', e instanceof Error ? `${e.message} ${(e as { problems?: string[] }).problems?.join('; ') ?? ''}` : String(e));
      }
    }
    if (scenario && !store.getState().scenario) { store.setState({ scenario }); restoredScenario = scenario; }
    if (signoff && typeof signoff === 'object') {
      const text = (v: unknown) => (typeof v === 'string' ? v.slice(0, 120) : '');
      store.setState({ signoff: { preparedBy: text(signoff.preparedBy), checkedBy: text(signoff.checkedBy), approvedBy: text(signoff.approvedBy) } });
    } else if (analyst || mentor) {
      store.setState({ signoff: { ...EMPTY_SIGNOFF, preparedBy: analyst ?? '', checkedBy: mentor ?? '' } });
    }
  } catch (e) {
    console.warn('Persistence restore failed; continuing without it.', e);
  } finally {
    store.getState().setHydrated();
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastPlan: Plan | null = restored;
  let lastScenario: MapScenario | null = restoredScenario;
  let lastNames = store.getState().signoff;

  store.subscribe((s) => {
    const names = s.signoff;
    if (s.plan === lastPlan && s.scenario === lastScenario && names === lastNames) return;
    lastPlan = s.plan;
    lastScenario = s.scenario;
    lastNames = names;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const cur = store.getState();
      const jobs: Promise<unknown>[] = [];
      if (cur.plan) jobs.push(savePlan(cur.plan));
      if (cur.scenario) jobs.push(saveScenario(cur.scenario));
      jobs.push(setSetting('signoff', cur.signoff));
      Promise.all(jobs)
        .then(() => { if (store.getState().saveError) store.setState({ saveError: null }); })
        .catch((e: unknown) => {
          // never silent: the user is told, and offered the plan as a file (App.tsx)
          logEvent('storage', 'Autosave failed', e instanceof Error ? `${e.name}: ${e.message}` : String(e));
          store.setState({ saveError: describeSaveError(e) });
        });
    }, AUTOSAVE_DEBOUNCE_MS);
  });
  // a building opened while this was loading has not been saved yet
  if (store.getState().plan !== restored) store.setState({});
}

/** EDIT-03: keep the editor's history of a plan (pictures are stored once, as for the plan itself). */
export async function saveHistory(h: StoredHistory): Promise<void> {
  const strip = async (e: HistoryEntry): Promise<HistoryEntry> => ({ label: e.label, plan: await detachAttachments(e.plan) });
  const stored: StoredHistory = { ...h, undo: await Promise.all(h.undo.map(strip)), redo: await Promise.all(h.redo.map(strip)) };
  await (await db()).put('history', stored);
}

/** The stored history of a plan, if it ends at the plan as it is now. */
export async function loadHistory(planId: string, current: number): Promise<StoredHistory | null> {
  const h = await (await db()).get('history', planId);
  if (!h || h.current !== current) return null;
  const back = async (e: HistoryEntry): Promise<HistoryEntry> => ({ label: e.label, plan: await attachAttachments(e.plan) });
  return { ...h, undo: await Promise.all(h.undo.map(back)), redo: await Promise.all(h.redo.map(back)) };
}

