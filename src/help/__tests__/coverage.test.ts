import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeTools } from '../../editor/registry';
import { defaultSettings } from '../../settings';
import { HELP_SECTIONS, HELP_TOPICS, isTopic, sectionAnchor, type HelpSection } from '../topics';

/**
 * DOC-02, done when "coverage checked by a lint over component metadata". The metadata are the editor's tool registry,
 * the results workspace's list of views and the settings; every entry in them must have a help topic, every "?" in the
 * interface must name a topic that exists, every topic must be shown somewhere, and every topic's "More" must lead to a
 * section the Help page has.
 */
const SRC = join(__dirname, '..', '..');
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === '__tests__' ? [] : sources(p);
    return /\.tsx?$/.test(f) ? [p] : [];
  });
}
const code = sources(SRC).map((p) => readFileSync(p, 'utf8')).join('\n');

describe('in-context help covers the interface (DOC-02)', () => {
  it('every editor tool, in both layers, has a topic', () => {
    for (const mode of ['draw', 'mark'] as const) {
      for (const tool of makeTools(mode)) expect(isTopic(`tool.${tool.id}`), `tool.${tool.id}`).toBe(true);
    }
  });

  it('every results view has a topic', () => {
    const ws = readFileSync(join(SRC, 'results', 'Workspace.tsx'), 'utf8');
    const list = ws.match(/export const TABS[^=]*= \[(.*?)\];/s)![1]!;
    const ids = [...list.matchAll(/id: '([a-z]+)'/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThanOrEqual(8);
    for (const id of ids) expect(isTopic(`results.tab.${id}`), `results.tab.${id}`).toBe(true);
  });

  it('every setting has a topic', () => {
    for (const k of Object.keys(defaultSettings())) expect(isTopic(`setting.${k}`), `setting.${k}`).toBe(true);
  });

  it('every "?" names a topic that exists, and every topic is shown somewhere', () => {
    const literal = [...code.matchAll(/<Info topic="([^"]+)"/g)].map((m) => m[1]!);
    for (const id of literal) expect(isTopic(id), id).toBe(true);
    // families shown through one template, whose members the tests above check against their registries
    const families = [...code.matchAll(/topic(?:Of\(|=\{)`([a-z.]+)\$\{/g)].map((m) => m[1]!);
    expect(new Set(families)).toEqual(new Set(['tool.', 'results.tab.', 'setting.']));
    const unshown = Object.keys(HELP_TOPICS).filter((id) => !literal.includes(id) && !families.some((f) => id.startsWith(f)));
    expect(unshown).toEqual([]);
  });

  it('every topic says what it is in a sentence or two and leads to a Help section that exists', () => {
    const help = ['HelpPage.tsx', 'RealTests.tsx'].map((f) => readFileSync(join(SRC, 'help', f), 'utf8')).join('\n');
    for (const s of Object.keys(HELP_SECTIONS)) expect(help, `Help page heading for ${s}`).toContain(`id={sectionAnchor('${s}')}`);
    for (const [id, tp] of Object.entries(HELP_TOPICS)) {
      expect(tp.what.length, id).toBeGreaterThanOrEqual(30);
      expect(tp.what.length, id).toBeLessThanOrEqual(260);
      expect(tp.what.trim().endsWith('.'), id).toBe(true);
      expect(Object.keys(HELP_SECTIONS), id).toContain(tp.more);
    }
    expect(new Set((Object.keys(HELP_SECTIONS) as HelpSection[]).map(sectionAnchor)).size).toBe(Object.keys(HELP_SECTIONS).length);
  });
});
