import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { MapScenario, Plan } from '../types';
import { EMPTY_SIGNOFF, useApp, type Signoff } from '../store';
import { loadPlan, parsePlanFile, planFileText } from '../model/load';
import { faultOn } from '../diagnostics/faults';
import { logEvent } from '../diagnostics/log';

interface WayfarerDB extends DBSchema {
  plans: { key: string; value: Plan; indexes: { 'by-updated': number } };
  scenarios: { key: string; value: MapScenario };
  settings: { key: string; value: { name: string; value: unknown } };
}

const DB_NAME = 'wayfarer-db';
const AUTOSAVE_DEBOUNCE_MS = 500;

let dbPromise: Promise<IDBPDatabase<WayfarerDB>> | null = null;

function db(): Promise<IDBPDatabase<WayfarerDB>> {
  if (!dbPromise) {
    dbPromise = openDB<WayfarerDB>(DB_NAME, 1, {
      upgrade(d) {
        const plans = d.createObjectStore('plans', { keyPath: 'id' });
        plans.createIndex('by-updated', 'updatedAt');
        d.createObjectStore('scenarios', { keyPath: 'id' });
        d.createObjectStore('settings', { keyPath: 'name' });
      },
    });
  }
  return dbPromise;
}

export async function savePlan(plan: Plan): Promise<void> {
  if (faultOn('storage')) throw new DOMException('Injected fault: storage', 'QuotaExceededError');
  await (await db()).put('plans', plan);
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
  const tx = d.transaction('plans', 'readonly');
  const cursor = await tx.store.index('by-updated').openCursor(null, 'prev');
  return cursor ? cursor.value : null;
}

export async function listPlans(): Promise<Plan[]> {
  const all = await (await db()).getAllFromIndex('plans', 'by-updated');
  return all.reverse();
}

export async function deletePlan(id: string): Promise<void> {
  await (await db()).delete('plans', id);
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

/**
 * Restore the last-used plan into the store, then autosave every plan edit with a 500 ms debounce.
 * Persistence is best-effort: a failure (private mode, quota) must never break the app.
 */
export async function initPersistence(): Promise<void> {
  const store = useApp;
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
        const loaded = loadPlan(plan);
        store.setState({ plan: loaded.plan, source: loaded.plan.source });
      } catch (e) {
        // it stays in storage untouched (a later version may read it); the app starts without it
        logEvent('storage', 'The plan saved on this device could not be read and was not opened', e instanceof Error ? `${e.message} ${(e as { problems?: string[] }).problems?.join('; ') ?? ''}` : String(e));
      }
    }
    if (scenario) store.setState({ scenario });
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
  let lastPlan: Plan | null = store.getState().plan;
  let lastScenario: MapScenario | null = store.getState().scenario;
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
}
