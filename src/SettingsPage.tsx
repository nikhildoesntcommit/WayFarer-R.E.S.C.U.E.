import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { TEXT_SCALES, useSettings, type Settings } from './settings';
import { topicOf } from './help/topics';

/** DOC-02: every setting's title and explanation come from the help registry (shown here in full, so no "?"), and the Help page lists the same */
const about = (k: keyof Settings) => topicOf(`setting.${k}`);

function Toggle({ id, k, checked, onChange }: { id: string; k: keyof Settings; checked: boolean; onChange: (v: boolean) => void }) {
  const { title, what: text } = about(k);
  return (
    <div className="setting">
      <h3 id={`${id}-t`}>{title}</h3>
      <div className="ctl">
        <span className="switch-state" aria-hidden="true">{checked ? 'On' : 'Off'}</span>
        <input className="switch" type="checkbox" role="switch" id={id} data-testid={id} aria-labelledby={`${id}-t`} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      </div>
      <p>{text}</p>
    </div>
  );
}

export function SettingsPage({ extra }: { extra?: ReactNode }) {
  const { settings, set, reset } = useSettings();
  const s: Settings = settings;
  return (
    <div className="screen">
      <header className="topbar">
        <Link to="/" className="btn small hide-wide" data-testid="settings-back">← Home</Link>
        <h2>Settings</h2>
        <button className="btn small" onClick={reset} data-testid="settings-reset">Reset all</button>
      </header>
      <main className="page" aria-label="Settings">
        <p className="muted">Accessibility options apply everywhere in the app, are kept on this device only, and take effect immediately. Storage and the example plan are further down.</p>

        <div className="setting">
          <h3 id="ts-t">{about('textScale').title}</h3>
          <div className="ctl">
            <div className="seg" role="group" aria-labelledby="ts-t">
              {TEXT_SCALES.map((t) => (
                <button key={t.value} className={`btn small ${s.textScale === t.value ? 'active' : ''}`} aria-pressed={s.textScale === t.value} data-testid={`text-${t.value}`} onClick={() => set({ textScale: t.value })}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <p>{about('textScale').what}</p>
        </div>

        <Toggle id="set-contrast" k="highContrast" checked={s.highContrast} onChange={(v) => set({ highContrast: v })} />
        <Toggle id="set-cb" k="colourBlind" checked={s.colourBlind} onChange={(v) => set({ colourBlind: v })} />
        <Toggle id="set-motion" k="reducedMotion" checked={s.reducedMotion} onChange={(v) => set({ reducedMotion: v })} />
        <Toggle id="set-touch" k="largeTargets" checked={s.largeTargets} onChange={(v) => set({ largeTargets: v })} />

        <div className="sample" aria-label="Preview of the colours in use">
          <span className="label">Preview</span>
          <div className="swatches">
            <span style={{ background: 'var(--olive)' }}>Exit / safe</span>
            <span style={{ background: 'var(--brass)' }}>Caution</span>
            <span style={{ background: 'var(--vermillion)' }}>Danger / fire</span>
          </div>
        </div>
        {extra}
      </main>
    </div>
  );
}
