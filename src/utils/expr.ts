/**
 * EDIT-12. A number typed into any measurement field may be an expression: `3.6+0.9`, `2*1.2`, `(12-0.2)/3`, and may
 * carry a unit (`450 cm`, `2400mm`, `3 m`), turned into metres. Only arithmetic is understood; nothing is evaluated as
 * code. Returns NaN for anything else.
 */
export function evalExpr(text: string, unit: 'm' | 'none' = 'm'): number {
  let s = text.trim().replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  let scale = 1;
  if (unit === 'm') {
    const m = /\s*(mm|cm|m)$/i.exec(s);
    if (m) { scale = m[1]!.toLowerCase() === 'mm' ? 0.001 : m[1]!.toLowerCase() === 'cm' ? 0.01 : 1; s = s.slice(0, m.index); }
  }
  let i = 0;
  const peek = () => s[i];
  const space = () => { while (s[i] === ' ') i++; };
  const num = (): number => {
    space();
    const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));
    if (!m) return NaN;
    i += m[0].length;
    return Number(m[0]);
  };
  const factor = (): number => {
    space();
    if (peek() === '-') { i++; return -factor(); }
    if (peek() === '+') { i++; return factor(); }
    if (peek() === '(') { i++; const v = sum(); space(); if (peek() !== ')') return NaN; i++; return v; }
    return num();
  };
  const product = (): number => {
    let v = factor();
    for (;;) { space(); const c = peek(); if (c !== '*' && c !== '/') return v; i++; const r = factor(); v = c === '*' ? v * r : v / r; }
  };
  const sum = (): number => {
    let v = product();
    for (;;) { space(); const c = peek(); if (c !== '+' && c !== '-') return v; i++; const r = product(); v = c === '+' ? v + r : v - r; }
  };
  if (!s) return NaN;
  const v = sum();
  space();
  return i === s.length && Number.isFinite(v) ? v * scale : NaN;
}
