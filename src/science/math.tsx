/**
 * Equations as MathML, which every current browser typesets itself. Each is written with a few small builders, so that
 * the source reads roughly like the equation; the strings are constants of this file and never come from a user.
 */
const i = (s: string) => `<mi>${s}</mi>`;
const up = (s: string) => `<mi mathvariant="normal">${s}</mi>`;
const n = (s: string | number) => `<mn>${s}</mn>`;
const o = (s: string) => `<mo>${s}</mo>`;
const t = (s: string) => `<mtext>${s}</mtext>`;
const r = (...x: string[]) => `<mrow>${x.join('')}</mrow>`;
const sub = (a: string, b: string) => `<msub>${a}${b}</msub>`;
const sup = (a: string, b: string) => `<msup>${a}${b}</msup>`;
const ss = (a: string, b: string, c: string) => `<msubsup>${a}${b}${c}</msubsup>`;
const frac = (a: string, b: string) => `<mfrac>${a}${b}</mfrac>`;
const vec = (s: string) => `<mi mathvariant="bold">${s}</mi>`;
const par = (...x: string[]) => r('<mo fence="true">(</mo>', ...x, '<mo fence="true">)</mo>');
const abs = (...x: string[]) => r('<mo fence="true" stretchy="false">|</mo>', ...x, '<mo fence="true" stretchy="false">|</mo>');
const gap = '<mspace width="1.2em"/>';
const EQ = o('='), PLUS = o('+'), MINUS = o('−'), DOT = o('⋅');

const E = {
  eikonal: [r(abs(o('∇'), i('T'), par(vec('x'))), EQ, frac(n(1), r(i('F'), par(vec('x')))), o(','), gap, i('T'), EQ, n(0), t('\u00a0on every exit')), 'The size of the gradient of T at x equals one over F at x, with T zero on every exit'],
  upwind: [r(sup(par(frac(r(i('T'), MINUS, sub(i('T'), i('x'))), i('h'))), n(2)), PLUS, sup(par(frac(r(i('T'), MINUS, sub(i('T'), i('y'))), i('h'))), n(2)), EQ, frac(n(1), sup(i('F'), n(2)))), 'T minus T x over h, squared, plus T minus T y over h, squared, equals one over F squared'],
  motion: [r(frac(r(up('d'), sub(vec('x'), i('i'))), r(up('d'), i('t'))), EQ, o('min'), par(sub(i('v'), i('i')), o(','), frac(r(sub(i('s'), i('i')), MINUS, n(2), i('r')), i('τ'))), sub(vec('e'), i('i'))), 'The velocity of person i is the smaller of their free speed and the gap ahead less two body radii, over tau, along the direction e i'],
  direction: [r(sub(vec('e'), i('i')), o('∝'), MINUS, frac(r(o('∇'), i('T')), abs(o('∇'), i('T'))), PLUS, r(sub(o('∑'), i('j')), i('a'), sup(i('e'), r(o('('), n(2), i('r'), MINUS, sub(i('d'), i('ij')), o(')'), o('/'), i('D'))), sub(vec('n'), i('ij')))), 'The direction is down the gradient of T, plus a push away from each neighbour that fades exponentially with distance'],
  weidmann: [r(i('v'), par(i('ρ')), EQ, n('1.34'), par(n(1), MINUS, sup(i('e'), r(MINUS, n('1.913'), o('('), n(1), o('/'), i('ρ'), MINUS, n(1), o('/'), n('5.4'), o(')'))))), 'v of rho equals 1.34 times one minus e to the minus 1.913 times one over rho minus one over 5.4'],
  door: [r(i('q'), EQ, n('1.3'), par(i('w'), MINUS, n('0.30')), gap, t('people per second')), 'q equals 1.3 times w minus 0.30, in people per second'],
  reaction: [r(sub(i('t'), i('i')), EQ, i('B'), DOT, sub(i('R'), t('room')), PLUS, sub(i('P'), i('i')), MINUS, sub(i('L'), i('i')), o(','), gap, t('median of\u00a0'), i('R'), EQ, n(30), par(n(1), MINUS, sup(i('e'), r(MINUS, i('A'), o('/'), n(65))))), 'The reaction time of person i is a building factor times a room delay, plus a personal delay, less a head start for being near the danger; the median room delay in seconds is 30 times one minus e to the minus floor area over 65'],
  mc: [r(sub(i('P'), n(95)), EQ, t('inf'), r('<mo fence="true">{</mo>', i('t'), o(':'), frac(n(1), i('N')), r(`<munderover><mo>∑</mo>${r(i('k'), EQ, n(1))}${i('N')}</munderover>`, sub(n('𝟏'), r(sub(i('T'), i('k')), o('≤'), i('t')))), o('≥'), n('0.95'), '<mo fence="true">}</mo>')), 'P 95 is the smallest time t by which at least 95 percent of the N trials have ended'],
  crn: [r(up('Var'), par(i('X'), MINUS, i('Y')), EQ, up('Var'), i('X'), PLUS, up('Var'), i('Y'), gap, MINUS, n(2), up('Cov'), par(i('X'), o(','), i('Y'))), 'The variance of X minus Y equals the variance of X plus the variance of Y minus twice their covariance'],
  fire: [r(i('Q'), EQ, i('α'), sup(i('t'), n(2)), o(','), gap, i('α'), EQ, n('0.0469'), t('\u00a0kW/s²')), 'Q equals alpha t squared, with alpha 0.0469 kilowatts per second squared'],
  plume: [r(sub(i('ṁ'), i('p')), EQ, n('0.071'), ss(i('Q'), i('c'), r(n(1), o('/'), n(3))), sup(i('z'), r(n(5), o('/'), n(3))), PLUS, n('0.0018'), sub(i('Q'), i('c'))), 'The plume mass flow is 0.071 Q c to the one third, z to the five thirds, plus 0.0018 Q c'],
  layer: [r(i('A'), frac(r(up('d'), i('z')), r(up('d'), i('t'))), EQ, MINUS, frac(n(1), n(353)), par(sub(i('T'), n(0)), sub(i('ṁ'), i('p')), PLUS, frac(sub(i('Q'), t('gas')), sub(i('c'), i('p'))))), 'The floor area times the rate of change of the layer height equals minus the volume of smoke arriving each second'],
  purser: [r(frac(i('v'), sub(i('v'), n(0))), EQ, n('1.236'), MINUS, n('1.738'), i('D'), o(','), gap, n('0.13'), o('<'), i('D'), o('<'), n('0.55'), t('\u00a0m⁻¹')), 'Speed as a share of free speed is 1.236 minus 1.738 D, for optical density D between 0.13 and 0.55 per metre'],
  fed: [r(t('FED'), EQ, o('∫'), par(frac(r(n('2.764'), o('×'), sup(n(10), r(MINUS, n(5))), sup(par(t('CO')), n('1.036'))), n(60)), PLUS, frac(sup(i('θ'), n('3.4')), n('3×10⁹'))), up('d'), i('t')), 'The dose is the integral over time of a carbon monoxide term and a hot gas term; at one the person collapses'],
  radiant: [r(i('q″'), EQ, frac(r(sub(i('χ'), i('r')), i('Q')), r(n(4), i('π'), sup(i('d'), n(2))))), 'Radiant heat is the radiated share of Q spread over a sphere of radius d'],
  rotation: [r(vec('c'), EQ, MINUS, sub(i('R'), i('z')), par(i('α')), sub(i('R'), i('x')), par(i('β')), sub(i('R'), i('y')), par(i('γ')), vec('k')), 'The camera direction is minus the rotation about z by alpha, about x by beta, about y by gamma, applied to the unit vector k'],
  reach: [r(i('d'), EQ, frac(i('h'), r(o('tan'), i('θ'))), o(','), gap, frac(r(o('∂'), i('d')), r(o('∂'), i('θ'))), EQ, MINUS, frac(r(sup(i('h'), n(2)), PLUS, sup(i('d'), n(2))), i('h'))), 'd equals h over tan theta; its sensitivity to theta is minus h squared plus d squared over h'],
  square: [r('<munder><mo>min</mo>', r(i('φ'), o(','), i('c')), '</munder>', r(sub(o('∑'), i('k')), sub(i('w'), i('k')), sup(par(sub(vec('n'), i('k')), par(i('φ')), DOT, sub(vec('p'), i('k')), MINUS, sub(i('c'), i('k'))), n(2)))), 'Minimise over the direction phi and the wall offsets c the weighted sum of squared distances of the corners from their walls'],
  quake: [r(sub(o('log'), n(10)), i('L'), EQ, MINUS, n('2.44'), PLUS, n('0.59'), i('M')), 'Log L equals minus 2.44 plus 0.59 M'],
  echo: [r(i('d'), EQ, frac(r(i('c'), i('t')), n(2)), o(','), gap, i('c'), o('≈'), n(343), t('\u00a0m/s')), 'd equals c t over two, with c about 343 metres per second'],
} as const satisfies Record<string, readonly [string, string]>;

export type EquationId = keyof typeof E;

/** A display equation. `label` is read out in its place by a screen reader that does not read MathML. */
export function Equation({ id }: { id: EquationId }) {
  const [body, label] = E[id];
  // the parts of an equation with a condition or a second formula stand side by side, or below each other on a phone
  const html = body.split(gap).map((p, k, all) => `<math display="block">${k > 0 ? '<mrow>' : ''}${p}${k < all.length - 1 ? '</mrow>' : ''}</math>`).join('');
  return <div className="equation" role="math" aria-label={label} dangerouslySetInnerHTML={{ __html: html }} />;
}
