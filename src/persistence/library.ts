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
import { attachAttachments, attachmentRefs, db, detachAttachments, type PlanMeta, type StoredResult } from './db';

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

/** What a plan is, apart from when it was made and the ids it was given: two plans with the same key are copies of one another. */
export function contentKey(plan: Plan): string {
  const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = plan;
  return JSON.stringify(rest, (k, v: unknown) => (/(^id|Id|Ids)$/.test(k) ? undefined : v));
}

/** One of each: where the same plan has been saved more than once, the newest copy that has a result (else the newest). Expects newest first. */
export function withoutCopies(projects: ProjectEntry[]): ProjectEntry[] {
  const seen = new Map<string, number>();
  const out: ProjectEntry[] = [];
  for (const p of projects) {
    const key = p.scenarios.length === 1 ? contentKey(p.scenarios[0]!.plan) : p.projectId;
    const at = seen.get(key);
    if (at === undefined) { seen.set(key, out.length); out.push(p); } else if (!out[at]!.scenarios[0]!.current && p.scenarios[0]!.current) out[at] = p;
  }
  return out;
}

/** Case-insensitive search over project and scenario names. */
export function searchProjects(projects: ProjectEntry[], query: string): ProjectEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return projects;
  return projects.filter((p) => p.name.toLowerCase().includes(q) || p.scenarios.some((s) => s.meta.scenarioName.toLowerCase().includes(q) || s.plan.name.toLowerCase().includes(q)));
}

/** Rough storage size of a plan (its JSON without the traced picture, plus the picture's own size). */
export function approxSize(plan: Plan): number {
  const pics = [plan.underlay, ...(plan.moreUnderlays ?? [])].filter((u) => !!u);
  const pic = pics.reduce((s, u) => s + u!.dataUrl.length, 0);
  const rest = JSON.stringify({ ...plan, underlay: undefined, moreUnderlays: undefined }).length;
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
  // the result keeps what the simulation read: not the traced pictures, nor the scan evidence (SCAN-02), which stay with the plan
  const { underlay: _pic, moreUnderlays: _more, scanEvidence: _ev, ...withoutPicture } = plan;
  void _pic; void _more; void _ev;
  const stored: StoredResult = { id: uid('result'), planId: plan.id, createdAt: now, manifest, result: { ...result, manifest }, plan: structuredClone(withoutPicture) as Plan };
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

export async function renameEntry(plan: Plan, name: string, scenarioName?: string): Promise<Plan> {
  const d = await db();
  const renamed = { ...plan, name: name.slice(0, 120), updatedAt: Date.now() };
  await d.put('plans', renamed);
  if (scenarioName !== undefined) await putMeta({ ...(await getMeta(plan)), scenarioName: scenarioName.slice(0, 80) });
  return renamed;
}

export async function savePlanWithMeta(plan: Plan, meta: LibraryMeta): Promise<void> {
  const d = await db();
  const stored = await detachAttachments(plan);
  const tx = d.transaction(['plans', 'meta'], 'readwrite');
  await tx.objectStore('plans').put(stored);
  await tx.objectStore('meta').put(meta);
  await tx.done;
}

/** A plan from the library, ready to open or export: its traced picture put back (MODEL-04). */
export async function planForUse(plan: Plan): Promise<Plan> {
  return attachAttachments(plan);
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
    const tx = d.transaction(['plans', 'meta', 'results', 'history'], 'readwrite');
    await tx.objectStore('plans').delete(m.id);
    await tx.objectStore('meta').delete(m.id);
    await tx.objectStore('history').delete(m.id);
    for (const k of results) await tx.objectStore('results').delete(k);
    await tx.done;
    n++;
  }
  // pictures and scan evidence no plan refers to any more, in the library or in an editor's undo history (EDIT-03)
  const histories = await d.getAll('history');
  const plans = [...(await d.getAll('plans')), ...histories.flatMap((h) => [...h.undo, ...h.redo].map((e) => e.plan))];
  const refs = new Set(plans.flatMap(attachmentRefs));
  for (const k of await d.getAllKeys('attachments')) if (!refs.has(k)) await d.delete('attachments', k);
  return n;
}

// ------------------------------------------------------------------------------------------------ backup (MODEL-09)

export interface Backup {
  format: 'wayfarer-backup';
  version: 1;
  createdAt: string;
  plans: { meta: LibraryMeta; file: string }[];
}

/** Every plan in the library (not deleted ones), each as a validated project file, with its scenario grouping. */
export function makeBackup(plans: Plan[], metas: LibraryMeta[], fileText: (p: Plan) => string, now = new Date()): Backup {
  const metaOf = new Map(metas.map((m) => [m.id, m]));
  return {
    format: 'wayfarer-backup', version: 1, createdAt: now.toISOString(),
    plans: plans.filter((p) => !metaOf.get(p.id)?.deletedAt).map((p) => {
      const { lastResult: _drop, deletedAt: _d, ...meta } = metaOf.get(p.id) ?? defaultMeta(p);
      void _drop; void _d;
      return { meta, file: fileText(p) };
    }),
  };
}

/**
 * Read a backup back. Nothing already in the library is overwritten: a plan whose id is taken comes in as a copy with
 * a new id (and its scenarios follow it into the copied project).
 */
export function readBackup(text: string, parse: (file: string) => Plan, existingIds: Set<string>): { plan: Plan; meta: LibraryMeta }[] {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new Error('This is not a backup file (it is not JSON).'); }
  const b = raw as Partial<Backup>;
  if (b.format !== 'wayfarer-backup' || b.version !== 1 || !Array.isArray(b.plans)) throw new Error('This is not a WayFarer backup file.');
  const remap = new Map<string, string>();
  const out: { plan: Plan; meta: LibraryMeta }[] = [];
  for (const entry of b.plans) {
    const plan = parse(String(entry?.file ?? ''));
    const id = existingIds.has(plan.id) || remap.has(plan.id) ? uid('plan') : plan.id;
    remap.set(plan.id, id);
    out.push({ plan: { ...plan, id }, meta: { id, projectId: String(entry?.meta?.projectId ?? plan.id), scenarioName: String(entry?.meta?.scenarioName ?? 'Base').slice(0, 80), archived: !!entry?.meta?.archived } });
  }
  for (const o of out) o.meta.projectId = remap.get(o.meta.projectId) ?? o.meta.projectId;
  return out;
}

export async function exportBackup(fileText: (p: Plan) => string): Promise<string> {
  const d = await db();
  const [stored, metas] = await Promise.all([d.getAll('plans'), d.getAll('meta')]);
  const plans = await Promise.all(stored.map(attachAttachments));
  return JSON.stringify(makeBackup(plans, metas as LibraryMeta[], fileText));
}

export async function importBackup(text: string, parse: (file: string) => Plan): Promise<number> {
  const d = await db();
  const existing = new Set(await d.getAllKeys('plans'));
  const items = readBackup(text, parse, existing);
  for (const it of items) await savePlanWithMeta(it.plan, it.meta);
  return items.length;
}

/** Per project: plans, stored results and their approximate size (MODEL-09). */
export async function storageReport(): Promise<{ name: string; projectId: string; plans: number; results: number; bytes: number }[]> {
  const d = await db();
  const projects = await listLibrary();
  const out = [];
  for (const p of projects) {
    let results = 0;
    let bytes = p.sizeBytes;
    for (const s of p.scenarios) {
      const rs = await d.getAllFromIndex('results', 'by-plan', s.plan.id);
      results += rs.length;
      for (const r of rs) bytes += resultBytes(r.result);
    }
    out.push({ name: p.name, projectId: p.projectId, plans: p.scenarios.length, results, bytes });
  }
  return out;
}

/** Bytes a result takes: its typed arrays by their length, everything else as text. */
export function resultBytes(r: SimulationResult): number {
  let n = 0;
  const walk = (v: unknown): void => {
    if (v === null || v === undefined) return;
    if (ArrayBuffer.isView(v)) { n += (v as ArrayBufferView).byteLength; return; }
    if (typeof v === 'string') { n += v.length; return; }
    if (typeof v === 'number' || typeof v === 'boolean') { n += 8; return; }
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (typeof v === 'object') for (const [k, x] of Object.entries(v)) { n += k.length; walk(x); }
  };
  walk(r);
  return n;
}

/** Remove everything the app stores on this device: plans, results, scenarios, settings. */
export async function wipeEverything(): Promise<void> {
  const d = await db();
  const tx = d.transaction(['plans', 'results', 'meta', 'scenarios', 'settings', 'attachments', 'history'], 'readwrite');
  await Promise.all([tx.objectStore('history').clear(), tx.objectStore('attachments').clear(), tx.objectStore('plans').clear(), tx.objectStore('results').clear(), tx.objectStore('meta').clear(), tx.objectStore('scenarios').clear(), tx.objectStore('settings').clear()]);
  await tx.done;
}

// ------------------------------------------------------------------------------------------------ project file (MODEL-08)

/** Everything of one project for its `.wayfarer` file: every scenario that is not deleted, with its stored results. */
export async function exportProject(projectId: string, app: string): Promise<{ name: string; bytes: Uint8Array }> {
  const { writeProjectFile } = await import('../model/projectFile');
  const project = (await listLibrary()).find((p) => p.projectId === projectId);
  if (!project) throw new Error('This project is not in the library.');
  const scenarios = [];
  for (const s of project.scenarios) {
    const results = (await resultsFor(s.plan.id)).map((r) => ({ id: r.id, createdAt: r.createdAt, manifest: r.manifest, result: r.result, plan: r.plan }));
    scenarios.push({ plan: await attachAttachments(s.plan), scenarioName: s.meta.scenarioName, results });
  }
  return { name: project.name, bytes: await writeProjectFile({ projectId, name: project.name, scenarios }, app) };
}

/** Read a `.wayfarer` file into the library as a copy: nothing already here is replaced. Returns the new project's id. */
export async function importProject(bytes: Uint8Array): Promise<{ projectId: string; name: string; scenarios: number; results: number }> {
  const { asCopy, readProjectFile } = await import('../model/projectFile');
  const d = await db();
  const taken = new Set<string>([...(await d.getAllKeys('plans')), ...(await d.getAllKeys('results'))]);
  const p = asCopy(await readProjectFile(bytes), taken);
  let results = 0;
  for (const s of p.scenarios) {
    const meta: LibraryMeta = { id: s.plan.id, projectId: p.projectId, scenarioName: s.scenarioName };
    const sorted = [...s.results].sort((a, b) => b.createdAt - a.createdAt);
    if (sorted[0]) meta.lastResult = summarise(sorted[0]);
    await savePlanWithMeta(s.plan, meta);
    for (const r of s.results) { await d.put('results', { id: r.id, planId: s.plan.id, createdAt: r.createdAt, manifest: r.manifest, result: r.result, plan: r.plan }); results++; }
  }
  return { projectId: p.projectId, name: p.name, scenarios: p.scenarios.length, results };
}
