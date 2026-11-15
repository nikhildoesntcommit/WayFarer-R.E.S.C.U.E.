/**
 * Deterministic mathematics (ENG-16).
 *
 * JavaScript guarantees the exact result of + - * / and Math.sqrt on every engine, but NOT of Math.exp, log, sin, cos,
 * atan2, pow, cbrt or hypot: each browser may round those differently in the last digit. A crowd simulation amplifies a
 * last-digit difference into different trajectories, so "the same seed gives the same answer on every device" would be
 * false. Everything on the simulation path therefore uses the functions in this file, which are built only from the
 * exactly-specified operations and so give bit-identical results in every engine.
 *
 * They are accurate to about 1e-15 relative (tested against the built-in functions), not correctly rounded; what matters
 * here is that they are the SAME everywhere.
 */
const LN2_HI = 6.93147180369123816490e-01;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700;
const PIO2_HI = 1.57079632673412561417;
const PIO2_LO = 6.07710050650619224932e-11;
const TWO_OVER_PI = 0.63661977236758134308;
export const D_PI = 3.141592653589793;
const SQRT3 = 1.7320508075688772;
const PI_6 = 0.5235987755982988;

const bits = new DataView(new ArrayBuffer(8));

/** 2^k for integer k, exactly (0 or Infinity outside the range of a double). */
function pow2(k: number): number {
  if (k > 1023) return Infinity;
  if (k < -1074) return 0;
  if (k >= -1022) { bits.setUint32(0, (k + 1023) << 20); bits.setUint32(4, 0); return bits.getFloat64(0); }
  // subnormal: one set bit below the normal range
  const shift = k + 1074;
  if (shift >= 32) { bits.setUint32(0, 1 << (shift - 32)); bits.setUint32(4, 0); } else { bits.setUint32(0, 0); bits.setUint32(4, (1 << shift) >>> 0); }
  return bits.getFloat64(0);
}

/** e^x */
export function dexp(x: number): number {
  if (x !== x) return NaN;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019412) return 0;
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO; // |r| <= ln2 / 2
  // Taylor series of e^r to r^13 (the next term is below 5e-18)
  let p = 1 / 6227020800;
  p = p * r + 1 / 479001600;
  p = p * r + 1 / 39916800;
  p = p * r + 1 / 3628800;
  p = p * r + 1 / 362880;
  p = p * r + 1 / 40320;
  p = p * r + 1 / 5040;
  p = p * r + 1 / 720;
  p = p * r + 1 / 120;
  p = p * r + 1 / 24;
  p = p * r + 1 / 6;
  p = p * r + 0.5;
  p = p * r + 1;
  p = p * r + 1;
  // scale in two steps so that results near the bottom of the range do not round twice
  if (k > 1000) return p * pow2(1000) * pow2(k - 1000);
  if (k < -1000) return p * pow2(-1000) * pow2(k + 1000);
  return p * pow2(k);
}

/** natural logarithm */
export function dlog(x: number): number {
  if (x !== x || x < 0) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return Infinity;
  let e = 0;
  if (x < 2.2250738585072014e-308) { x *= 18014398509481984; e = -54; } // subnormal: scale by 2^54
  bits.setFloat64(0, x);
  const hi = bits.getUint32(0);
  e += ((hi >>> 20) & 0x7ff) - 1023;
  bits.setUint32(0, (hi & 0x000fffff) | 0x3ff00000); // mantissa in [1, 2)
  let m = bits.getFloat64(0);
  if (m > 1.4142135623730951) { m *= 0.5; e += 1; }
  // log(m) = 2 atanh(s), s = (m - 1) / (m + 1), |s| <= 0.1716
  const s = (m - 1) / (m + 1);
  const z = s * s;
  let p = 1 / 25;
  p = p * z + 1 / 23;
  p = p * z + 1 / 21;
  p = p * z + 1 / 19;
  p = p * z + 1 / 17;
  p = p * z + 1 / 15;
  p = p * z + 1 / 13;
  p = p * z + 1 / 11;
  p = p * z + 1 / 9;
  p = p * z + 1 / 7;
  p = p * z + 1 / 5;
  p = p * z + 1 / 3;
  p = p * z + 1;
  return e * LN2_HI + (2 * s * p + e * LN2_LO);
}

function sinKernel(r: number): number {
  const z = r * r;
  let p = -1 / 121645100408832000;
  p = p * z + 1 / 355687428096000;
  p = p * z - 1 / 1307674368000;
  p = p * z + 1 / 6227020800;
  p = p * z - 1 / 39916800;
  p = p * z + 1 / 362880;
  p = p * z - 1 / 5040;
  p = p * z + 1 / 120;
  p = p * z - 1 / 6;
  return r + r * z * p;
}
function cosKernel(r: number): number {
  const z = r * r;
  let p = 1 / 6402373705728000;
  p = p * z - 1 / 20922789888000;
  p = p * z + 1 / 87178291200;
  p = p * z - 1 / 479001600;
  p = p * z + 1 / 3628800;
  p = p * z - 1 / 40320;
  p = p * z + 1 / 720;
  p = p * z - 1 / 24;
  p = p * z + 0.5;
  return 1 - z * p;
}
/** Reduce x to r in [-pi/4, pi/4] and the quadrant. Accurate for |x| up to about 1e5, far beyond anything used here. */
function reduce(x: number): { r: number; q: number } {
  const k = Math.round(x * TWO_OVER_PI);
  return { r: x - k * PIO2_HI - k * PIO2_LO, q: ((k % 4) + 4) % 4 };
}
export function dsin(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  const { r, q } = reduce(x);
  return q === 0 ? sinKernel(r) : q === 1 ? cosKernel(r) : q === 2 ? -sinKernel(r) : -cosKernel(r);
}
export function dcos(x: number): number {
  if (x !== x || x === Infinity || x === -Infinity) return NaN;
  const { r, q } = reduce(x);
  return q === 0 ? cosKernel(r) : q === 1 ? -sinKernel(r) : q === 2 ? -cosKernel(r) : sinKernel(r);
}

/** arctangent of a number in [0, tan(pi/12)] by its series */
function atanSmall(x: number): number {
  const z = x * x;
  let p = 1 / 33;
  p = p * z - 1 / 31;
  p = p * z + 1 / 29;
  p = p * z - 1 / 27;
  p = p * z + 1 / 25;
  p = p * z - 1 / 23;
  p = p * z + 1 / 21;
  p = p * z - 1 / 19;
  p = p * z + 1 / 17;
  p = p * z - 1 / 15;
  p = p * z + 1 / 13;
  p = p * z - 1 / 11;
  p = p * z + 1 / 9;
  p = p * z - 1 / 7;
  p = p * z + 1 / 5;
  p = p * z - 1 / 3;
  return x + x * z * p;
}
export function datan(x: number): number {
  if (x !== x) return NaN;
  const neg = x < 0;
  let a = neg ? -x : x;
  let add = 0;
  let flip = false;
  if (a > 1) { a = 1 / a; flip = true; }
  if (a > 0.2679491924311227) { a = (a * SQRT3 - 1) / (SQRT3 + a); add = PI_6; }
  let r = add + atanSmall(a);
  if (flip) r = D_PI / 2 - r;
  return neg ? -r : r;
}
export function datan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + D_PI : datan(y / x) - D_PI;
  return y > 0 ? D_PI / 2 : y < 0 ? -D_PI / 2 : 0;
}

/** x^y for x >= 0 */
export function dpow(x: number, y: number): number {
  if (y === 0) return 1;
  if (x === 0) return y > 0 ? 0 : Infinity;
  if (x < 0) return NaN;
  return dexp(y * dlog(x));
}

/** cube root */
export function dcbrt(x: number): number {
  if (x === 0 || x !== x) return x;
  const a = x < 0 ? -x : x;
  let t = dexp(dlog(a) / 3);
  t = t - (t * t * t - a) / (3 * t * t); // one Newton step
  return x < 0 ? -t : t;
}

/** sqrt(x² + y²). Math.hypot is not specified to the last digit; this is. */
export const hyp = (x: number, y: number): number => Math.sqrt(x * x + y * y);

/**
 * e^u from a table, for the innermost loop of the movement model (tens of millions of calls per run). Linear
 * interpolation between entries 1/256 apart: relative error below 2e-6, far below anything that matters to the steering
 * term it is used for, and of course the same in every engine.
 */
const TABLE_LO = -12;
const TABLE_HI = 4;
const TABLE_STEP = 1 / 256;
const TABLE = new Float64Array(Math.round((TABLE_HI - TABLE_LO) / TABLE_STEP) + 2);
for (let i = 0; i < TABLE.length; i++) TABLE[i] = dexp(TABLE_LO + i * TABLE_STEP);
export function fastExp(u: number): number {
  if (u <= TABLE_LO) return 0;
  if (u >= TABLE_HI) return TABLE[TABLE.length - 2]!;
  const f = (u - TABLE_LO) / TABLE_STEP;
  const i = f | 0;
  return TABLE[i]! + (TABLE[i + 1]! - TABLE[i]!) * (f - i);
}
