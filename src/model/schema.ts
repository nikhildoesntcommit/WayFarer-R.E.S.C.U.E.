/**
 * A very small schema language (MODEL-01, MODEL-02). One description of the file format does three jobs, so they cannot
 * drift apart: it validates and cleans a file at load time, it is turned into the published JSON Schema
 * (docs/format/plan-v3.schema.json), and it documents every limit in one place.
 *
 * Validation is strict: wrong types, numbers out of range, over-long strings and over-long lists are errors, never
 * silently repaired. Fields the schema does not know are dropped (and counted), so nothing unexpected reaches the engine.
 */
export type Desc =
  | { t: 'num'; min: number; max: number; int?: boolean; doc?: string }
  | { t: 'str'; max: number; pattern?: string; doc?: string }
  | { t: 'bool'; doc?: string }
  | { t: 'enum'; values: readonly (string | number)[]; doc?: string }
  | { t: 'const'; value: string | number; doc?: string }
  | { t: 'arr'; item: Desc; min?: number; max: number; doc?: string }
  | { t: 'map'; value: Desc; maxKeys: number; keyPattern?: string; doc?: string }
  | { t: 'json'; maxBytes: number; doc?: string }
  | { t: 'obj'; fields: Record<string, Desc>; optional?: readonly string[]; doc?: string };

export const num = (min: number, max: number, doc?: string): Desc => ({ t: 'num', min, max, doc });
export const int = (min: number, max: number, doc?: string): Desc => ({ t: 'num', min, max, int: true, doc });
export const str = (max: number, doc?: string, pattern?: string): Desc => ({ t: 'str', max, pattern, doc });
export const bool = (doc?: string): Desc => ({ t: 'bool', doc });
export const oneOf = (values: readonly (string | number)[], doc?: string): Desc => ({ t: 'enum', values, doc });
export const exactly = (value: string | number, doc?: string): Desc => ({ t: 'const', value, doc });
export const arr = (item: Desc, max: number, doc?: string, min = 0): Desc => ({ t: 'arr', item, max, min, doc });
export const map = (value: Desc, maxKeys: number, doc?: string, keyPattern?: string): Desc => ({ t: 'map', value, maxKeys, keyPattern, doc });
export const json = (maxBytes: number, doc?: string): Desc => ({ t: 'json', maxBytes, doc });
export const obj = (fields: Record<string, Desc>, optional: readonly string[] = [], doc?: string): Desc => ({ t: 'obj', fields, optional, doc });

export interface Validation<T> {
  ok: boolean;
  /** the cleaned value (only known fields), present when ok */
  value?: T;
  /** at most MAX_ERRORS problems, each with the path to the offending value */
  errors: string[];
  /** fields that were present but are not part of the format, and were dropped */
  dropped: number;
}

const MAX_ERRORS = 20;
const MAX_DEPTH = 24;

/** Validate `input` against `d`. Never throws; never returns anything that was not described. */
export function validate<T>(d: Desc, input: unknown): Validation<T> {
  const errors: string[] = [];
  let dropped = 0;
  const err = (path: string, msg: string) => { if (errors.length < MAX_ERRORS) errors.push(`${path || 'file'}: ${msg}`); };
  const walk = (dd: Desc, v: unknown, path: string, depth: number): unknown => {
    if (depth > MAX_DEPTH) { err(path, 'nested too deeply'); return undefined; }
    switch (dd.t) {
      case 'num':
        if (typeof v !== 'number' || !Number.isFinite(v)) { err(path, 'must be a number'); return undefined; }
        if (dd.int && !Number.isInteger(v)) { err(path, 'must be a whole number'); return undefined; }
        if (v < dd.min || v > dd.max) { err(path, `must be between ${dd.min} and ${dd.max}`); return undefined; }
        return v;
      case 'str':
        if (typeof v !== 'string') { err(path, 'must be text'); return undefined; }
        if (v.length > dd.max) { err(path, `must be at most ${dd.max} characters`); return undefined; }
        if (dd.pattern && !new RegExp(dd.pattern).test(v)) { err(path, 'has characters or a form that is not allowed'); return undefined; }
        return v;
      case 'bool':
        if (typeof v !== 'boolean') { err(path, 'must be true or false'); return undefined; }
        return v;
      case 'enum':
        if (!dd.values.includes(v as string | number)) { err(path, `must be one of ${dd.values.join(', ')}`); return undefined; }
        return v;
      case 'const':
        if (v !== dd.value) { err(path, `must be ${JSON.stringify(dd.value)}`); return undefined; }
        return v;
      case 'arr': {
        if (!Array.isArray(v)) { err(path, 'must be a list'); return undefined; }
        if (v.length > dd.max) { err(path, `has ${v.length} items; at most ${dd.max} are allowed`); return undefined; }
        if (v.length < (dd.min ?? 0)) { err(path, `needs at least ${dd.min} items`); return undefined; }
        const out: unknown[] = [];
        for (let i = 0; i < v.length && errors.length < MAX_ERRORS; i++) out.push(walk(dd.item, v[i], `${path}[${i}]`, depth + 1));
        return out;
      }
      case 'map': {
        if (typeof v !== 'object' || v === null || Array.isArray(v)) { err(path, 'must be a set of named values'); return undefined; }
        const keys = Object.keys(v);
        if (keys.length > dd.maxKeys) { err(path, `has ${keys.length} entries; at most ${dd.maxKeys} are allowed`); return undefined; }
        const out: Record<string, unknown> = {};
        const re = dd.keyPattern ? new RegExp(dd.keyPattern) : null;
        for (const k of keys) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype' || (re && !re.test(k))) { err(`${path}.${k.slice(0, 40)}`, 'is not an allowed name'); continue; }
          out[k] = walk(dd.value, (v as Record<string, unknown>)[k], `${path}.${k}`, depth + 1);
        }
        return out;
      }
      case 'json': {
        let text: string;
        try { text = JSON.stringify(v); } catch { err(path, 'cannot be stored'); return undefined; }
        if (text === undefined || text.length > dd.maxBytes) { err(path, `is larger than ${dd.maxBytes} bytes`); return undefined; }
        return JSON.parse(text) as unknown; // a detached, plain copy
      }
      case 'obj': {
        if (typeof v !== 'object' || v === null || Array.isArray(v)) { err(path, 'must be an object'); return undefined; }
        const src = v as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const k of Object.keys(dd.fields)) {
          const present = Object.prototype.hasOwnProperty.call(src, k) && src[k] !== undefined && src[k] !== null;
          if (!present) {
            if (!dd.optional?.includes(k)) err(path ? `${path}.${k}` : k, 'is missing');
            continue;
          }
          out[k] = walk(dd.fields[k]!, src[k], path ? `${path}.${k}` : k, depth + 1);
        }
        for (const k of Object.keys(src)) if (!Object.prototype.hasOwnProperty.call(dd.fields, k)) dropped++;
        return out;
      }
    }
  };
  const value = walk(d, input, '', 0);
  return errors.length === 0 ? { ok: true, value: value as T, errors, dropped } : { ok: false, errors, dropped };
}

/** The same description as a JSON Schema (draft 2020-12) document. */
export function toJsonSchema(d: Desc): Record<string, unknown> {
  const withDoc = (o: Record<string, unknown>, dd: Desc) => (dd.doc ? { description: dd.doc, ...o } : o);
  switch (d.t) {
    case 'num': return withDoc({ type: d.int ? 'integer' : 'number', minimum: d.min, maximum: d.max }, d);
    case 'str': return withDoc({ type: 'string', maxLength: d.max, ...(d.pattern ? { pattern: d.pattern } : {}) }, d);
    case 'bool': return withDoc({ type: 'boolean' }, d);
    case 'enum': return withDoc({ enum: [...d.values] }, d);
    case 'const': return withDoc({ const: d.value }, d);
    case 'arr': return withDoc({ type: 'array', items: toJsonSchema(d.item), maxItems: d.max, ...(d.min ? { minItems: d.min } : {}) }, d);
    case 'map': return withDoc({ type: 'object', additionalProperties: toJsonSchema(d.value), maxProperties: d.maxKeys, ...(d.keyPattern ? { propertyNames: { pattern: d.keyPattern } } : {}) }, d);
    case 'json': return withDoc({}, d);
    case 'obj': {
      const required = Object.keys(d.fields).filter((k) => !d.optional?.includes(k));
      return withDoc({
        type: 'object',
        properties: Object.fromEntries(Object.entries(d.fields).map(([k, v]) => [k, toJsonSchema(v)])),
        ...(required.length ? { required } : {}),
      }, d);
    }
  }
}
