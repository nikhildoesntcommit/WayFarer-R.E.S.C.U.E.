/**
 * The project library (MODEL-05), stored results (MODEL-07) and scenarios (RES-08).
 *
 * A project is a set of scenarios; each scenario is a complete plan (a variant of the building: "base", "east stair
 * closed", "exam day"). Scenarios of one project share the seed, so their results can be compared trial by trial
 * (UQ-06). Every finished run is stored with the plan it was made from; a result whose plan has changed since is
 * marked out of date and never shown as current.
 *
 * The pure functions here are unit-tested; the storage calls are exercised in the browser tests.
 */
import type { Plan, SimulationResult } from '../types';
import { buildManifest, isCurrent, planHash, type ResultManifest } from '../uq/manifest';
import { uid } from '../draw/tools';
import { db, type PlanMeta, type StoredResult } from './db';

export type ResultSummary = NonNullable<PlanMeta['lastResult']>;

export type LibraryMeta = PlanMeta;

export interface ScenarioEntry {
  plan: Plan;
  meta: LibraryMeta;
  /** the last result exists and still belongs to the plan as it now stands */
  current: boolean;
  sizeBytes: number;
}

export interface ProjectEntry {
  projectId: string;
  name: string;
  updatedAt: number;
  archived: boolean;
  scenarios: ScenarioEntry[];
  sizeBytes: number;
}

export function defaultMeta(plan: Plan): LibraryMeta {
  return { id: plan.id, projectId: plan.id, scenarioName: 'Base' };
}

export function summarise(stored: Pick<StoredResult, 'id' | 'createdAt' | 'manifest' | 'result'>): ResultSummary {
  const r = stored.result;
  return {
    id: stored.id, createdAt: stored.createdAt, planHash: stored.manifest.planHash, engine: stored.manifest.engine, constantsHash: stored.manifest.constantsHash,
    p50: r.p50, p95: r.p95, runs: r.runs, people: r.totalPeople ?? 0, notOut: r.runs > 0 ? (r.casualties + r.remaining) / r.runs : 0,
  };
}

/** Is a summarised result still the result of this plan, on this engine? */
export function summaryCurrent(s: ResultSummary | undefined, plan: Plan): boolean {
  if (!s) return false;
  return isCurrent({ planHash: s.planHash, engine: s.engine, constantsHash: s.constantsHash } as ResultManifest, plan);
}

/** Group plans into projects, newest first; deleted plans are left out; scenarios in creation order with the base first. */
export function groupProjects(plans: Plan[], metas: LibraryMeta[]): ProjectEntry[] {
  const metaOf = new Map(metas.map((m) => [m.id, m]));
  const groups = new Map<string, ScenarioEntry[]>();
  for (const plan of plans) {
    const meta = metaOf.get(plan.id) ?? defaultMeta(plan);
    if (meta.deletedAt) continue;
    const entry: ScenarioEntry = { plan, meta, current: summaryCurrent(meta.lastResult, plan), sizeBytes: approxSize(plan) };
    const list = groups.get(meta.projectId) ?? [];
    list.push(entry);
    groups.set(meta.projectId, list);
  }
  const out: ProjectEntry[] = [];
  for (const [projectId, scenarios] of groups) {
    scenarios.sort((a, b) => (a.plan.id === projectId ? -1 : b.plan.id === projectId ? 1 : a.plan.createdAt - b.plan.createdAt));
    const base = scenarios[0]!;
    out.push({
      projectId, name: base.plan.name, updatedAt: Math.max(...scenarios.map((s) => s.plan.updatedAt)),
      archived: scenarios.every((s) => s.meta.archived), scenarios, sizeBytes: scenarios.reduce((a, s) => a + s.sizeBytes, 0),
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Case-insensitive search over project and scenario names. */
export function searchProjects(projects: ProjectEntry[], query: string): ProjectEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects;
  return projects.filter((p) => p.name.toLowerCase().includes(q) || p.scenarios.some((s) => s.meta.scenarioName.toLowerCase().includes(q) || s.plan.name.toLowerCase().includes(q)));
}

/** Rough storage size of a plan (its JSON without the traced picture, plus the picture's own size). */
export function approxSize(plan: Plan): number {
  const pic = plan.underlay?.dataUrl.length ?? 0;
  const rest = JSON.stringify(plan.underlay ? { ...plan, underlay: { ...plan.underlay, dataUrl: '' } } : plan).length;
  return rest + Math.round(pic * 0.75); // a data URL is base64: about 4 characters for 3 bytes
}

/** A copy that is a new project: new id, new name, its own seed kept (so it starts identical). */
export function duplicateAsProject(plan: Plan, now = Date.now()): Plan {
  return { ...structuredClone(plan), id: uid('plan'), name: `${plan.name} (copy)`, createdAt: now, updatedAt: now };
}

/** A copy that is another scenario of the same project: same seed, so results compare trial by trial. */
export function duplicateAsScenario(plan: Plan, now = Date.now()): Plan {
  return { ...structuredClone(plan), id: uid('plan'), createdAt: now, updatedAt: now };
}

// ------------------------------------------------------------------------------------------------ storage

export async function readMetas(): Promise<LibraryMeta[]> {
  return (await (await db()).getAll('meta')) as LibraryMeta[];
}

export async function getMeta(plan: Plan): Promise<LibraryMeta> {
  return ((await (await db()).get('meta', plan.id)) as LibraryMeta | undefined) ?? defaultMeta(plan);
}

export async function putMeta(meta: LibraryMeta): Promise<void> {
  await (await db()).put('meta', meta);
}

export async function listLibrary(): Promise<ProjectEntry[]> {
  const d = await db();
  const [plans, metas] = await Promise.all([d.getAll('plans'), d.getAll('meta')]);
  return groupProjects(plans, metas as LibraryMeta[]);
}

/** MODEL-07: keep a finished run, and note it on the plan's library entry. */
export async function storeResult(plan: Plan, result: SimulationResult, now = Date.now()): Promise<StoredResult> {
  const manifest = result.manifest ?? buildManifest(plan, result, plan.masterSeed);
  const stored: StoredResult = { id: uid('result'), planId: plan.id, createdAt: now, manifest, result: { ...result, manifest }, plan: structuredClone(plan) };
  const d = await db();
  const meta = await getMeta(plan);
  const tx = d.transaction(['results', 'meta'], 'readwrite');
  await tx.objectStore('results').put(stored);
  await tx.objectStore('meta').put({ ...meta, lastResult: summarise(stored) });
  await tx.done;
  return stored;
}

export async function resultsFor(planId: string): Promise<StoredResult[]> {
  const all = await (await db()).getAllFromIndex('results', 'by-plan', planId);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function getResult(id: string): Promise<StoredResult | undefined> {
  return (await db()).get('results', id);
}

/** The newest stored result of a plan, and whether it still belongs to the plan as it now stands. */
export async function latestResult(plan: Plan): Promise<{ stored: StoredResult; current: boolean } | null> {
  const meta = await getMeta(plan);
  const s = meta.lastResult ? await getResult(meta.lastResult.id) : (await resultsFor(plan.id))[0];
  if (!s) return null;
  return { stored: s, current: s.manifest.planHash === planHash(plan) && isCurrent(s.manifest, plan) };
}

export async function deleteResult(id: string): Promise<void> {
  await (await db()).delete('results', id);
}

export async function renameEntry(plan: Plan, name: string, scenarioName?: string): Promise<Plan> {
  const d = await db();
  const renamed = { ...plan, name: name.slice(0, 120), updatedAt: Date.now() };
  await d.put('plans', renamed);
  if (scenarioName !== undefined) await putMeta({ ...(await getMeta(plan)), scenarioName: scenarioName.slice(0, 80) });
  return renamed;
}

export async function savePlanWithMeta(plan: Plan, meta: LibraryMeta): Promise<void> {
  const d = await db();
  const tx = d.transaction(['plans', 'meta'], 'readwrite');
  await tx.objectStore('plans').put(plan);
  await tx.objectStore('meta').put(meta);
  await tx.done;
}

/** Delete with undo: the plan is hidden at once and only purged later (or by `purgeDeleted`). */
export async function softDelete(plan: Plan, now = Date.now()): Promise<void> {
  await putMeta({ ...(await getMeta(plan)), deletedAt: now });
}

export async function undoDelete(plan: Plan): Promise<void> {
  const m = await getMeta(plan);
  delete m.deletedAt;
  await putMeta(m);
}

export async function setArchived(plans: Plan[], archived: boolean): Promise<void> {
  for (const p of plans) await putMeta({ ...(await getMeta(p)), archived });
}

/** Remove for good everything deleted more than `olderThanMs` ago, with its stored results. */
export async function purgeDeleted(olderThanMs: number, now = Date.now()): Promise<number> {
  const d = await db();
  const metas = (await d.getAll('meta')) as LibraryMeta[];
  let n = 0;
  for (const m of metas) {
    if (!m.deletedAt || now - m.deletedAt < olderThanMs) continue;
    const results = await d.getAllKeysFromIndex('results', 'by-plan', m.id);
    const tx = d.transaction(['plans', 'meta', 'results'], 'readwrite');
    await tx.objectStore('plans').delete(m.id);
    await tx.objectStore('meta').delete(m.id);
    for (const k of results) await tx.objectStore('results').delete(k);
    await tx.done;
    n++;
  }
  return n;
}
