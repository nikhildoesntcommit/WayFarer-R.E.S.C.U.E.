import { useMemo, useState } from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { contentKey, listLibrary, savePlanWithMeta } from '../persistence/library';
import { useApp } from '../store';
import { startTour, TOUR_TEMPLATE } from '../tour/tour';
import { TEMPLATES } from '../templates/catalogue';
import { PlanThumb } from './PlanThumb';

/** Opens an example on the marking screen. The first time it is saved as a project; after that the saved one is opened, unless it has been changed. */
export async function openTemplate(id: string, nav: NavigateFunction): Promise<void> {
  const t = TEMPLATES.find((x) => x.id === id)!;
  const fresh = t.build();
  const key = contentKey(fresh);
  const saved = (await listLibrary().catch(() => [])).find((p) => !p.archived && contentKey(p.scenarios[0]!.plan) === key)?.scenarios[0]!.plan;
  const plan = saved ?? fresh;
  if (!saved) await savePlanWithMeta(plan, { id: plan.id, projectId: plan.id, scenarioName: 'Base' }).catch(() => {});
  useApp.setState({ plan, source: plan.source, result: null, findings: [], analysis: null, scenario: null });
  nav('/mark');
}

/** The one tour: starts it and opens its building. */
export function beginTour(nav: NavigateFunction): void {
  startTour();
  void openTemplate(TOUR_TEMPLATE, nav);
}

/** MODEL-10: start from a curated building with a worked scenario. */
export function TemplateGallery({ first = false }: { /** shown at once, for somebody with nothing saved */ first?: boolean }) {
  const nav = useNavigate();
  const [open, setOpen] = useState(first);
  const previews = useMemo(() => (open ? TEMPLATES.map((t) => ({ t, plan: t.build() })) : []), [open]);
  const use = (id: string) => openTemplate(id, nav);
  return (
    <section className="templates" aria-label="Start from an example building">
      <div className="library-head">
        <h2>Example buildings</h2>
        <button className="btn small" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="show-templates">{open ? 'Hide' : `Show all ${TEMPLATES.length}`}</button>
      </div>
      {open ? (
        <ul className="template-grid" data-testid="templates">
          {previews.map(({ t, plan }) => (
            <li key={t.id} className="template">
              <PlanThumb plan={plan} size={84} />
              <div>
                <h3>{t.name}</h3>
                <p className="small">{t.description}</p>
                <p className="small muted">{t.scenario}</p>
                <button className="btn small" onClick={() => use(t.id)} data-testid={`use-${t.id}`}>Use this</button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
