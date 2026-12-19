import { useEffect, useState } from 'react';
import { sectionAnchor } from './topics';
import { FIELD_TESTS, PREDICTIONS, type FieldTest } from './fieldTests';

const KEY = 'wayfarer.realtests.v1';
type Records = Partial<Record<FieldTest['id'], string[]>>;
const load = (): Records => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Records; } catch { return {}; } };
const num = (s: string | undefined) => { const v = Number((s ?? '').replace(',', '.')); return s?.trim() && Number.isFinite(v) ? v : null; };

function expectation(t: FieldTest): string {
  const p = PREDICTIONS[t.id];
  if (t.id === 'scout') return 'A perfect count is 50.';
  if (t.id === 'scan') return `WayFarer expects an error within ${p.high.toFixed(1)} m either way.`;
  return `WayFarer predicts ${Math.round(p.typical)} ${t.unit}, and nine results in ten between ${Math.round(p.low)} and ${Math.round(p.high)} ${t.unit}.`;
}

function Outcome({ t, values }: { t: FieldTest; values: number[] }) {
  if (!values.length) return null;
  const p = PREDICTIONS[t.id];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const inside = values.filter((v) => v >= p.low && v <= p.high).length;
  const digits = t.unit === 'm' ? 2 : 1;
  return (
    <p className="rt-outcome" data-testid={`real-${t.id}-outcome`}>
      Measured mean <strong>{mean.toFixed(digits)} {t.unit}</strong>
      {t.id === 'scan' || t.id === 'scout' ? null : <>, {Math.abs(((mean - p.typical) / p.typical) * 100).toFixed(0)} % {mean >= p.typical ? 'above' : 'below'} the prediction</>}.
      {t.id === 'scout' ? null : ` ${inside} of ${values.length} inside the expected range.`}
    </p>
  );
}

/** The tests to carry out, each with the app's prediction and room for what was measured. Kept on this device. */
export function RealTests() {
  const [rec, setRec] = useState<Records>(load);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify(rec)); } catch { /* not remembered */ } }, [rec]);
  const set = (id: FieldTest['id'], k: number, v: string) => setRec((r) => { const a = [...(r[id] ?? [])]; a[k] = v; return { ...r, [id]: Array.from({ length: Math.max(a.length, k + 1) }, (_, i) => a[i] ?? '') }; });
  return (
    <div data-testid="help-tests">
      <h2 id={sectionAnchor('tests')}>Real-world tests</h2>
      <p>Seven tests that compare WayFarer with real people in real rooms. Write each result in its box; the app works out the difference. Empty boxes have not been measured yet.</p>
      <p>Get permission from the school, and have a teacher present. Everyone walks. Never use real fire or smoke, and stop if a crowd starts to push.</p>
      <ol className="rt-list">
        {FIELD_TESTS.map((t) => (
          <li key={t.id}>
            <h3>{t.title}</h3>
            <p><strong>You need:</strong> {t.need}</p>
            <ol>{t.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            <p className="rt-expect">{expectation(t)}</p>
            <fieldset>
              <legend>{t.record} ({t.unit})</legend>
              {Array.from({ length: t.repeats }, (_, k) => (
                <input key={k} inputMode="text" aria-label={`${t.title}, result ${k + 1}`} placeholder={String(k + 1)} value={rec[t.id]?.[k] ?? ''} onChange={(e) => set(t.id, k, e.target.value)} data-testid={`real-${t.id}-${k}`} />
              ))}
            </fieldset>
            <Outcome t={t} values={(rec[t.id] ?? []).map(num).filter((v): v is number => v !== null)} />
          </li>
        ))}
      </ol>
      <p className="small">How to read a miss: one result outside the range is expected about once in ten. If most results fall on the same side, the app's setting for that quantity is wrong for your building.</p>
    </div>
  );
}
