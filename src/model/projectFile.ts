/**
 * MODEL-08. The `.wayfarer` project file: a zip holding every scenario of a project as a plan file (format version 3),
 * the exact plan the app holds (so that stored results stay current after an import), its stored results, and a manifest with a SHA-256 checksum of each entry. Reading checks every checksum and every
 * plan as strictly as any other load path; an import never overwrites what is on the device (ids that are taken are
 * replaced, and results follow their plan).
 */
import type { Plan, SimulationResult } from '../types';
import type { ResultManifest } from '../uq/manifest';
import { uid } from '../draw/tools';
import { loadPlan, planFileText } from './load';
import { readZip, writeZip, ZipError, type ZipEntry } from './zip';

export const PROJECT_FILE_FORMAT = 'wayfarer-project-archive';
export const PROJECT_FILE_VERSION = 1;

export interface ArchiveScenario { plan: Plan; scenarioName: string; results: { id: string; createdAt: number; manifest: ResultManifest; result: SimulationResult; plan: Plan }[] }
export interface ArchiveManifest {
  format: typeof PROJECT_FILE_FORMAT;
  version: typeof PROJECT_FILE_VERSION;
  app: string;
  createdAt: string;
  projectId: string;
  name: string;
  scenarios: { planId: string; scenarioName: string; plan: string; results: string[] }[];
  checksums: Record<string, string>;
}

// ---- typed arrays in JSON ----
const TYPED: Record<string, new (a: ArrayBuffer) => ArrayBufferView> = {
  Float32Array, Float64Array, Uint8Array, Int32Array, Uint32Array, Uint16Array,
};

function toB64(u8: Uint8Array): string {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** JSON that keeps typed arrays exact (as base64 of their bytes) and keeps non-finite numbers. */
export function encodeResult(r: unknown): string {
  return JSON.stringify(r, function (_k, v) {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const name = v.constructor.name;
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      return { $typed: name, b64: toB64(bytes) };
    }
    if (typeof v === 'number' && !Number.isFinite(v)) return { $num: String(v) };
    return v;
  });
}

export function decodeResult<T>(text: string): T {
  return JSON.parse(text, (_k, v) => {
    if (v && typeof v === 'object' && typeof v.$typed === 'string' && typeof v.b64 === 'string') {
      const C = TYPED[v.$typed];
      if (!C) throw new ZipError(`Unknown array type ${String(v.$typed)}.`);
      return new C(fromB64(v.b64).slice().buffer);
    }
    if (v && typeof v === 'object' && typeof v.$num === 'string' && Object.keys(v).length === 1) return Number(v.$num);
    return v;
  }) as T;
}

async function sha256(data: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', data as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function writeProjectFile(project: { projectId: string; name: string; scenarios: ArchiveScenario[] }, app: string, now = new Date()): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const entries: ZipEntry[] = [];
  const scenarios: ArchiveManifest['scenarios'] = [];
  project.scenarios.forEach((s, k) => {
    const planName = `scenarios/${k + 1}/plan.exact.json`;
    entries.push({ name: `scenarios/${k + 1}/plan.json`, data: enc.encode(planFileText(s.plan)) });
    entries.push({ name: planName, data: enc.encode(encodeResult(s.plan)) });
    const results = s.results.map((r, j) => {
      const name = `scenarios/${k + 1}/results/${j + 1}.json`;
      entries.push({ name, data: enc.encode(encodeResult({ id: r.id, createdAt: r.createdAt, manifest: r.manifest, result: r.result, plan: r.plan })) });
      return name;
    });
    scenarios.push({ planId: s.plan.id, scenarioName: s.scenarioName, plan: planName, results });
  });
  const checksums: Record<string, string> = {};
  for (const e of entries) checksums[e.name] = await sha256(e.data);
  const manifest: ArchiveManifest = { format: PROJECT_FILE_FORMAT, version: PROJECT_FILE_VERSION, app, createdAt: now.toISOString(), projectId: project.projectId, name: project.name, scenarios, checksums };
  return writeZip([{ name: 'manifest.json', data: enc.encode(JSON.stringify(manifest, null, 2)) }, ...entries]);
}

export interface ReadProject { name: string; projectId: string; scenarios: ArchiveScenario[] }

export async function readProjectFile(bytes: Uint8Array): Promise<ReadProject> {
  const files = new Map(readZip(bytes).map((e) => [e.name, e.data]));
  const dec = new TextDecoder();
  const mf = files.get('manifest.json');
  if (!mf) throw new ZipError('This is not a WayFarer project file (no manifest).');
  let manifest: ArchiveManifest;
  try { manifest = JSON.parse(dec.decode(mf)) as ArchiveManifest; } catch { throw new ZipError('The project manifest cannot be read.'); }
  if (manifest.format !== PROJECT_FILE_FORMAT || manifest.version !== PROJECT_FILE_VERSION || !Array.isArray(manifest.scenarios)) throw new ZipError('This is not a WayFarer project file of a version this app reads.');
  for (const [name, sum] of Object.entries(manifest.checksums ?? {})) {
    const d = files.get(name);
    if (!d) throw new ZipError(`"${name}" is missing from the file.`);
    if ((await sha256(d)) !== sum) throw new ZipError(`"${name}" does not match its checksum: the file has been altered or damaged.`);
  }
  const scenarios: ArchiveScenario[] = manifest.scenarios.map((s) => {
    const pf = files.get(s.plan);
    if (!pf || !manifest.checksums[s.plan]) throw new ZipError('A scenario has no plan in the file.');
    const plan = loadPlan(decodeResult<unknown>(dec.decode(pf))).plan; // as strict as every other load path (MODEL-02)
    const results = (s.results ?? []).map((name) => {
      const d = files.get(name);
      if (!d || !manifest.checksums[name]) throw new ZipError(`Result "${name}" is missing.`);
      const r = decodeResult<{ id: string; createdAt: number; manifest: ResultManifest; result: SimulationResult; plan: unknown }>(dec.decode(d));
      return { id: String(r.id), createdAt: Number(r.createdAt), manifest: r.manifest, result: r.result, plan: loadPlan(r.plan).plan };
    });
    return { plan, scenarioName: String(s.scenarioName ?? 'Base').slice(0, 80), results };
  });
  return { name: String(manifest.name ?? 'Project'), projectId: String(manifest.projectId ?? ''), scenarios };
}

/** Give everything new ids where the device already has them, so that an import is always a copy, never an overwrite. */
export function asCopy(p: ReadProject, taken: Set<string>): ReadProject {
  const remap = new Map<string, string>();
  const id = (old: string, prefix: string) => {
    if (!remap.has(old)) remap.set(old, taken.has(old) ? uid(prefix) : old);
    return remap.get(old)!;
  };
  const scenarios = p.scenarios.map((s) => {
    const planId = id(s.plan.id, 'plan');
    return {
      ...s,
      plan: { ...s.plan, id: planId },
      results: s.results.map((r) => ({ ...r, id: id(r.id, 'result'), plan: { ...r.plan, id: planId } })),
    };
  });
  return { ...p, projectId: remap.get(p.projectId) ?? id(p.projectId, 'plan'), scenarios };
}
