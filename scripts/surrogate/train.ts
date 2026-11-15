/**
 * Trains the estimator model on simulator output and writes it as JSON for the browser. Plain TypeScript, no ML library:
 * a 11 -> 32 -> 32 -> 3 network with ReLU, trained with Adam and early stopping, plus a ridge-regression baseline.
 * usage: npx vite-node scripts/surrogate/train.ts src/ai/surrogate-weights.json ds1.jsonl ds2.jsonl ...
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { FEATURE_NAMES } from '../../src/ai/surrogateFeatures';
import { SeededRandom } from '../../src/utils/seeds';

const [out, ...files] = process.argv.slice(2);
interface Row { f: number[]; p50: number; p95: number; lost: number }
const rows: Row[] = files.flatMap((f) => readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as Row))
  .filter((r) => r.f.every(Number.isFinite) && r.p95 > 0 && r.p50 > 0 && Number.isFinite(r.lost));
const X = rows.map((r) => r.f);
const Y = rows.map((r) => [Math.log(r.p95), Math.log(r.p50), Math.sqrt(Math.max(0, r.lost))]);
const D = X[0]!.length;
const K = 3;

// 80/20 split, fixed shuffle
const order = rows.map((_, i) => i);
const sh = new SeededRandom(7);
for (let i = order.length - 1; i > 0; i--) { const j = sh.int(i + 1); [order[i], order[j]] = [order[j]!, order[i]!]; }
const nTest = Math.round(rows.length * 0.2);
const te = order.slice(0, nTest);
const tr = order.slice(nTest);
const col = (M: number[][], idx: number[], j: number) => idx.map((i) => M[i]![j]!);
const meanOf = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const stdOf = (v: number[]) => { const m = meanOf(v); return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length) + 1e-9; };
const mx = Array.from({ length: D }, (_, j) => meanOf(col(X, tr, j)));
const sx = Array.from({ length: D }, (_, j) => stdOf(col(X, tr, j)));
const my = Array.from({ length: K }, (_, j) => meanOf(col(Y, tr, j)));
const sy = Array.from({ length: K }, (_, j) => stdOf(col(Y, tr, j)));
const nx = (i: number) => X[i]!.map((v, j) => (v - mx[j]!) / sx[j]!);
const ny = (i: number) => Y[i]!.map((v, j) => (v - my[j]!) / sy[j]!);

const SIZES = [D, 32, 32, K];
interface Net { W: Float64Array[]; b: Float64Array[] }
function initNet(rng: SeededRandom): Net {
  const W: Float64Array[] = [];
  const b: Float64Array[] = [];
  for (let l = 0; l < SIZES.length - 1; l++) {
    const fanIn = SIZES[l]!;
    const w = new Float64Array(SIZES[l + 1]! * fanIn);
    for (let k = 0; k < w.length; k++) w[k] = rng.normal() * Math.sqrt(2 / fanIn);
    W.push(w);
    b.push(new Float64Array(SIZES[l + 1]!));
  }
  return { W, b };
}
function forward(net: Net, x: number[], acts?: Float64Array[]): Float64Array {
  let a = Float64Array.from(x);
  acts?.push(a);
  for (let l = 0; l < net.W.length; l++) {
    const nIn = SIZES[l]!;
    const nOut = SIZES[l + 1]!;
    const z = new Float64Array(nOut);
    for (let j = 0; j < nOut; j++) {
      let s = net.b[l]![j]!;
      for (let i = 0; i < nIn; i++) s += net.W[l]![j * nIn + i]! * a[i]!;
      z[j] = l < net.W.length - 1 && s < 0 ? 0 : s;
    }
    a = z;
    acts?.push(a);
  }
  return a;
}
const mse = (net: Net, idx: number[]) => idx.reduce((s, i) => { const p = forward(net, nx(i)); const t = ny(i); return s + p.reduce((q, v, j) => q + (v - t[j]!) ** 2, 0); }, 0) / (idx.length * K);

function train(seed: number): { net: Net; val: number } {
  const rng = new SeededRandom(seed);
  const net = initNet(rng);
  const idx = tr.slice();
  for (let i = idx.length - 1; i > 0; i--) { const j = rng.int(i + 1); [idx[i], idx[j]] = [idx[j]!, idx[i]!]; }
  const nVal = Math.round(idx.length * 0.1);
  const val = idx.slice(0, nVal);
  const fit = idx.slice(nVal);
  const mW = net.W.map((w) => new Float64Array(w.length));
  const vW = net.W.map((w) => new Float64Array(w.length));
  const mB = net.b.map((w) => new Float64Array(w.length));
  const vB = net.b.map((w) => new Float64Array(w.length));
  const lr = 2e-3, b1 = 0.9, b2 = 0.999, alpha = 1e-3, batch = 32;
  let best = Infinity;
  let bestNet: Net = net;
  let since = 0;
  let step = 0;
  for (let epoch = 0; epoch < 3000 && since < 60; epoch++) {
    for (let i = fit.length - 1; i > 0; i--) { const j = rng.int(i + 1); [fit[i], fit[j]] = [fit[j]!, fit[i]!]; }
    for (let s = 0; s < fit.length; s += batch) {
      const gW = net.W.map((w) => new Float64Array(w.length));
      const gB = net.b.map((w) => new Float64Array(w.length));
      const end = Math.min(fit.length, s + batch);
      for (let q = s; q < end; q++) {
        const acts: Float64Array[] = [];
        const p = forward(net, nx(fit[q]!), acts);
        const t = ny(fit[q]!);
        let delta = Float64Array.from(p, (v, j) => (2 * (v - t[j]!)) / K);
        for (let l = net.W.length - 1; l >= 0; l--) {
          const nIn = SIZES[l]!;
          const nOut = SIZES[l + 1]!;
          const aIn = acts[l]!;
          const prev = new Float64Array(nIn);
          for (let j = 0; j < nOut; j++) {
            const d = delta[j]!;
            if (d === 0) continue;
            gB[l]![j] = gB[l]![j]! + d;
            for (let i = 0; i < nIn; i++) { gW[l]![j * nIn + i] = gW[l]![j * nIn + i]! + d * aIn[i]!; prev[i] = prev[i]! + d * net.W[l]![j * nIn + i]!; }
          }
          if (l > 0) for (let i = 0; i < nIn; i++) if (aIn[i]! <= 0) prev[i] = 0;
          delta = prev;
        }
      }
      step++;
      const n = end - s;
      const upd = (w: Float64Array, g: Float64Array, m: Float64Array, v: Float64Array, decay: number) => {
        for (let k = 0; k < w.length; k++) {
          const gr = g[k]! / n + decay * w[k]!;
          m[k] = b1 * m[k]! + (1 - b1) * gr;
          v[k] = b2 * v[k]! + (1 - b2) * gr * gr;
          w[k] = w[k]! - (lr * (m[k]! / (1 - b1 ** step))) / (Math.sqrt(v[k]! / (1 - b2 ** step)) + 1e-8);
        }
      };
      for (let l = 0; l < net.W.length; l++) { upd(net.W[l]!, gW[l]!, mW[l]!, vW[l]!, alpha); upd(net.b[l]!, gB[l]!, mB[l]!, vB[l]!, 0); }
    }
    const v = mse(net, val);
    if (v < best - 1e-5) { best = v; since = 0; bestNet = { W: net.W.map((w) => w.slice()), b: net.b.map((w) => w.slice()) }; } else since++;
  }
  return { net: bestNet, val: best };
}

let chosen: { net: Net; val: number } | null = null;
for (let seed = 0; seed < 5; seed++) {
  const r = train(seed);
  console.log('seed', seed, 'validation mse', r.val.toFixed(4));
  if (!chosen || r.val < chosen.val) chosen = r;
}
const net = chosen!.net;
const predict = (i: number) => Array.from(forward(net, nx(i)), (v, j) => v * sy[j]! + my[j]!);

// ridge baseline (normal equations, Gauss-Jordan)
function ridge(): (i: number) => number[] {
  const n = D + 1;
  const A = Array.from({ length: n }, () => new Float64Array(n));
  const B = Array.from({ length: n }, () => new Float64Array(K));
  for (const i of tr) {
    const x = [...nx(i), 1];
    const y = ny(i);
    for (let a = 0; a < n; a++) { for (let b = 0; b < n; b++) A[a]![b] = A[a]![b]! + x[a]! * x[b]!; for (let k = 0; k < K; k++) B[a]![k] = B[a]![k]! + x[a]! * y[k]!; }
  }
  for (let a = 0; a < D; a++) A[a]![a] = A[a]![a]! + 1;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r]![c]!) > Math.abs(A[p]![c]!)) p = r;
    [A[c], A[p]] = [A[p]!, A[c]!]; [B[c], B[p]] = [B[p]!, B[c]!];
    const d = A[c]![c]!;
    for (let b = 0; b < n; b++) A[c]![b] = A[c]![b]! / d;
    for (let k = 0; k < K; k++) B[c]![k] = B[c]![k]! / d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r]![c]!;
      if (f === 0) continue;
      for (let b = 0; b < n; b++) A[r]![b] = A[r]![b]! - f * A[c]![b]!;
      for (let k = 0; k < K; k++) B[r]![k] = B[r]![k]! - f * B[c]![k]!;
    }
  }
  return (i) => { const x = [...nx(i), 1]; return Array.from({ length: K }, (_, k) => x.reduce((s, v, a) => s + v * B[a]![k]!, 0) * sy[k]! + my[k]!); };
}
const lin = ridge();

function report(pred: (i: number) => number[], name: string) {
  const P = te.map(pred);
  const t95 = te.map((i) => rows[i]!.p95);
  const p95 = P.map((p) => Math.exp(p[0]!));
  const r2 = (j: number) => { const t = te.map((i) => Y[i]![j]!); const m = meanOf(t); return 1 - t.reduce((s, v, k) => s + (v - P[k]![j]!) ** 2, 0) / t.reduce((s, v) => s + (v - m) ** 2, 0); };
  const rel = p95.map((v, k) => Math.abs(v - t95[k]!) / t95[k]!);
  const sorted = rel.slice().sort((a, b) => a - b);
  return {
    model: name, p95_mape_pct: 100 * meanOf(rel), p95_r2_log: r2(0), p50_r2_log: r2(1),
    lost_mae_pct_points: 100 * meanOf(P.map((p, k) => Math.abs(Math.max(0, p[2]!) ** 2 - rows[te[k]!]!.lost))),
    p95_within_20pct: rel.filter((v) => v < 0.2).length / rel.length,
    p95_abs_error_p95_pct: 100 * sorted[Math.floor(0.95 * (sorted.length - 1))]!,
  };
}
const mlpR = report(predict, 'mlp');
const linR = report(lin, 'linear');
console.log(rows.length, 'scenarios; test', te.length);
console.log(mlpR);
console.log(linR);
const resid = te.map((i) => Math.abs(predict(i)[0]! - Y[i]![0]!)).sort((a, b) => a - b);
const band = resid[Math.floor(0.8 * (resid.length - 1))]!;
const q = (j: number, p: number) => { const v = X.map((x) => x[j]!).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.max(0, Math.round(p * (v.length - 1))))]!; };
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
writeFileSync(out!, JSON.stringify({
  version: 2, engine: 'wayfarer-engine-4.0', n_train: tr.length, n_test: te.length, features: [...FEATURE_NAMES],
  mean: mx.map(r6), std: sx.map(r6), outMean: my.map(r6), outStd: sy.map(r6),
  layers: net.W.map((w, l) => ({ W: Array.from({ length: SIZES[l + 1]! }, (_, j) => Array.from(w.slice(j * SIZES[l]!, (j + 1) * SIZES[l]!), r6)), b: Array.from(net.b[l]!, r6) })),
  lo: Array.from({ length: D }, (_, j) => r6(q(j, 0.005))), hi: Array.from({ length: D }, (_, j) => r6(q(j, 0.995))),
  band80Log: Math.round(band * 1e4) / 1e4, metrics: { mlp: mlpR, linear: linR },
}));
