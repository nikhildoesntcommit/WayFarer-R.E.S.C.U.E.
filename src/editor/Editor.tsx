/**
 * EDIT-01. The plan editor's shell: canvas, selection, history, snapping and the docked inspector. Everything a tool does
 * is in its own file under `tools/`; this file only routes pointer events to the active tool and draws what it asks.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DockedForms } from '../components/Modal';
import { BAR_PAD, PlanCanvas, type Gfx, type PlanCanvasHandle } from '../components/PlanCanvas';
import { PlanView } from '../view3d/View3D';
import { snapPoint, type SnapResult } from '../draw/model';
import { ALL_SNAPS_OFF, type SnapToggle } from '../draw/snap';
import { pictureLines } from './pictureSnap';
import { COLOURS, label as drawLabel, onUnderlayLoaded, renderPlan, scaleBar } from '../draw/render';
import { roomInfoAt, suggestedPeople } from '../draw/rooms';
import { isRoomId, roomPoint } from './rooms';
import { rebuildPlan } from '../draw/tools';
import { checkNewArea } from '../marking/areas';
import { exportPlanJSON, importPlanJSON } from '../persistence/db';
import { useApp } from '../store';
import type { Plan, WorldPoint, WorldPolygon } from '../types';
import { downloadText } from '../utils/download';
import { polygonArea, polygonCentroid } from '../utils/geo';
import { SelectionBar, ValidationBar } from './Bars';
import { useChecks } from './checks';
import { applyIssueFix } from '../draw/liveChecks';
import { fileToUnderlay } from './files';
import { objectName, withoutObject } from './hit';
import { useHistory } from './history';
import { useFreshPlan } from './useFreshPlan';
import { InspectorContent } from './Inspector';
import { IssuesList } from './IssuesList';
import { ContextMenu, formFor, menuAt, stepTurner, type MenuState } from './ContextMenu';
import { Announcer, cycleFrom, Outline } from './Outline';
import { drawCached, invalidateLayer } from './layer';
import { crosshair, dashed, snapIndicator } from './paint';
import { hasClipboard, SelectionActions, selectionCommands, type SelectionApi } from './SelectionActions';
import { boxOf, idsInBox, removeSelection, rotate, translate } from '../draw/selection';
import { KeysSheet } from './KeysSheet';
import { makeTools } from './registry';
import { MoreBar, ToolStrip, TopBar } from './TopBar';
import type { AreaShape, Dlg, EditorCtx, EditorMode, EditorTool, ToolId } from './types';
import { Info } from '../help/Info';
import { FlowNext, FlowTop } from '../scan/Flow';

const GRID_STEPS = [0.25, 0.05, 0] as const;
const SNAP_KEY = 'wayfarer.editor.snapOff';

export function Editor({ mode, guided = false }: { mode: EditorMode; guided?: boolean }) {
  const nav = useNavigate();
  const plan = useApp((s) => s.plan);
  const hydrated = useApp((s) => s.hydrated);
  const setPlanStore = useApp((s) => s.setPlan);
  const patchPlan = useApp((s) => s.patchPlan);
  const { validation, last: lastValidation, quick, rooms: namedRoomList, issues } = useChecks(plan);

  const tools = useMemo(() => makeTools(mode, guided), [mode, guided]);
  const [toolId, setToolId] = useState<ToolId>(guided ? 'select' : mode === 'draw' ? 'wall' : 'exit');
  const tool: EditorTool = tools.find((t) => t.id === toolId) ?? tools[0]!;
  const [areaShape, setAreaShape] = useState<AreaShape>('rect');
  const [poly, setPolyState] = useState<WorldPolygon>([]);
  const [dlg, setDlgState] = useState<Dlg>(null);
  // a new key for every object opened, so the inspector's form starts from that object's values
  const dlgKey = useRef(0);
  const setDlg = useCallback((d: Dlg) => { dlgKey.current++; setDlgState(d); }, []);
  const [toast, setToast] = useState('');
  const [selection, setSelectionState] = useState<string[]>([]);
  const selectedId = selection.length === 1 ? selection[0]! : null;
  const [gridStep, setGridStep] = useState<number>(GRID_STEPS[0]);
  const [angleSnap, setAngleSnap] = useState(true);
  const [dims, setDims] = useState(mode === 'draw');
  const [more, setMore] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const [outline, setOutline] = useState(false);
  // EDIT-13: snap kinds switched off (remembered on this device), and Alt held to suspend snapping altogether
  const [snapOff, setSnapOff] = useState<Partial<Record<SnapToggle, boolean>>>(() => { try { return JSON.parse(localStorage.getItem(SNAP_KEY) ?? '{}'); } catch { return {}; } });
  const altDown = useRef(false);
  const flash = useRef<WorldPoint | null>(null);
  // EDIT-19: the long-press menu, and the two-finger turn
  const [menu, setMenu] = useState<MenuState | null>(null);
  const twist = useMemo(() => stepTurner(15), []);
  const [, setTick] = useState(0);
  // EDIT-02: the layer changed (the same editor, other tools): start the layer's first tool, keep everything else
  const shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    setToolId(mode === 'draw' ? 'wall' : 'exit');
    setSelectionState([]);
    setDlg(null);
  }, [mode, setDlg]);

  const canvas = useRef<PlanCanvasHandle>(null);
  const planRef = useRef<Plan | null>(plan);
  planRef.current = plan;
  // the latest values, for tools that read them between renders
  const live = useRef({ selection, areaShape, poly, gridStep, angleSnap, lastValidation, snapOff });
  live.current = { selection, areaShape, poly, gridStep, angleSnap, lastValidation, snapOff };
  const scaleRef = useRef(30);
  const hover = useRef<WorldPoint | null>(null);
  const start = useRef<WorldPoint | null>(null);
  const snapRef = useRef<SnapResult | null>(null);

  const current = useCallback(() => planRef.current, []);
  const setPlan = useCallback((p: Plan) => setPlanStore({ ...p, updatedAt: Date.now() }), [setPlanStore]);
  const history = useHistory(current, setPlan);
  const redraw = useCallback(() => canvas.current?.redraw(), []);
  const say = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((cur) => (cur === m ? '' : cur)), 4000);
  }, []);
  const edit = useCallback((fn: (p: Plan) => Plan, label: string, key?: string) => {
    const cur = planRef.current;
    if (!cur) return;
    history.push(cur, label, key);
    patchPlan(fn);
  }, [history, patchPlan]);
  const setPoly = useCallback((fn: (p: WorldPolygon) => WorldPolygon) => { live.current.poly = fn(live.current.poly); setPolyState(live.current.poly); }, []);

  const cancelDraft = useCallback(() => {
    for (const t of tools) t.reset?.();
    start.current = null;
    setPolyState([]);
    live.current.poly = [];
    redraw();
  }, [tools, redraw]);

  const fitPlan = useCallback(() => {
    const p = planRef.current;
    const pts: WorldPoint[] = p ? [...p.buildingPerimeterWorld, ...(p.wallSegments ?? []).flatMap((s) => [s.a, s.b])] : [];
    if (p?.underlay && pts.length === 0) pts.push({ x: p.underlay.x, y: p.underlay.y }, { x: p.underlay.x + p.underlay.widthM, y: p.underlay.y + p.underlay.heightM });
    canvas.current?.fit(pts);
  }, []);

  const ctx: EditorCtx = {
    mode, plan: current, scale: () => scaleRef.current, edit, setPlan, patchPlan, pushUndo: history.push, popUndo: history.pop, say,
    open: setDlg, redraw, refresh: () => setTick((t) => t + 1),
    wallSnap: (p, from, ignorePoint, ignore) => {
      const off = altDown.current ? ALL_SNAPS_OFF : live.current.snapOff;
      const r = snapPoint(planRef.current, p, { scale: scaleRef.current, from, grid: live.current.gridStep, angle: live.current.angleSnap, ignorePoint, ignore, off, pictureLines: off.picture ? undefined : pictureLines(planRef.current) });
      snapRef.current = r;
      return r.p;
    },
    gridSnap: (p) => {
      snapRef.current = null;
      if (altDown.current || live.current.snapOff.grid) return { ...p };
      const g = live.current.gridStep > 0 ? live.current.gridStep : 0.01;
      return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
    },
    gridStep: () => live.current.gridStep,
    setSnap: (r) => { snapRef.current = r; },
    snapResult: () => snapRef.current,
    selectedId: () => (live.current.selection.length === 1 ? live.current.selection[0]! : null),
    select: (id) => { live.current.selection = id ? [id] : []; setSelectionState(live.current.selection); },
    selectedIds: () => live.current.selection,
    setSelection: (ids) => { live.current.selection = ids; setSelectionState(ids); redraw(); },
    setLength: () => undefined,
    areaShape: () => live.current.areaShape,
    setAreaShape: (s) => { live.current.areaShape = s; setAreaShape(s); },
    preview: (p) => useApp.setState({ plan: { ...p, updatedAt: Date.now() }, result: null, findings: [] }),
    poly: () => live.current.poly,
    setPoly,
    submitArea: (pts, areaM2, at) => {
      const cur = planRef.current;
      if (!cur) return;
      const verdict = checkNewArea(cur, pts);
      if (!verdict.ok) { say(verdict.reason); setPoly(() => []); redraw(); return; }
      const area = areaM2 ?? polygonArea(pts);
      // EDIT-15: a whole named room is filled under its name, with the head count its use suggests
      const room = at ? roomInfoAt(cur, at)?.info : null;
      setDlg({ k: 'areaNew', poly: pts, areaM2: area, label: room?.label, people: room ? suggestedPeople(room.use, area) ?? undefined : undefined });
    },
    lastValidation: () => live.current.lastValidation,
    removeById: (id) => edit((p) => withoutObject(p, id), `Delete ${objectName(planRef.current, id)}`),
  };
  const selApi: SelectionApi = { plan: current, ids: () => live.current.selection, edit, setSelection: ctx.setSelection, say };
  const selCommands = selectionCommands(selApi);
  const snapOf = (t: EditorTool, w: WorldPoint, from: WorldPoint | null): WorldPoint =>
    t.snapAt ? t.snapAt(ctx, w, from) : t.snap === 'wall' ? ctx.wallSnap(w, null) : t.snap === 'grid' ? ctx.gridSnap(w) : w;
  const tol = () => Math.max(0.3, 14 / scaleRef.current);

  const { asksNew, opens3d } = useFreshPlan(mode, hydrated);
  useEffect(() => { onUnderlayLoaded(() => { invalidateLayer(); redraw(); }); return () => onUnderlayLoaded(undefined); }, [redraw]);

  const undo = useCallback(() => { history.back(); cancelDraft(); }, [history, cancelDraft]);
  const redo = useCallback(() => { history.forward(); redraw(); }, [history, redraw]);
  const deleteSelected = useCallback(() => {
    const ids = live.current.selection;
    if (!ids.length || !planRef.current) return;
    const label = ids.length === 1 ? `Delete ${objectName(planRef.current, ids[0]!)}` : `Delete ${ids.length} items`;
    live.current.selection = [];
    setSelectionState([]);
    edit((p) => (ids.length === 1 ? withoutObject(p, ids[0]!) : rebuildPlan(removeSelection(p, ids))), label);
  }, [edit]);

  const openForm = (id: string) => { changeTool('select'); ctx.select(id); const f = planRef.current && formFor(planRef.current, id); if (f) setDlg(f); };
  const removeObj = (id: string) => edit((p) => withoutObject(p, id), `Delete ${objectName(planRef.current, id)}`);
  const changeTool = (t: ToolId) => { cancelDraft(); ctx.select(null); setToolId(t); };
  useEffect(() => {
    const alt = (e: KeyboardEvent) => { altDown.current = e.altKey; };
    window.addEventListener('keydown', alt);
    window.addEventListener('keyup', alt);
    return () => { window.removeEventListener('keydown', alt); window.removeEventListener('keyup', alt); };
  }, []);
  const setSnapKind = (k: SnapToggle, isOn: boolean) => {
    const next = { ...snapOff, [k]: !isOn };
    setSnapOff(next);
    try { localStorage.setItem(SNAP_KEY, JSON.stringify(next)); } catch { /* not stored: this session only */ }
  };

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable]');
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelDraft();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (e.key === 'Enter' && !typing(e.target) && !dlg && live.current.selection.length === 1 && e.target === document.body) { e.preventDefault(); openForm(live.current.selection[0]!); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing(e.target) && selection.length > 0 && !dlg) { e.preventDefault(); deleteSelected(); }
      else if (!mod && !e.altKey && !typing(e.target) && !dlg && e.key === '?') { e.preventDefault(); setKeysOpen(true); }
      else if (!mod && !e.altKey && !typing(e.target) && !dlg && e.key.startsWith('Arrow') && live.current.selection.length > 0) {
        // EDIT-20: nudge the selection by a grid step (ten with Shift); held-down repeats are one command
        e.preventDefault();
        const step = (live.current.gridStep > 0 ? live.current.gridStep : 0.05) * (e.shiftKey ? 10 : 1);
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowDown' ? -step : e.key === 'ArrowUp' ? step : 0;
        const ids = live.current.selection;
        edit((p) => rebuildPlan(translate(p, ids, dx, dy)), 'Nudge', `nudge:${ids.join(',')}`);
      }
      else if (!mod && !e.altKey && !typing(e.target) && !dlg && e.key.length === 1) {
        const t = tools.find((x) => x.key === e.key.toLowerCase());
        if (t) { e.preventDefault(); changeTool(t.id); }
        // EDIT-21: O the outline; ] and [ walk the objects of this layer (spoken by the announcer)
        else if (e.key === 'o' || e.key === 'O') { e.preventDefault(); setOutline((o) => !o); }
        else if ((e.key === ']' || e.key === '[') && planRef.current) { e.preventDefault(); const id = cycleFrom(planRef.current, mode, live.current.selection[0] ?? null, e.key === ']' ? 1 : -1); if (id) { changeTool('select'); ctx.setSelection([id]); } }
      }
      else if (mod && !typing(e.target) && !dlg && ['c', 'v', 'd', 'a'].includes(e.key.toLowerCase())) {
        // EDIT-10: copy, paste, duplicate, select all of this layer
        e.preventDefault();
        const k = e.key.toLowerCase();
        if (k === 'c') selCommands.copy(); else if (k === 'v') selCommands.paste(); else if (k === 'd') selCommands.duplicate();
        else if (planRef.current) ctx.setSelection(idsInBox(planRef.current, { x: -1e6, y: -1e6 }, { x: 1e6, y: 1e6 }, mode));
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // when the plan first appears with walls (resume, a scan handed over), frame it; the view never jumps while drawing
  const framed = useRef(false);
  useEffect(() => {
    if (plan && !framed.current) { framed.current = true; if ((plan.wallSegments?.length ?? 0) > 0) fitPlan(); }
  }, [plan, fitPlan]);

  const handlers = {
    onDown: (w: WorldPoint, e?: PointerEvent) => {
      start.current = snapOf(tool, w, null);
      hover.current = start.current;
      tool.down?.(ctx, { w, start: start.current, tol: tol(), shift: !!e?.shiftKey });
    },
    onMove: (w: WorldPoint) => {
      if (tool.move?.(ctx, { w, start: start.current, tol: tol() })) { hover.current = w; return; }
      hover.current = snapOf(tool, w, start.current);
      redraw();
    },
    onUp: (w: WorldPoint, e?: PointerEvent) => {
      const s = start.current;
      start.current = null;
      tool.up?.(ctx, { w, start: s, tol: tol(), shift: !!e?.shiftKey });
    },
    onCancel: () => { tool.cancel?.(ctx); start.current = null; },
    onLongPress: (w: WorldPoint, screen: { x: number; y: number }) => setMenu({ at: w, screen }),
    // two fingers turning a selection turn it in steps of 15 degrees
    onTwist: (deg: number) => twist(deg, live.current.selection.filter((id) => !isRoomId(id)), (ids, step) => edit((p) => rebuildPlan(rotate(p, ids, step)), 'Turn selection', `twist:${ids.join(',')}`)),
  };

  const selectedRoom = useMemo(() => (plan && isRoomId(selectedId) ? roomInfoAt(plan, roomPoint(selectedId)) : null), [plan, selectedId]);
  const paint = (g: Gfx) => {
    scaleRef.current = g.scale;
    // EDIT-04: the static drawing comes from a cached layer; names and lengths are left out when they would be unreadable
    const cur = planRef.current;
    drawCached(g, [cur, selectedId, dims], (lg) => renderPlan(lg, cur, { selectedId, dimensions: dims && g.scale >= 8, labels: g.scale >= 4 }));
    if (selection.length > 1 && cur) for (const id of selection) { const b = boxOf(cur, [id]); if (b) dashed(g, [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.minY }, { x: b.maxX, y: b.maxY }, { x: b.minX, y: b.maxY }], true); }
    // EDIT-15: room names, and the outline of a selected room
    for (const r of namedRoomList) {
      const c = polygonCentroid(r.polygon);
      drawLabel(g, `${r.info.label}, ${r.areaM2.toFixed(0)} m²`, c, { colour: COLOURS.inkSoft, size: 11 });
    }
    if (selectedRoom) dashed(g, selectedRoom.polygon, true);
    // EDIT-22: a ring where each drawing check points (the building layer only)
    if (mode === 'draw') for (const i of issues) {
      const s = g.w2s(i.at);
      g.ctx.strokeStyle = COLOURS.vermillion;
      g.ctx.lineWidth = i.at === flash.current ? 3 : 1.5;
      g.ctx.beginPath(); g.ctx.arc(s.x, s.y, i.at === flash.current ? 14 : 9, 0, Math.PI * 2); g.ctx.stroke();
    }
    tool.paint?.(ctx, g, hover.current, start.current);
    if (snapRef.current && tool.showsSnap?.(ctx)) snapIndicator(g, snapRef.current);
    if (hover.current && tool.id !== 'pan' && tool.id !== 'select') crosshair(g, hover.current);
    scaleBar(g);
  };

  if (!plan || asksNew) {
    if (asksNew || !hydrated) return <div className="screen"><div className="page"><p className="muted">Loading…</p></div></div>;
    return (
      <div className="screen"><div className="page"><p>No plan is open.</p><button className="btn" onClick={() => nav('/')}>Back to start</button></div></div>
    );
  }

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { dataUrl, aspect } = await fileToUnderlay(file);
      edit((p) => ({ ...p, underlay: { dataUrl, x: 0, y: 0, widthM: 20, heightM: 20 * aspect, opacity: 0.55 } }), 'Add picture');
      say('Picture added. Use Calibrate on two points of the picture whose real distance you know, then trace the walls over it.');
      changeTool('calibrate');
      window.setTimeout(fitPlan, 50);
    } catch (e) { say((e as Error).message); }
  };
  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const p = importPlanJSON(await file.text());
      history.push(plan, 'Open file');
      setPlan(p);
      window.setTimeout(fitPlan, 50);
    } catch (e) {
      const problems = (e as { problems?: string[] }).problems ?? [];
      say(`${(e as Error).message || 'That file could not be opened.'}${problems.length ? ` First problem: ${problems[0]}` : ''}`);
    }
  };

  const nextOk = mode === 'draw' ? !!validation?.canMark : !!validation?.canSimulate;
  const shown = validation ?? lastValidation;
  const vertical = mode === 'mark';
  const toolbar = <ToolStrip tools={tools} active={toolId} vertical={vertical} pick={changeTool} />;

  return (
    <div className={`screen${guided ? ' flow' : ''}`}>
      {guided ? <FlowTop step={1} back={() => nav('/scan/furnish')}><button className="btn small" onClick={undo} disabled={!history.canUndo} data-testid="undo">Undo</button></FlowTop> : <TopBar
        mode={mode} plan={plan} rename={(name) => patchPlan((p) => ({ ...p, name }))} canUndo={history.canUndo} canRedo={history.canRedo}
        undoLabel={history.undoLabel} redoLabel={history.redoLabel} undoList={history.undoList} undoSteps={(n) => { history.back(n); cancelDraft(); }}
        undo={undo} redo={redo} fit={fitPlan} more={more} toggleMore={() => setMore((m) => !m)} nextOk={nextOk}
        next={() => nav(mode === 'draw' ? '/mark' : '/simulate')} back={() => nav('/plans')}
        layer={(m) => { if (m !== mode) { cancelDraft(); nav(m === 'draw' ? '/draw' : '/mark'); } }}
        peopleBlocked={validation?.canMark ? null : 'Close the outer wall first: people and exits are placed inside a closed building.'}
        outline={outline} toggleOutline={() => setOutline((o) => !o)}
      />}
      <Announcer plan={plan} undoCount={history.undoList.length} undoLabel={history.undoLabel} selection={selection} />
      {more ? (
        <MoreBar
          mode={mode} plan={plan} gridStep={gridStep} cycleGrid={() => setGridStep(GRID_STEPS[(GRID_STEPS.indexOf(gridStep as 0.25) + 1) % GRID_STEPS.length]!)}
          angleSnap={angleSnap} toggleAngle={() => setAngleSnap((v) => !v)} dims={dims} toggleDims={() => setDims((v) => !v)}
          setOpacity={(v) => patchPlan((p) => (p.underlay ? { ...p, underlay: { ...p.underlay, opacity: v } } : p))}
          removePicture={() => edit((p) => ({ ...p, underlay: undefined }), 'Remove picture')}
          pickImage={(f) => void pickImage(f)} openFile={(f) => void openFile(f)} edit={edit}
          saveFile={() => downloadText(`${plan.name.replace(/[^\w-]+/g, '_') || 'plan'}.wayfarer.json`, exportPlanJSON(plan))}
          openScenario={() => setDlg({ k: 'scenario' })} snapOff={snapOff} setSnapKind={setSnapKind}
        />
      ) : null}
      <div className="editor">
        {vertical ? toolbar : null}
        <div className="editor-col">
          <div className="canvas-area" onContextMenu={(e) => setMenu(menuAt(e))}>
            <PlanView plan={plan} label="The plan in 3-D" testId="editor-view" floating only2d={guided} first={opens3d ? '3d' : undefined} onEdit={edit}><PlanCanvas ref={canvas} paint={paint} handlers={handlers} panMode={tool.id === 'pan'} initialFit={plan.buildingPerimeterWorld} fitPad={guided ? BAR_PAD : undefined} cursor={tool.cursor ?? 'crosshair'} ariaLabel="Floor plan editor" /></PlanView>
            {/* EDIT-10: the controls for what is selected float over the canvas, so the plan never moves when they appear */}
            {outline ? <Outline ctx={ctx} plan={plan} mode={mode} selection={selection} openForm={openForm} remove={removeObj} close={() => setOutline(false)} /> : null}
            {mode === 'draw' && !outline ? <IssuesList issues={issues} show={(at) => { flash.current = at; canvas.current?.centre(at); }} fix={(id, label) => edit((p) => applyIssueFix(p, id), label)} /> : null}
            <div className="floating-actions">
              <SelectionBar plan={plan} selectedId={selectedId} mode={mode} edit={edit} remove={deleteSelected} />
              {tool.id === 'select' ? <SelectionActions api={selApi} /> : null}
              {tool.bar ? <span className="seg tool-bar">{tool.bar(ctx)}</span> : null}
            </div>
          </div>
          {toast ? <div className="toast" role="status">{toast}</div> : null}
          {/* a fixed height (two lines), so changing tool never resizes the canvas under the pointer */}
          <div className="subbar hintbar"><span className="muted" title={tool.hint(ctx)}>{tool.hint(ctx)}</span> <Info topic={`tool.${tool.id}`} />
            {/* EDIT-19: on a phone the primary action sits within reach of the thumb, beside the hint and never over the plan */}
            {guided ? null : <button className="btn primary fab-next" disabled={!nextOk} onClick={() => nav(mode === 'draw' ? '/mark' : '/simulate')} data-testid="next-fab">{mode === 'draw' ? 'Next: people' : 'Run simulation'}</button>}
          </div>
          {!vertical ? toolbar : null}
          {shown && !guided ? <ValidationBar shown={shown} nextOk={nextOk} quick={quick} mode={mode} /> : null}
        </div>
        {menu && plan ? (
        <ContextMenu menu={menu} plan={plan} mode={mode} tol={tol()} close={() => setMenu(null)}
          select={(id) => ctx.select(id)} edit={openForm} remove={removeObj}
          duplicate={(id) => { ctx.setSelection([id]); selCommands.duplicate(); }} paste={() => selCommands.paste()} canPaste={hasClipboard()} fit={fitPlan} />
      ) : null}
      {keysOpen ? <KeysSheet tools={tools} onClose={() => setKeysOpen(false)} /> : null}
      {dlg ? (
          <DockedForms.Provider value>
            <InspectorContent key={dlgKey.current} dlg={dlg} plan={plan} edit={edit} say={say} fitPlan={fitPlan}
              close={() => setDlg(null)} clearPoly={() => { setPoly(() => []); redraw(); }} />
          </DockedForms.Provider>
        ) : null}
      </div>
      {guided && !dlg ? <FlowNext label="Continue to final check" go={() => nav('/scan/check')} /> : null}
    </div>
  );
}
