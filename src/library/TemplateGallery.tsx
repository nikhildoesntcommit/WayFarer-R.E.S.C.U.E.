import { useMemo, useState } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { savePlanWithMeta } from '../persistence/library';
import { useApp } from '../store';
import { TEMPLATES } from '../templates/catalogue';
import { PlanThumb } from './PlanThumb';

/** A template becomes a new project of its own, saved on this device, and opens on the marking screen. */
export async function openTemplate(id: string, nav: NavigateFunction): Promise<void> {
  const t = TEMPLATES.find((x) => x.id === id)!;
  const plan = t.build();
  await savePlanWithMeta(plan, { id: plan.id, projectId: plan.id, scenarioName: 'Base' }).catch(() => {});
  useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
  nav('/mark');
}

/** MODEL-10: start from a curated building with a worked scenario. */
export function TemplateGallery() {
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const previews = useMemo(() => (open ? TEMPLATES.map((t) => ({ t, plan: t.build() })) : []), [open]);
  const use = (id: string) => openTemplate(id, nav);
  return (
    <section className="templates" aria-label="Start from an example building">
      <button className="btn small" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="show-templates">
        {open ? 'Hide example buildings' : `Start from an example building (${TEMPLATES.length})`}
      </button>
      {open ? (
        <ul className="template-grid" data-testid="templates">
          {previews.map(({ t, plan }) => (
            <li key={t.id} className="template">
              <PlanThumb plan={plan} size={72} />
              <div>
                <h3>{t.name}</h3>
                <p className="small">{t.description}</p>
                <p className="small muted">{t.scenario}</p>
                <button className="btn small primary" onClick={() => use(t.id)} data-testid={`use-${t.id}`}>Use this</button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
