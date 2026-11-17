import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { loadPlan } from '../model/load';
import { listLibrary, savePlanWithMeta } from '../persistence/library';
import { verifyReport, type Verdict } from '../report/integrity';
import { useApp } from '../store';
import { uid } from '../draw/tools';

/** REP-04: read a report's JSON file back, check it, and open the exact plan it describes. */
export function VerifyReport() {
  const file = useRef<HTMLInputElement>(null);
  const [v, setV] = useState<Verdict | null>(null);
  const nav = useNavigate();
  const check = async (f: File) => {
    const plans = (await listLibrary()).flatMap((p) => p.scenarios.map((s) => s.plan));
    setV(verifyReport(await f.text(), (id) => plans.find((p) => p.id === id)));
  };
  const openExact = async () => {
    if (!v || !v.ok) return;
    const copy = { ...loadPlan(v.plan).plan, id: uid('plan'), name: `${v.name} (as in the report)`, createdAt: Date.now(), updatedAt: Date.now() };
    await savePlanWithMeta(copy, { id: copy.id, projectId: copy.id, scenarioName: 'Base' });
    useApp.setState({ plan: copy, source: copy.source, result: null, findings: [], analysis: null, scenario: null });
    nav('/mark');
  };
  return (
    <div className="verify-report">
      <button className="btn small" onClick={() => file.current?.click()} data-testid="verify-report">Verify a report…</button>
      <input ref={file} type="file" accept="application/json,.json" hidden data-testid="verify-report-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) check(f); e.target.value = ''; }} />
      {v ? (
        <div className={`callout ${v.ok ? '' : 'danger'}`} role="status" data-testid="verify-result">
          {v.ok ? (
            <>
              <p><strong>The report is intact.</strong> Its plan and figures match their checksums.</p>
              <p>
                {v.library === 'unchanged' ? `“${v.name}” in your library is still exactly the plan the report describes.`
                  : v.library === 'changed' ? `“${v.name}” in your library has changed since the report was made: its figures no longer describe it.`
                    : 'The plan it describes is not in your library on this device.'}
              </p>
              <button className="btn small" onClick={openExact} data-testid="verify-open">Open the plan exactly as in the report</button>
            </>
          ) : <p><strong>Not verified.</strong> {v.reason}</p>}
        </div>
      ) : null}
    </div>
  );
}
