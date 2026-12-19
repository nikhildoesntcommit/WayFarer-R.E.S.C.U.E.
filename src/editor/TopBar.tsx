/** The editor's top bar (name, undo, redo, fit, more, next) and the "More" bar (snapping, tracing a picture, files, scenario). */
import { useRef, useState } from 'react';
import { reprocessScan } from '../scan/planBuilder';
import { RESPONSE_PRESETS } from '../constants';
import type { Plan } from '../types';
import { SNAP_TOGGLES, type SnapToggle } from '../draw/snap';
import type { EditorMode, EditorTool, ToolId } from './types';

/** The tools of the layer, a row under the plan (a column beside it in the people layer). */
export function ToolStrip({ tools, active, vertical, pick }: { tools: EditorTool[]; active: ToolId; vertical: boolean; pick: (t: ToolId) => void }) {
  return (
    <div className={`toolbar${vertical ? ' vertical' : ''}`} role="toolbar" aria-label="Tools">
      {tools.map((t) => (
        <button key={t.id} className={`btn${active === t.id ? ' active' : ''}`} aria-pressed={active === t.id} data-testid={`tool-${t.id}`} onClick={() => pick(t.id)}
          aria-keyshortcuts={t.key?.toUpperCase()} title={t.key ? `${t.text} (${t.key.toUpperCase()})` : t.text}>{t.text}</button>
      ))}
    </div>
  );
}

export interface TopBarProps {
  mode: EditorMode;
  plan: Plan;
  rename: (name: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  /** EDIT-03: the names of the commands; undoing back to step n of the list */
  undoLabel: string | null;
  redoLabel: string | null;
  undoList: string[];
  undoSteps: (n: number) => void;
  fit: () => void;
  more: boolean;
  toggleMore: () => void;
  nextOk: boolean;
  next: () => void;
  back: () => void;
  /** EDIT-02: switch between the two layers of the same editor */
  layer: (m: EditorMode) => void;
  /** why the people layer cannot be opened yet, or null when it can */
  peopleBlocked: string | null;
  /** EDIT-21: the outline, the editor for keyboard and screen-reader users */
  outline: boolean;
  toggleOutline: () => void;
}

export function TopBar(p: TopBarProps) {
  return (
    <header className="topbar editor-topbar">
      <button className="btn small tb-back" onClick={p.back} aria-label="Back to your plans">← Plans</button>
      <input aria-label="Plan name" className="plan-name" value={p.plan.name} onChange={(e) => p.rename(e.target.value)} />
      <span className="seg layers tb-layers" role="group" aria-label="Layer">
        <button className={`btn small${p.mode === 'draw' ? ' active' : ''}`} aria-pressed={p.mode === 'draw'} onClick={() => p.layer('draw')} data-testid="layer-building">Building</button>
        <button className={`btn small${p.mode === 'mark' ? ' active' : ''}`} aria-pressed={p.mode === 'mark'} disabled={p.mode === 'draw' && !!p.peopleBlocked} title={p.peopleBlocked ?? undefined} onClick={() => p.layer('mark')} data-testid="layer-people">People<span className="long"> &amp; hazards</span></button>
      </span>
      <button className="btn small tb-undo" onClick={p.undo} disabled={!p.canUndo} data-testid="undo" title={p.undoLabel ? `Undo ${p.undoLabel}` : 'Nothing to undo'} aria-label={p.undoLabel ? `Undo ${p.undoLabel}` : 'Undo'}>Undo</button>
      <button className="btn small tb-redo" onClick={p.redo} disabled={!p.canRedo} data-testid="redo" title={p.redoLabel ? `Redo ${p.redoLabel}` : 'Nothing to redo'} aria-label={p.redoLabel ? `Redo ${p.redoLabel}` : 'Redo'}>Redo</button>
      {p.undoList.length > 0 ? (
        <details className="history-list tb-hist" data-testid="history">
          <summary className="btn small">History</summary>
          <ol aria-label="Undo back to">
            {p.undoList.map((label, i) => (
              <li key={i}><button className="btn small" onClick={(e) => { p.undoSteps(i + 1); (e.currentTarget.closest('details') as HTMLDetailsElement | null)?.removeAttribute('open'); }}>{label}</button></li>
            ))}
          </ol>
        </details>
      ) : null}
      <button className={`btn small tb-outline${p.outline ? ' active' : ''}`} onClick={p.toggleOutline} aria-pressed={p.outline} aria-keyshortcuts="O" title="The plan as lists, edited by keyboard (O)" data-testid="outline-toggle">Outline</button>
      <button className="btn small tb-fit" onClick={p.fit}>Fit</button>
      <button className={`btn small tb-more${p.more ? ' active' : ''}`} onClick={p.toggleMore} aria-expanded={p.more} data-testid="more">More</button>
      <button className="btn go tb-next" disabled={!p.nextOk} onClick={p.next} data-testid="next">{p.mode === 'draw' ? 'Continue to marking' : 'Run simulation'}</button>
    </header>
  );
}

export interface MoreBarProps {
  mode: EditorMode;
  plan: Plan;
  gridStep: number;
  cycleGrid: () => void;
  angleSnap: boolean;
  toggleAngle: () => void;
  dims: boolean;
  toggleDims: () => void;
  setOpacity: (v: number) => void;
  removePicture: () => void;
  pickImage: (f: File | undefined) => void;
  openFile: (f: File | undefined) => void;
  saveFile: () => void;
  openScenario: () => void;
  /** EDIT-13: which kinds of snapping are switched off */
  snapOff: Partial<Record<SnapToggle, boolean>>;
  setSnapKind: (k: SnapToggle, on: boolean) => void;
  /** a named, undoable change of the plan */
  edit: (f: (p: Plan) => Plan, label: string) => void;
}

export function MoreBar(p: MoreBarProps) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [scanMsg, setScanMsg] = useState('');
  // SCAN-02: a scanned room keeps its evidence, so its walls can be drawn again with the current reconstruction
  const redraw = () => {
    const r = reprocessScan(p.plan);
    if ('problem' in r) { setScanMsg(r.problem); return; }
    p.edit(() => r.plan, 'Redraw walls from scan');
    setScanMsg('Walls, doorways and furniture drawn again from the scan. Undo puts the previous ones back.');
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const response = RESPONSE_PRESETS[p.plan.response ?? 'typical'];
  return (
    <div className="subbar" data-testid="more-bar">
      {p.mode === 'draw' ? (
        <>
          <span className="seg" role="group" aria-label="Snapping">
            <button className="btn small" onClick={p.cycleGrid} data-testid="grid-step">Grid: {p.gridStep > 0 ? `${p.gridStep} m` : 'off'}</button>
            <button className={`btn small${p.angleSnap ? ' active' : ''}`} aria-pressed={p.angleSnap} onClick={p.toggleAngle}>Angles 15°</button>
            <button className={`btn small${p.dims ? ' active' : ''}`} aria-pressed={p.dims} onClick={p.toggleDims}>Lengths</button>
            <details className="history-list" data-testid="snap-menu">
              <summary className="btn small">Snap to…</summary>
              <ol aria-label="What the pointer snaps to (hold Alt to snap to nothing)">
                {SNAP_TOGGLES.map((t) => (
                  <li key={t.id}><label className="inline"><input type="checkbox" checked={!p.snapOff[t.id]} onChange={(e) => p.setSnapKind(t.id, e.target.checked)} data-testid={`snap-${t.id}`} /> {t.label}</label></li>
                ))}
                <li className="muted small">Hold Alt to snap to nothing.</li>
              </ol>
            </details>
          </span>
          <span className="seg">
            <button className="btn small" onClick={() => imageInput.current?.click()} data-testid="trace-image">Trace a picture…</button>
            {p.plan.underlay ? (
              <>
                <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Picture
                  <input type="range" min={0.1} max={1} step={0.05} value={p.plan.underlay.opacity} aria-label="Picture opacity" onChange={(e) => p.setOpacity(Number(e.target.value))} />
                </label>
                <button className="btn small" onClick={p.removePicture}>Remove picture</button>
              </>
            ) : null}
          </span>
          {p.plan.scanEvidence ? (
            <span className="seg">
              <button className="btn small" onClick={redraw} data-testid="redraw-scan" title="Draw the walls again from what the scan measured, with the current reconstruction">Redraw walls from scan</button>
              {scanMsg ? <span className="muted small" role="status" data-testid="redraw-scan-msg">{scanMsg}</span> : null}
            </span>
          ) : null}
        </>
      ) : (
        <button className="btn small" onClick={p.openScenario} data-testid="scenario">
          Alarm at {p.plan.alarmTimeSeconds} s · response: {response.label.split(' (')[0]}
        </button>
      )}
      <span className="seg">
        <button className="btn small" onClick={() => fileInput.current?.click()} data-testid="open-file">Open file…</button>
        <button className="btn small" onClick={p.saveFile} data-testid="save-file">Save file</button>
      </span>
      <input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => { p.pickImage(e.target.files?.[0]); e.target.value = ''; }} />
      <input ref={fileInput} type="file" accept=".json,application/json" hidden data-testid="open-file-input" onChange={(e) => { p.openFile(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}
