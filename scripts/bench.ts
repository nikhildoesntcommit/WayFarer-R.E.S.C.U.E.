/** Trial cost on this machine, written to docs/bench/. usage: npm run bench -- "name of this device" */
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { APP } from '../src/constants';
import { BENCH_SIZES, benchCase } from '../src/engine/selftest';
import { solverCostMs } from '../src/engine/vv/routing';

const name = process.argv[2] ?? 'unnamed-device';
benchCase(100, 1); // warm up the just-in-time compiler
const rows = BENCH_SIZES.map((n) => benchCase(n, 5));
// ENG-05: one routing field on the largest grid the app builds, by the version 4 scheme and by the current one
solverCostMs('first', 3);
solverCostMs('multi2', 3);
const routing = { gridCells: 360 * 360, version4SchemeMs: +solverCostMs('first', 10).toFixed(1), currentSchemeMs: +solverCostMs('multi2', 10).toFixed(1) };
const record = {
  device: name, kind: 'node', when: new Date().toISOString().slice(0, 10), engine: APP.modelVersion, appVersion: APP.version,
  cpu: cpus()[0]?.model ?? 'unknown', cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), runtime: `node ${process.version}`,
  routingField: routing,
  rows: rows.map((r) => ({ people: r.people, setupMs: Math.round(r.setupMs), trialMs: Math.round(r.trialMs), simulatedS: Math.round(r.simulatedS) })),
};
mkdirSync('docs/bench', { recursive: true });
const file = `docs/bench/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}.json`;
writeFileSync(file, `${JSON.stringify(record, null, 1)}\n`);
console.log(file);
console.table(record.rows);
