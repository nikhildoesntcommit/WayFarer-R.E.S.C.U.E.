import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AssemblyDialog, DEFAULT_MIX, DistanceDialog, DoorDialog, FurnitureDialog, PeopleDialog, ScenarioDialog, TimeDialog, ZoneDialog, ZoneHazardDialog } from './Dialogs';
import { PlanCanvas, type Gfx, type PlanCanvasHandle } from './PlanCanvas';
import { RESPONSE_PRESETS, SPEED_ZONES } from '../constants';
import { COLOURS, label as drawLabel, onUnderlayLoaded, polyPath, renderPlan, scaleBar } from '../draw/render';
import { emptyPlan, newCluster, newHotspot, nearestSegment, placeDoor, quickGeometry, rebuildPlan, scalePlan, uid } from '../draw/tools';
import {
  addObstacles, addWalls, deleteWall, furnitureGrid, movePoly, moveVertex, moveWall, rectangleWalls, rectPoly, removeObstacle, roomAt, setWallLength, slideDoor, snapPoint, splitWall,
  type SnapResult,
} from '../draw/model';
import { estimatePlan, type Estimate } from '../ai/surrogate';
import { checkNewArea } from '../marking/areas';
import { validatePlan, type Validation } from '../marking/validation';
import { exportPlanJSON, importPlanJSON } from '../persistence/db';
import { downloadText } from '../utils/download';
import { isFinalExitDoor } from '../utils/exits';
import { useApp } from '../store';
import type { Door, Hazard, Plan, WorldPoint, WorldPolygon } from '../types';
import { closestOnSegment, dist, pointInPolygon, polygonArea } from '../utils/geo';

export type EditorMode = 'draw' | 'mark';
type Tool = 'wall' | 'room' | 'door' | 'furniture' | 'stairs' | 'measure' | 'erase' | 'calibrate' | 'pan' | 'exit' | 'area' | 'hotspot' | 'fire' | 'block' | 'nogo' | 'assembly' | 'select';
type HazardKind = Hazard['kind'];
type AreaShape = 'rect' | 'poly' | 'room';

const MIN_WALL_M = 0.3;
const UNDO_DEPTH = 80;
const GRID_STEPS = [0.25, 0.05, 0] as const;

type Dlg =
  | { k: 'door'; segmentId: string; at: WorldPoint; exit: boolean }
  | { k: 'doorEdit'; id: string }
  | { k: 'areaNew'; poly: WorldPolygon; areaM2: number }
  | { k: 'areaEdit'; id: string }
  | { k: 'hotspotNew'; at: WorldPoint }
  | { k: 'hotspotEdit'; id: string }
  | { k: 'hazTime'; hk: HazardKind; poly?: WorldPolygon; doorId?: string; editId?: string }
  | { k: 'calibrate'; measured: number; factor: (real: number) => number }
  | { k: 'furniture'; poly: WorldPolygon }
  | { k: 'zoneNew'; poly: WorldPolygon }
  | { k: 'zoneEdit'; id: string }
  | { k: 'zoneHaz'; poly?: WorldPolygon; editId?: string }
  | { k: 'scenario' }
  | { k: 'assembly'; poly?: WorldPolygon; editId?: string }
  | null;

/** What is being dragged with the Select tool. Every move is computed from `origin`, the plan as it was when the drag began. */
type Drag =
  | { k: 'vertex'; from: WorldPoint }
  | { k: 'wall'; id: string }
  | { k: 'door'; id: string }
  | { k: 'obstacle'; index: number }
  | { k: 'zone'; id: string }
  | { k: 'area'; id: string }
  | { k: 'areaVertex'; id: string; index: number }
  | { k: 'hotspot'; id: string }
  | { k: 'fire'; id: string };

/** Rebuild wall polygons + perimeter after any change to the centre-lines. */
export const rebuild = rebuildPlan;

function dropDoorRefs(p: Plan, doorIds: string[]): Plan {
  const ids = new Set(doorIds);
  const assign = Object.fromEntries(Object.entries(p.clusterExitAssignment ?? {}).filter(([, e]) => !ids.has(e)));
  return {
    ...p,
    doors: p.doors.filter((d) => !ids.has(d.id)),
    hazards: p.hazards.filter((h) => !(h.doorId && ids.has(h.doorId))),
    clusterExitAssignment: assign,
  };
}

function distToDoor(d: Door, p: WorldPoint): number {
  return closestOnSegment(p, d.startWorld, d.endWorld).d;
}

type Hit = { type: 'door' | 'wall' | 'zone' | 'hazard' | 'hotspot' | 'obstacle' | 'slow'; id: string } | null;

function hitTest(plan: Plan, w: WorldPoint, tol: number, building: boolean, people = true): Hit {
  let best: { d: number; hit: Hit } = { d: Infinity, hit: null };
  const consider = (d: number, hit: Hit) => {
    if (d < best.d) best = { d, hit };
  };
  for (const d of plan.doors) {
    const dd = distToDoor(d, w);
    if (dd <= tol) consider(dd * 0.5, { type: 'door', id: d.id });
  }
  for (const h of plan.hazards) {
    if (h.kind === 'fire_origin' && h.polygonWorld?.[0]) {
      const dd = dist(h.polygonWorld[0], w);
      if (dd <= tol * 1.6) consider(dd * 0.5, { type: 'hazard', id: h.id });
    }
  }
  if (people) {
    for (const hs of plan.hotspots ?? []) {
      const dd = dist(hs.at, w);
      if (dd <= Math.max(tol * 1.6, hs.radiusM * 0.5)) consider(dd * 0.4, { type: 'hotspot', id: hs.id });
    }
  }
  if (building) {
    for (const s of plan.wallSegments ?? []) {
      const dd = closestOnSegment(w, s.a, s.b).d;
      if (dd <= tol) consider(dd, { type: 'wall', id: s.id });
    }
  }
  if (best.hit) return best.hit;
  if (building) {
    for (let k = plan.obstaclesWorld.length - 1; k >= 0; k--) if (pointInPolygon(w, plan.obstaclesWorld[k]!)) return { type: 'obstacle', id: `obstacle-${k}` };
    for (const z of plan.zones ?? []) if (pointInPolygon(w, z.polygonWorld)) return { type: 'slow', id: z.id };
  }
  for (const h of plan.hazards)
    if (h.kind === 'no_go_zone' && h.polygonWorld && pointInPolygon(w, h.polygonWorld)) return { type: 'hazard', id: h.id };
  if (people) for (const c of plan.clusters) if (pointInPolygon(w, c.polygonWorld)) return { type: 'zone', id: c.id };
  return null;
}

/** Shrink a picked image so the plan (which is stored on the device) stays small. */
async function fileToUnderlay(file: File): Promise<{ dataUrl: string; aspect: number }> {
  const raw = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('The picture could not be read.'));
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = () => rej(new Error('That file is not a picture this browser can show.'));
    i.src = raw;
  });
  const max = 1800;
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * k));
  c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return { dataUrl: c.toDataURL('image/jpeg', 0.82), aspect: c.height / c.width };
}

export function PlanEditor({ mode }: { mode: EditorMode }) {
  const nav = useNavigate();
  const plan = useApp((s) => s.plan);
  // instant estimate from the trained network, recomputed shortly after the plan stops changing
  const [quick, setQuick] = useState<Estimate | null>(null);
  // validation rasterises the plan, so it runs shortly after the plan stops changing, never on every pointer move
  const [checked, setChecked] = useState<{ plan: Plan; v: Validation } | null>(() => (plan ? { plan, v: validatePlan(plan) } : null));
  const everChecked = useRef(checked !== null);
  useEffect(() => {
    if (!plan) return;
    // the first check is immediate, so the validation bar is there from the start and the canvas never changes size under the pointer
    const idV = window.setTimeout(() => setChecked({ plan, v: validatePlan(plan) }), everChecked.current ? 120 : 0);
    everChecked.current = true;
    const idQ = window.setTimeout(() => {
      try { setQuick(estimatePlan(plan)); } catch { setQuick(null); }
    }, 600);
    return () => { window.clearTimeout(idV); window.clearTimeout(idQ); };
  }, [plan]);
  const hydrated = useApp((s) => s.hydrated);
  const setPlan = useApp((s) => s.setPlan);
  const setSource = useApp((s) => s.setSource);
  const patchPlan = useApp((s) => s.patchPlan);

  const [tool, setTool] = useState<Tool>(mode === 'draw' ? 'wall' : 'exit');
  const [areaShape, setAreaShape] = useState<AreaShape>('rect');
  const [poly, setPoly] = useState<WorldPolygon>([]);
  const [dlg, setDlg] = useState<Dlg>(null);
  const [toast, setToast] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [undoDepth, setUndoDepth] = useState(0);
  const [redoDepth, setRedoDepth] = useState(0);
  const [gridStep, setGridStep] = useState<number>(GRID_STEPS[0]);
  const [angleSnap, setAngleSnap] = useState(true);
  const [dims, setDims] = useState(mode === 'draw');
  const [more, setMore] = useState(false);
  const [lenStr, setLenStr] = useState('');

  const canvas = useRef<PlanCanvasHandle>(null);
  const planRef = useRef<Plan | null>(plan);
  const scaleRef = useRef(30);
  const hover = useRef<WorldPoint | null>(null);
  const snapRef = useRef<SnapResult | null>(null);
  const dragStart = useRef<WorldPoint | null>(null);
  const rawStart = useRef<WorldPoint | null>(null);
  const chainStart = useRef<WorldPoint | null>(null);
  const calPts = useRef<WorldPoint[]>([]);
  const measure = useRef<WorldPoint[]>([]);
  const undo = useRef<Plan[]>([]);
  const redo = useRef<Plan[]>([]);
  const drag = useRef<{ what: Drag; origin: Plan; moved: boolean } | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  planRef.current = plan;

  // A drawn plan is created on first entry (Home resets the store when a path is chosen).
  useEffect(() => {
    if (!hydrated) return;
    if (mode === 'draw' && !useApp.getState().plan) {
      setSource('draw');
      setPlan(emptyPlan('Untitled plan', 'draw'));
    }
  }, [hydrated, mode, setPlan, setSource]);

  useEffect(() => {
    onUnderlayLoaded(() => canvas.current?.redraw());
    return () => onUnderlayLoaded(undefined);
  }, []);

  const say = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((cur) => (cur === m ? '' : cur)), 4000);
  }, []);

  const pushUndo = useCallback((p: Plan) => {
    undo.current.push(p);
    if (undo.current.length > UNDO_DEPTH) undo.current.shift();
    redo.current = [];
    setUndoDepth(undo.current.length);
    setRedoDepth(0);
  }, []);

  /** Apply an edit with undo history. */
  const edit = useCallback(
    (fn: (p: Plan) => Plan) => {
      const cur = planRef.current;
      if (!cur) return;
      pushUndo(cur);
      patchPlan(fn);
    },
    [patchPlan, pushUndo],
  );

  const doUndo = useCallback(() => {
    const prev = undo.current.pop();
    const cur = planRef.current;
    if (prev && cur) redo.current.push(cur);
    setUndoDepth(undo.current.length);
    setRedoDepth(redo.current.length);
    if (prev) setPlan({ ...prev, updatedAt: Date.now() });
    chainStart.current = null;
    drag.current = null;
    setPoly([]);
    canvas.current?.redraw();
  }, [setPlan]);

  const doRedo = useCallback(() => {
    const next = redo.current.pop();
    const cur = planRef.current;
    if (next && cur) undo.current.push(cur);
    setUndoDepth(undo.current.length);
    setRedoDepth(redo.current.length);
    if (next) setPlan({ ...next, updatedAt: Date.now() });
    canvas.current?.redraw();
  }, [setPlan]);

  const cancelDraft = useCallback(() => {
    chainStart.current = null;
    dragStart.current = null;
    calPts.current = [];
    measure.current = [];
    drag.current = null;
    setPoly([]);
    canvas.current?.redraw();
  }, []);

  /** Remove whatever is selected (Delete key, or the Delete button of the inspector). */
  const deleteSelected = useCallback(() => {
    const cur = planRef.current;
    const id = selectedId;
    if (!cur || !id) return;
    setSelectedId(null);
    if (id.startsWith('obstacle-')) {
      const k = Number(id.slice(9));
      edit((p) => removeObstacle(p, k));
    } else if ((cur.wallSegments ?? []).some((s) => s.id === id)) edit((p) => rebuild(deleteWall(p, id)));
    else if (cur.doors.some((d) => d.id === id)) edit((p) => rebuild(dropDoorRefs(p, [id])));
    else if ((cur.zones ?? []).some((z) => z.id === id)) edit((p) => ({ ...p, zones: (p.zones ?? []).filter((z) => z.id !== id) }));
    else if (cur.hazards.some((h) => h.id === id)) edit((p) => ({ ...p, hazards: p.hazards.filter((h) => h.id !== id) }));
    else {
      edit((p) => ({
        ...p,
        clusters: p.clusters.filter((c) => c.id !== id),
        hotspots: (p.hotspots ?? []).filter((x) => x.id !== id),
        clusterExitAssignment: Object.fromEntries(Object.entries(p.clusterExitAssignment ?? {}).filter(([k]) => k !== id)),
      }));
    }
  }, [edit, selectedId]);

  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable]');
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelDraft();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        doRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing(e.target) && selectedId && !dlg) {
        e.preventDefault();
        deleteSelected();
      }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [cancelDraft, doUndo, doRedo, deleteSelected, selectedId, dlg]);

  const changeTool = (t: Tool) => {
    cancelDraft();
    setSelectedId(null);
    setTool(t);
  };

  // Until the first (deferred) check has landed, the bar is filled by one synchronous check, so that it is on screen in
  // the same paint as the canvas: a bar that appears a moment later resizes the canvas under the user's finger.
  const firstCheck = useRef<{ plan: Plan; v: Validation } | null>(null);
  if (plan && !checked && firstCheck.current?.plan !== plan) firstCheck.current = { plan, v: validatePlan(plan) };
  const validation = checked && checked.plan === plan ? checked.v : !checked && firstCheck.current?.plan === plan ? firstCheck.current.v : null;
  const lastValidation = checked?.v ?? firstCheck.current?.v ?? null;

  /** Where the pointer lands: corners, wall middles, walls, round angles, alignment, grid (draw/model.ts). */
  const doSnap = (p: WorldPoint, from?: WorldPoint | null, ignorePoint?: WorldPoint | null, ignore?: Set<string>): WorldPoint => {
    const r = snapPoint(planRef.current, p, { scale: scaleRef.current, from, grid: gridStep, angle: angleSnap, ignorePoint, ignore });
    snapRef.current = r;
    return r.p;
  };
  /** Snap for things that are not walls (areas, furniture): grid only, so they do not jump to wall corners unasked. */
  const gridSnap = (p: WorldPoint): WorldPoint => {
    snapRef.current = null;
    const g = gridStep > 0 ? gridStep : 0.01;
    return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g };
  };
  const wallTool = tool === 'wall' || tool === 'room' || tool === 'calibrate' || tool === 'measure';
  const snapFor = (w: WorldPoint): WorldPoint => {
    if (tool === 'wall') return doSnap(w, dragStart.current ?? chainStart.current);
    if (wallTool) return doSnap(w, null);
    return gridSnap(w);
  };

  const addWall = (a: WorldPoint, b: WorldPoint) => {
    edit((p) => rebuild(addWalls(p, [{ id: uid('wall'), a, b }])));
  };

  /** Validate a drawn outline (no bow-ties, not outside the building, no overlap with another area) before asking for numbers. */
  const submitArea = (pts: WorldPolygon, areaM2?: number) => {
    const cur = planRef.current;
    if (!cur) return;
    const verdict = checkNewArea(cur, pts);
    if (!verdict.ok) {
      say(verdict.reason);
      setPoly([]);
      canvas.current?.redraw();
      return;
    }
    setDlg({ k: 'areaNew', poly: pts, areaM2: areaM2 ?? polygonArea(pts) });
  };
  const finishPoly = () => {
    if (poly.length < 3) return;
    submitArea(poly);
  };

  /** The plan as it would be with the current drag applied to the plan the drag started from. */
  const applyDrag = (d: { what: Drag; origin: Plan }, w: WorldPoint): Plan => {
    const o = d.origin;
    const start = rawStart.current ?? w;
    const dx = w.x - start.x;
    const dy = w.y - start.y;
    const g = (v: number) => (gridStep > 0 ? Math.round(v / gridStep) * gridStep : v);
    const what = d.what;
    switch (what.k) {
      case 'vertex': {
        const joined = new Set((o.wallSegments ?? []).filter((s) => dist(s.a, what.from) < 0.02 || dist(s.b, what.from) < 0.02).map((s) => s.id));
        const r = snapPoint(o, w, { scale: scaleRef.current, grid: gridStep, angle: false, ignorePoint: what.from, ignore: joined });
        snapRef.current = r;
        return moveVertex(o, what.from, r.p);
      }
      case 'wall': return moveWall(o, what.id, g(dx), g(dy));
      case 'door': return slideDoor(o, what.id, w);
      case 'obstacle': return { ...o, obstaclesWorld: o.obstaclesWorld.map((q, i) => (i === what.index ? movePoly(q, g(dx), g(dy)) : q)) };
      case 'zone': return { ...o, zones: (o.zones ?? []).map((z) => (z.id === what.id ? { ...z, polygonWorld: movePoly(z.polygonWorld, g(dx), g(dy)) } : z)) };
      case 'area': return { ...o, clusters: o.clusters.map((c) => (c.id === what.id ? { ...c, polygonWorld: movePoly(c.polygonWorld, g(dx), g(dy)) } : c)) };
      case 'areaVertex': return { ...o, clusters: o.clusters.map((c) => (c.id === what.id ? { ...c, polygonWorld: c.polygonWorld.map((q, i) => (i === what.index ? gridSnap(w) : q)) } : c)) };
      case 'hotspot': return { ...o, hotspots: (o.hotspots ?? []).map((h) => (h.id === what.id ? { ...h, at: { x: h.at.x + dx, y: h.at.y + dy } } : h)) };
      case 'fire': return { ...o, hazards: o.hazards.map((h) => (h.id === what.id && h.polygonWorld?.[0] ? { ...h, polygonWorld: [{ x: h.polygonWorld[0].x + dx, y: h.polygonWorld[0].y + dy }] } : h)) };
    }
  };

  /** What would a press at `w` grab with the Select tool? */
  const grab = (cur: Plan, w: WorldPoint, tol: number): Drag | null => {
    if (mode === 'draw') {
      for (const s of cur.wallSegments ?? []) for (const e of [s.a, s.b]) if (dist(e, w) <= tol) return { k: 'vertex', from: { ...e } };
    } else if (selectedId) {
      const c = cur.clusters.find((x) => x.id === selectedId);
      if (c) for (let i = 0; i < c.polygonWorld.length; i++) if (dist(c.polygonWorld[i]!, w) <= tol) return { k: 'areaVertex', id: c.id, index: i };
    }
    const h = hitTest(cur, w, tol, mode === 'draw', mode === 'mark');
    if (!h) return null;
    if (h.type === 'door') return { k: 'door', id: h.id };
    if (h.type === 'wall') return { k: 'wall', id: h.id };
    if (h.type === 'obstacle') return { k: 'obstacle', index: Number(h.id.slice(9)) };
    if (h.type === 'slow') return { k: 'zone', id: h.id };
    if (h.type === 'zone') return { k: 'area', id: h.id };
    if (h.type === 'hotspot') return { k: 'hotspot', id: h.id };
    const hz = cur.hazards.find((x) => x.id === h.id);
    return hz?.kind === 'fire_origin' ? { k: 'fire', id: h.id } : null;
  };

  const handlers = {
    onDown: (w: WorldPoint) => {
      rawStart.current = w;
      const cur = planRef.current;
      if (tool === 'select' && cur) {
        const what = grab(cur, w, Math.max(0.25, 12 / scaleRef.current));
        drag.current = what ? { what, origin: cur, moved: false } : null;
        dragStart.current = w;
        return;
      }
      const from = tool === 'wall' ? chainStart.current : null;
      dragStart.current = tool === 'wall' ? doSnap(w, from) : wallTool ? doSnap(w, null) : gridSnap(w);
      hover.current = dragStart.current;
    },
    onMove: (w: WorldPoint) => {
      const d = drag.current;
      if (tool === 'select') {
        hover.current = w;
        if (d && rawStart.current && dragStart.current) {
          if (!d.moved && dist(w, rawStart.current) * scaleRef.current < 4) return;
          if (!d.moved) { d.moved = true; pushUndo(d.origin); }
          const next = applyDrag(d, w);
          // cheap geometry while dragging; the full rebuild (outline, exits) happens on release
          useApp.setState({ plan: { ...quickGeometry(next), updatedAt: Date.now() }, result: null, findings: [] });
        }
        canvas.current?.redraw();
        return;
      }
      hover.current = snapFor(w);
      canvas.current?.redraw();
    },
    onCancel: () => {
      const d = drag.current;
      if (d?.moved) setPlan({ ...d.origin, updatedAt: Date.now() });
      drag.current = null;
      dragStart.current = null;
    },
    onUp: (w: WorldPoint) => {
      const cur = planRef.current;
      if (!cur) return;
      const tol = Math.max(0.3, 14 / scaleRef.current);

      if (tool === 'select') {
        const d = drag.current;
        drag.current = null;
        dragStart.current = null;
        snapRef.current = null;
        if (d?.moved) {
          const next = applyDrag(d, w);
          // an area dragged onto another one, or off the floor, goes back where it was
          if (d.what.k === 'area' || d.what.k === 'areaVertex') {
            const id = d.what.id;
            const moved = next.clusters.find((c) => c.id === id);
            const verdict = moved ? checkNewArea({ ...next, clusters: next.clusters.filter((c) => c.id !== id) }, moved.polygonWorld) : { ok: true as const };
            if (!verdict.ok) { say(verdict.reason); setPlan({ ...d.origin, updatedAt: Date.now() }); undo.current.pop(); setUndoDepth(undo.current.length); return; }
          }
          patchPlan(() => rebuild(next));
          return;
        }
        // a tap: select, and open the editor of things that have one
        const h = hitTest(cur, w, tol, mode === 'draw', mode === 'mark');
        setSelectedId(h?.id ?? null);
        if (!h) return;
        if (h.type === 'wall') {
          const s = (cur.wallSegments ?? []).find((x) => x.id === h.id);
          if (s) setLenStr(dist(s.a, s.b).toFixed(2));
        } else if (h.type === 'door') setDlg({ k: 'doorEdit', id: h.id });
        else if (h.type === 'zone') { if (mode === 'mark') setDlg({ k: 'areaEdit', id: h.id }); }
        else if (h.type === 'hotspot') setDlg({ k: 'hotspotEdit', id: h.id });
        else if (h.type === 'slow') setDlg({ k: 'zoneEdit', id: h.id });
        else if (h.type === 'hazard') {
          const hz = cur.hazards.find((x) => x.id === h.id);
          if (hz) setDlg(hz.kind === 'no_go_zone' ? { k: 'zoneHaz', editId: hz.id } : { k: 'hazTime', hk: hz.kind, editId: hz.id });
        }
        return;
      }

      const start = dragStart.current ?? snapFor(w);
      const p = tool === 'wall' ? doSnap(w, dragStart.current && dist(dragStart.current, w) >= MIN_WALL_M ? dragStart.current : chainStart.current) : snapFor(w);
      dragStart.current = null;

      switch (tool) {
        case 'wall': {
          if (dist(start, p) >= MIN_WALL_M) {
            addWall(start, p);
            chainStart.current = p;
          } else if (!chainStart.current) {
            chainStart.current = p;
          } else if (dist(chainStart.current, p) < MIN_WALL_M) {
            chainStart.current = null;
          } else {
            addWall(chainStart.current, p);
            chainStart.current = p;
          }
          canvas.current?.redraw();
          break;
        }
        case 'room': {
          if (Math.abs(p.x - start.x) < 1 || Math.abs(p.y - start.y) < 1) {
            say('Drag from one corner of the room to the opposite corner (at least 1 m each way).');
            break;
          }
          edit((pl) => rebuild(addWalls(pl, rectangleWalls(start, p, () => uid('wall')))));
          break;
        }
        case 'nogo': {
          // a tap on an existing zone edits it; a drag makes a new one
          if (Math.abs(p.x - start.x) < 0.3 || Math.abs(p.y - start.y) < 0.3) {
            const hz = cur.hazards.find((x) => x.kind === 'no_go_zone' && x.polygonWorld && pointInPolygon(w, x.polygonWorld));
            if (hz) setDlg({ k: 'zoneHaz', editId: hz.id });
            else say('Drag a box over the floor that closes, slows people or becomes dangerous.');
            break;
          }
          setDlg({ k: 'zoneHaz', poly: rectPoly(start, p) });
          break;
        }
        case 'assembly': {
          if (Math.abs(p.x - start.x) < 0.5 || Math.abs(p.y - start.y) < 0.5) {
            const a = (cur.assemblyAreas ?? []).find((x) => pointInPolygon(w, x.polygonWorld));
            if (a) setDlg({ k: 'assembly', editId: a.id });
            else say('Drag a box outside the building where people gather.');
            break;
          }
          setDlg({ k: 'assembly', poly: rectPoly(start, p) });
          break;
        }
        case 'block': {
          const hit = hitTest(cur, w, tol, false);
          const d = hit?.type === 'door' ? cur.doors.find((x) => x.id === hit.id) : undefined;
          if (!d || !d.isExit) { say('Tap a final exit to block it at a time you choose.'); break; }
          const existing = cur.hazards.find((x) => x.kind === 'blocked_exit' && x.doorId === d.id);
          setDlg({ k: 'hazTime', hk: 'blocked_exit', doorId: d.id, editId: existing?.id });
          break;
        }
        case 'furniture':
        case 'stairs': {
          if (Math.abs(p.x - start.x) < 0.3 || Math.abs(p.y - start.y) < 0.3) {
            say(tool === 'furniture' ? 'Drag a box where the furniture stands.' : 'Drag a box over the stairs or slow floor.');
            break;
          }
          setDlg(tool === 'furniture' ? { k: 'furniture', poly: rectPoly(start, p) } : { k: 'zoneNew', poly: rectPoly(start, p) });
          break;
        }
        case 'measure': {
          measure.current = measure.current.length >= 2 ? [p] : [...measure.current, p];
          canvas.current?.redraw();
          break;
        }
        case 'door':
        case 'exit': {
          const asExit = tool === 'exit';
          const onDoor = hitTest(cur, w, tol, false);
          if (onDoor?.type === 'door') {
            setDlg({ k: 'doorEdit', id: onDoor.id });
            break;
          }
          const near = nearestSegment(cur, w, Math.max(0.5, 18 / scaleRef.current));
          if (!near) {
            say('Tap on a wall to place a door.');
            break;
          }
          if (asExit) {
            // final exits only exist in the outer wall: refuse a wall that has the building on both sides
            const probe = placeDoor(cur, near.segment.id, near.point, 1);
            if (!probe || !isFinalExitDoor(probe, cur.buildingPerimeterWorld)) {
              say(lastValidation?.perimeterClosed
                ? 'That wall is inside the building. Final exits sit in the outer wall; doors between rooms belong in the Draw step.'
                : 'Close the outer wall first, then place the exit in it.');
              break;
            }
          }
          setDlg({ k: 'door', segmentId: near.segment.id, at: near.point, exit: asExit });
          break;
        }
        case 'area': {
          if (areaShape === 'room') {
            const room = roomAt(cur, w);
            if (!room) { say('Tap on open floor inside a room.'); break; }
            submitArea(room.polygon, room.areaM2);
            break;
          }
          if (areaShape === 'rect') {
            // drag a rectangle; a plain tap does nothing but explain
            if (Math.abs(p.x - start.x) < 0.5 || Math.abs(p.y - start.y) < 0.5) {
              say('Drag from one corner to the opposite corner. Switch to Polygon for other shapes, or Whole room to fill a room with one tap.');
              break;
            }
            submitArea(rectPoly(start, p));
            break;
          }
          if (poly.length >= 3 && dist(poly[0]!, p) < Math.max(0.4, 14 / scaleRef.current)) {
            finishPoly();
            break;
          }
          setPoly((q) => [...q, p]);
          break;
        }
        case 'hotspot': {
          if (!cur.buildingPerimeterWorld.length || !pointInPolygon(w, cur.buildingPerimeterWorld)) {
            say('Place a hotspot on the floor inside the building.');
            break;
          }
          const existing = hitTest(cur, w, tol, false);
          if (existing?.type === 'hotspot') { setDlg({ k: 'hotspotEdit', id: existing.id }); break; }
          if (cur.wallsWorld.some((wp) => pointInPolygon(p, wp))) {
            say('That point is on a wall. Choose open floor.');
            break;
          }
          setDlg({ k: 'hotspotNew', at: p });
          break;
        }
        case 'fire': {
          if (!cur.buildingPerimeterWorld.length || !pointInPolygon(w, cur.buildingPerimeterWorld)) {
            say('Place the fire inside the building.');
            break;
          }
          const existing = hitTest(cur, w, tol, false);
          if (existing?.type === 'hazard') { setDlg({ k: 'hazTime', hk: 'fire_origin', editId: existing.id }); break; }
          setDlg({ k: 'hazTime', hk: 'fire_origin', poly: [p] });
          break;
        }
        case 'erase': {
          const h = hitTest(cur, w, tol, mode === 'draw', mode === 'mark');
          if (!h) break;
          const block = h.type === 'door' && mode === 'mark' ? cur.hazards.find((x) => x.kind === 'blocked_exit' && x.doorId === h.id) : undefined;
          if (block) {
            // a blocked exit: the first tap of the eraser removes the block, not the exit
            edit((pl) => ({ ...pl, hazards: pl.hazards.filter((x) => x.id !== block.id) }));
          } else if (h.type === 'door') {
            edit((pl) => rebuild(dropDoorRefs(pl, [h.id])));
          } else if (h.type === 'wall') {
            edit((pl) => rebuild(deleteWall(pl, h.id)));
          } else if (h.type === 'obstacle') {
            const k = Number(h.id.slice(9));
            edit((pl) => removeObstacle(pl, k));
          } else if (h.type === 'slow') {
            edit((pl) => ({ ...pl, zones: (pl.zones ?? []).filter((z) => z.id !== h.id) }));
          } else if (h.type === 'zone' || h.type === 'hotspot') {
            edit((pl) => ({
              ...pl,
              clusters: pl.clusters.filter((c) => c.id !== h.id),
              hotspots: (pl.hotspots ?? []).filter((x) => x.id !== h.id),
              clusterExitAssignment: Object.fromEntries(Object.entries(pl.clusterExitAssignment ?? {}).filter(([k]) => k !== h.id)),
            }));
          } else {
            edit((pl) => ({ ...pl, hazards: pl.hazards.filter((x) => x.id !== h.id) }));
          }
          break;
        }
        case 'calibrate': {
          calPts.current = [...calPts.current, p];
          if (calPts.current.length === 2) {
            const [a, b] = calPts.current as [WorldPoint, WorldPoint];
            const measured = dist(a, b);
            calPts.current = [];
            if (measured < 0.2) say('The two points are too close together.');
            else setDlg({ k: 'calibrate', measured, factor: (real) => real / measured });
          }
          canvas.current?.redraw();
          break;
        }
        default:
          break;
      }
    },
  };

  const paint = (g: Gfx) => {
    scaleRef.current = g.scale;
    const cur = planRef.current;
    renderPlan(g, cur, { selectedId, dimensions: dims });
    const { ctx } = g;
    const h = hover.current;
    const dashed = (pts: WorldPolygon, close: boolean) => {
      polyPath(g, pts, close);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = COLOURS.brass;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const square = (p: WorldPoint, colour: string, r = 4) => {
      const s = g.w2s(p);
      ctx.fillStyle = COLOURS.paper;
      ctx.fillRect(s.x - r, s.y - r, 2 * r, 2 * r);
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(s.x - r, s.y - r, 2 * r, 2 * r);
    };
    // in-progress wall
    if (tool === 'wall') {
      const from = dragStart.current ?? chainStart.current;
      if (from && h) {
        const a = g.w2s(from);
        const b = g.w2s(h);
        ctx.strokeStyle = COLOURS.ink;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = Math.max(2, 0.2 * g.scale);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.globalAlpha = 1;
        const ang = snapRef.current?.angleDeg;
        const angText = ang !== undefined ? ` · ${(((Math.round(ang) % 360) + 360) % 360)}°` : '';
        drawLabel(g, `${dist(from, h).toFixed(2)} m${angText}`, { x: (from.x + h.x) / 2, y: (from.y + h.y) / 2 }, { dy: -12 });
      }
    }
    // boxes being dragged: a room, furniture, stairs, a rectangular area
    const boxTool = tool === 'room' || tool === 'furniture' || tool === 'stairs' || tool === 'nogo' || (tool === 'area' && areaShape === 'rect');
    if (boxTool && dragStart.current && h) {
      const a = dragStart.current;
      dashed(rectPoly(a, h), true);
      drawLabel(g, `${Math.abs(h.x - a.x).toFixed(1)} × ${Math.abs(h.y - a.y).toFixed(1)} m`, { x: (a.x + h.x) / 2, y: (a.y + h.y) / 2 }, {});
    }
    const polyDrafting = tool === 'area' && areaShape === 'poly';
    if (polyDrafting && poly.length > 0) {
      dashed(h ? [...poly, h] : poly, false);
      poly.forEach((q, i) => {
        const s = g.w2s(q);
        ctx.fillStyle = i === 0 ? COLOURS.ink : COLOURS.brass;
        ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
      });
    }
    if (tool === 'calibrate') {
      for (const q of calPts.current) {
        const s = g.w2s(q);
        ctx.strokeStyle = COLOURS.vermillion;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (tool === 'measure' && measure.current.length > 0) {
      const a = measure.current[0]!;
      const b = measure.current[1] ?? h;
      if (b) {
        const sa = g.w2s(a);
        const sb = g.w2s(b);
        ctx.strokeStyle = COLOURS.vermillion;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
        drawLabel(g, `${dist(a, b).toFixed(2)} m`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { dy: -12, colour: COLOURS.vermillion });
      }
    }
    // handles of the Select tool: every corner in the building editor, the corners of the selected area when marking
    if (tool === 'select' && cur) {
      if (mode === 'draw' && g.scale > 6) for (const s of cur.wallSegments ?? []) { square(s.a, COLOURS.inkSoft, 3); square(s.b, COLOURS.inkSoft, 3); }
      const c = cur.clusters.find((x) => x.id === selectedId);
      if (c && mode === 'mark') for (const q of c.polygonWorld) square(q, COLOURS.brass);
    }
    // snapping feedback: guide lines and what the point snapped to
    const sn = snapRef.current;
    if (sn && (wallTool || (tool === 'select' && drag.current?.what.k === 'vertex'))) {
      ctx.setLineDash([2, 4]);
      ctx.strokeStyle = COLOURS.brass;
      ctx.lineWidth = 1;
      for (const [a, b] of sn.guides) {
        const sa = g.w2s(a);
        const sb = g.w2s(b);
        ctx.beginPath();
        ctx.moveTo(sa.x, sa.y);
        ctx.lineTo(sb.x, sb.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (sn.kind === 'vertex' || sn.kind === 'midpoint' || sn.kind === 'wall') {
        const s = g.w2s(sn.p);
        ctx.strokeStyle = COLOURS.brass;
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (sn.kind === 'vertex') ctx.rect(s.x - 6, s.y - 6, 12, 12);
        else if (sn.kind === 'midpoint') { ctx.moveTo(s.x, s.y - 7); ctx.lineTo(s.x + 7, s.y + 6); ctx.lineTo(s.x - 7, s.y + 6); ctx.closePath(); }
        else ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    if (h && tool !== 'pan' && tool !== 'select') {
      const s = g.w2s(h);
      ctx.strokeStyle = COLOURS.inkFaint;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(s.x - 5, s.y);
      ctx.lineTo(s.x + 5, s.y);
      ctx.moveTo(s.x, s.y - 5);
      ctx.lineTo(s.x, s.y + 5);
      ctx.stroke();
    }
    scaleBar(g);
  };

  const fitPlan = useCallback(() => {
    const p = planRef.current;
    const pts: WorldPoint[] = p ? [...p.buildingPerimeterWorld, ...(p.wallSegments ?? []).flatMap((s) => [s.a, s.b])] : [];
    if (p?.underlay && pts.length === 0) pts.push({ x: p.underlay.x, y: p.underlay.y }, { x: p.underlay.x + p.underlay.widthM, y: p.underlay.y + p.underlay.heightM });
    canvas.current?.fit(pts);
  }, []);

  // when the plan first appears (resume / calibrate hand-off) frame it
  const framed = useRef(false);
  useEffect(() => {
    // only a plan that already has walls when it first appears is framed; the view must never jump while drawing
    if (plan && !framed.current) {
      framed.current = true;
      if ((plan.wallSegments?.length ?? 0) > 0) fitPlan();
    }
  }, [plan, fitPlan]);

  if (!plan) {
    return (
      <div className="screen">
        <div className="page">
          <p>No plan is open.</p>
          <button className="btn" onClick={() => nav('/')}>Back to start</button>
        </div>
      </div>
    );
  }

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { dataUrl, aspect } = await fileToUnderlay(file);
      const widthM = 20;
      edit((p) => ({ ...p, underlay: { dataUrl, x: 0, y: 0, widthM, heightM: widthM * aspect, opacity: 0.55 } }));
      say('Picture added. Use Calibrate on two points of the picture whose real distance you know, then trace the walls over it.');
      changeTool('calibrate');
      window.setTimeout(fitPlan, 50);
    } catch (e) {
      say((e as Error).message);
    }
  };
  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const p = importPlanJSON(await file.text());
      pushUndo(plan);
      setPlan({ ...p, updatedAt: Date.now() });
      window.setTimeout(fitPlan, 50);
    } catch (e) {
      const problems = (e as { problems?: string[] }).problems ?? [];
      say(`${(e as Error).message || 'That file could not be opened.'}${problems.length ? ` First problem: ${problems[0]}` : ''}`);
    }
  };
  const saveFile = () => {
    downloadText(`${plan.name.replace(/[^\w-]+/g, '_') || 'plan'}.wayfarer.json`, exportPlanJSON(plan));
  };

  // ---------- dialogs ----------
  const dialog = (() => {
    if (!dlg) return null;
    const close = () => setDlg(null);
    if (dlg.k === 'door') {
      return (
        <DoorDialog
          title={dlg.exit ? 'Final exit' : 'Door'}
          hint={dlg.exit ? 'This door is in the outer wall, so people who reach it are out of the building.' : undefined}
          onCancel={close}
          onOk={(w, props) => {
            const placed = placeDoor(plan, dlg.segmentId, dlg.at, w);
            const door = placed ? { ...placed, ...props } : null;
            if (!door) say(`That wall is shorter than ${w} m. Choose a narrower door or a longer wall.`);
            else {
              const exit = isFinalExitDoor(door, plan.buildingPerimeterWorld);
              edit((p) => rebuild({ ...p, doors: [...p.doors, door] }));
              say(exit ? 'Final exit placed in the outer wall.' : 'Interior door placed. It is a passage, not a way out of the building.');
            }
            close();
          }}
        />
      );
    }
    if (dlg.k === 'doorEdit') {
      const d = plan.doors.find((x) => x.id === dlg.id);
      if (!d) return null;
      return (
        <DoorDialog
          title={d.isExit ? 'Edit final exit' : 'Edit door'}
          initialWidth={d.widthM}
          initial={d}
          onCancel={close}
          onDelete={() => {
            edit((p) => rebuild(dropDoorRefs(p, [d.id])));
            close();
          }}
          onOk={(w, props) => {
            const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
            const moved = placeDoor(plan, d.wallId, mid, w);
            const keep = { id: d.id, wallId: d.wallId, isExit: d.isExit };
            if (!moved) say('That wall is too short for the new width.');
            else edit((p) => rebuild({ ...p, doors: p.doors.map((x) => (x.id === d.id ? { ...moved, ...keep, ...props } : x)) }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'areaNew') {
      return (
        <PeopleDialog
          kind="area"
          title="New people area"
          areaM2={dlg.areaM2}
          onCancel={() => { close(); setPoly([]); }}
          onOk={({ label, people, mix }) => {
            const c = newCluster(plan.clusters.length + 1, dlg.poly, people, mix);
            if (label) c.label = label;
            edit((p) => rebuild({ ...p, clusters: [...p.clusters, c] }));
            setPoly([]);
            close();
          }}
        />
      );
    }
    if (dlg.k === 'areaEdit') {
      const c = plan.clusters.find((x) => x.id === dlg.id);
      if (!c) return null;
      return (
        <PeopleDialog
          kind="area"
          title="Edit people area"
          areaM2={polygonArea(c.polygonWorld)}
          initialLabel={c.label}
          initialPeople={c.people}
          initialMix={c.groupMix ?? DEFAULT_MIX}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, clusters: p.clusters.filter((x) => x.id !== c.id) })); close(); }}
          onOk={({ label, people, mix }) => {
            edit((p) => ({ ...p, clusters: p.clusters.map((x) => (x.id === c.id ? { ...x, label: label || x.label, people, groupMix: mix } : x)) }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hotspotNew') {
      return (
        <PeopleDialog
          kind="hotspot"
          title="New hotspot"
          initialPeople={20}
          onCancel={close}
          onOk={({ label, people, mix, radiusM }) => {
            const h = newHotspot((plan.hotspots ?? []).length + 1, dlg.at, people, radiusM, mix);
            if (label) h.label = label;
            edit((p) => ({ ...p, hotspots: [...(p.hotspots ?? []), h] }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hotspotEdit') {
      const h = (plan.hotspots ?? []).find((x) => x.id === dlg.id);
      if (!h) return null;
      return (
        <PeopleDialog
          kind="hotspot"
          title="Edit hotspot"
          initialLabel={h.label}
          initialPeople={h.people}
          initialMix={h.groupMix ?? DEFAULT_MIX}
          initialRadius={h.radiusM}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, hotspots: (p.hotspots ?? []).filter((x) => x.id !== h.id) })); close(); }}
          onOk={({ label, people, mix, radiusM }) => {
            edit((p) => ({ ...p, hotspots: (p.hotspots ?? []).map((x) => (x.id === h.id ? { ...x, label: label || x.label, people, groupMix: mix, radiusM } : x)) }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hazTime') {
      const existing = dlg.editId ? plan.hazards.find((h) => h.id === dlg.editId) : undefined;
      const titles: Record<HazardKind, string> = { blocked_exit: 'Blocked exit', no_go_zone: 'No-go zone', fire_origin: 'Fire' };
      const helps: Record<HazardKind, string> = {
        blocked_exit: 'The exit stops working at this time. People heading for it turn to another exit; if there is none they are counted as trapped.',
        no_go_zone: 'Nobody can enter the area from this time. Anyone caught inside is counted as a casualty.',
        fire_origin: 'A fast-growing fire starts at this point. Smoke spreads through open space and doors; people route away from it, are slowed by smoke and are overcome if they stay in it too long.',
      };
      return (
        <TimeDialog
          title={titles[dlg.hk]}
          help={helps[dlg.hk]}
          initial={existing?.activeAtSeconds ?? 30}
          onCancel={() => { close(); setPoly([]); }}
          onDelete={existing ? () => { edit((p) => ({ ...p, hazards: p.hazards.filter((h) => h.id !== existing.id) })); close(); } : undefined}
          onOk={(t) => {
            if (existing) {
              edit((p) => ({ ...p, hazards: p.hazards.map((h) => (h.id === existing.id ? { ...h, activeAtSeconds: t } : h)) }));
            } else {
              const hz: Hazard = { id: uid('haz'), kind: dlg.hk, activeAtSeconds: t, doorId: dlg.doorId, polygonWorld: dlg.poly };
              edit((p) => ({ ...p, hazards: [...p.hazards, hz] }));
            }
            setPoly([]);
            close();
          }}
        />
      );
    }
    if (dlg.k === 'calibrate') {
      return (
        <DistanceDialog
          measured={dlg.measured}
          onCancel={close}
          onOk={(real) => {
            const f = dlg.factor(real);
            edit((p) => scalePlan(p, f));
            close();
            window.setTimeout(fitPlan, 0);
          }}
        />
      );
    }
    if (dlg.k === 'furniture') {
      const xs = dlg.poly.map((q) => q.x);
      const ys = dlg.poly.map((q) => q.y);
      return (
        <FurnitureDialog
          widthM={Math.max(...xs) - Math.min(...xs)}
          depthM={Math.max(...ys) - Math.min(...ys)}
          onCancel={close}
          onOk={({ label, rows, cols, itemW, itemD }) => {
            const pieces = rows === 1 && cols === 1 ? [dlg.poly] : furnitureGrid(dlg.poly, rows, cols, itemW, itemD);
            if (pieces.length === 0) say('Those pieces do not fit in the box with room to walk between them.');
            else {
              edit((p) => addObstacles(p, pieces, label, () => uid('obstacle')));
            }
            close();
          }}
        />
      );
    }
    if (dlg.k === 'assembly') {
      const existing = dlg.editId ? (plan.assemblyAreas ?? []).find((a) => a.id === dlg.editId) : undefined;
      return (
        <AssemblyDialog
          initial={existing}
          onCancel={close}
          onDelete={existing ? () => { edit((p) => ({ ...p, assemblyAreas: (p.assemblyAreas ?? []).filter((a) => a.id !== existing.id) })); close(); } : undefined}
          onOk={(label, capacity) => {
            if (existing) edit((p) => ({ ...p, assemblyAreas: (p.assemblyAreas ?? []).map((a) => (a.id === existing.id ? { ...a, label, capacity } : a)) }));
            else if (dlg.poly) edit((p) => ({ ...p, assemblyAreas: [...(p.assemblyAreas ?? []), { id: uid('assembly'), label, polygonWorld: dlg.poly!, capacity }] }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'zoneNew') {
      return (
        <ZoneDialog
          onCancel={close}
          onOk={(kind, factor) => {
            edit((p) => ({ ...p, zones: [...(p.zones ?? []), { id: uid('slow'), kind, label: SPEED_ZONES[kind].label, polygonWorld: dlg.poly, speedFactor: factor }] }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'zoneEdit') {
      const z = (plan.zones ?? []).find((x) => x.id === dlg.id);
      if (!z) return null;
      return (
        <ZoneDialog
          initialKind={z.kind}
          initialFactor={z.speedFactor}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, zones: (p.zones ?? []).filter((x) => x.id !== z.id) })); close(); }}
          onOk={(kind, factor) => {
            edit((p) => ({ ...p, zones: (p.zones ?? []).map((x) => (x.id === z.id ? { ...x, kind, label: SPEED_ZONES[kind].label, speedFactor: factor } : x)) }));
            close();
          }}
        />
      );
    }
    if (dlg.k === 'scenario') {
      return (
        <ScenarioDialog
          alarmS={plan.alarmTimeSeconds}
          response={plan.response ?? 'typical'}
          maxTimeS={plan.maxTimeS}
          targetS={plan.targetTimeS}
          targetSource={plan.targetSource}
          onCancel={close}
          onOk={(alarmS, response, maxTimeS, target) => { edit((p) => ({ ...p, alarmTimeSeconds: alarmS, response, maxTimeS, targetTimeS: target.s, targetSource: target.s ? target.source : undefined })); close(); }}
        />
      );
    }
    if (dlg.k === 'zoneHaz') {
      const existing = dlg.editId ? plan.hazards.find((h) => h.id === dlg.editId) : undefined;
      return (
        <ZoneHazardDialog
          initial={existing ? { activeAtSeconds: existing.activeAtSeconds, effect: existing.effect ?? 'lethal', speedFactor: existing.speedFactor ?? 0.5, lethalAfterS: existing.lethalAfterS ?? 0 } : undefined}
          onCancel={close}
          onDelete={existing ? () => { edit((p) => ({ ...p, hazards: p.hazards.filter((h) => h.id !== existing.id) })); close(); } : undefined}
          onOk={(v) => {
            if (existing) edit((p) => ({ ...p, hazards: p.hazards.map((h) => (h.id === existing.id ? { ...h, ...v } : h)) }));
            else if (dlg.poly) edit((p) => ({ ...p, hazards: [...p.hazards, { id: uid('haz'), kind: 'no_go_zone', polygonWorld: dlg.poly, ...v }] }));
            close();
          }}
        />
      );
    }
    return null;
  })();

  // ---------- toolbar ----------
  const drawTools: { id: Tool; text: string }[] = [
    { id: 'select', text: 'Select' },
    { id: 'wall', text: 'Wall' },
    { id: 'room', text: 'Room' },
    { id: 'door', text: 'Door' },
    { id: 'furniture', text: 'Furniture' },
    { id: 'stairs', text: 'Stairs' },
    { id: 'measure', text: 'Measure' },
    { id: 'erase', text: 'Eraser' },
    { id: 'calibrate', text: 'Calibrate' },
    { id: 'pan', text: 'Pan' },
  ];
  const markTools: { id: Tool; text: string }[] = [
    { id: 'exit', text: 'Exit' },
    { id: 'area', text: 'Area' },
    { id: 'hotspot', text: 'Hotspot' },
    { id: 'fire', text: 'Fire' },
    { id: 'block', text: 'Block exit' },
    { id: 'nogo', text: 'Hazard zone' },
    { id: 'assembly', text: 'Assembly' },
    { id: 'erase', text: 'Erase' },
    { id: 'select', text: 'Select' },
    { id: 'pan', text: 'Pan' },
  ];
  const tools = mode === 'draw' ? drawTools : markTools;
  const vertical = mode === 'mark';
  const toolbar = (
    <div className={`toolbar${vertical ? ' vertical' : ''}`} role="toolbar" aria-label="Tools">
      {tools.map((t) => (
        <button key={t.id} className={`btn${tool === t.id ? ' active' : ''}`} aria-pressed={tool === t.id} data-testid={`tool-${t.id}`} onClick={() => changeTool(t.id)}>
          {t.text}
        </button>
      ))}
    </div>
  );

  const drafting = tool === 'area' && areaShape === 'poly';
  const hints: Partial<Record<Tool, string>> = {
    wall: 'Drag to draw a wall, or tap points to chain walls. Tap the last point again to stop. Walls snap to corners, wall middles, round angles and each other.',
    room: 'Drag from one corner of a room to the opposite corner: four walls at once. Rooms can share walls.',
    door: 'Tap a wall to place a door. Tap a door to edit it. Use Select to slide it along the wall.',
    furniture: 'Drag a box where furniture or a fixed object stands: one block, or rows of desks with aisles.',
    stairs: 'Drag a box over stairs, a ramp or rows of fixed seats. People cross it more slowly.',
    measure: 'Tap two points to read the distance between them. Nothing is added to the plan.',
    exit: 'Tap the OUTER wall to place a final exit. Tap an exit to change its width.',
    area: areaShape === 'rect'
      ? 'Drag a rectangle over the floor where people are when the alarm sounds. Areas must not overlap.'
      : areaShape === 'room'
        ? 'Tap inside a room: the whole room becomes a people area, and the app suggests how many people fit.'
        : 'Tap the corners of the area, then tap the first corner again (or Finish). Edges must not cross.',
    hotspot: 'Tap a point where extra people gather, such as a food stall.',
    fire: 'Tap where the fire starts. People will avoid it.',
    block: 'Tap a final exit to put it out of use from a time you choose. Tap it again to change or remove the block.',
    nogo: 'Drag a box over floor that closes, slows people or becomes dangerous at a time you choose. Tap a zone to edit it.',
    assembly: 'Drag a box outside the building where people gather once they are out. Tap one to rename it, set its capacity or remove it.',
    erase: mode === 'draw' ? 'Tap a door, a wall, furniture or stairs to remove it.' : 'Tap an exit, area, hotspot, fire or hazard zone to delete it. On a blocked exit the first tap removes the block.',
    calibrate: 'Tap two points whose real distance you know.',
    select: mode === 'draw'
      ? 'Drag a corner to reshape, a wall to move it, a door to slide it, furniture to shift it. Tap to select; Delete removes.'
      : 'Drag an area, hotspot or fire to move it; drag the corners of a selected area to reshape it. Tap to edit.',
    pan: 'Drag to move the view. Pinch or scroll to zoom.',
  };

  const nextLabel = mode === 'draw' ? 'Continue to marking' : 'Run simulation';
  const nextOk = mode === 'draw' ? !!validation?.canMark : !!validation?.canSimulate;
  const goNext = () => nav(mode === 'draw' ? '/mark' : '/simulate');
  const shown = validation ?? lastValidation;
  const selWall = mode === 'draw' ? (plan.wallSegments ?? []).find((s) => s.id === selectedId) : undefined;
  const selObstacle = mode === 'draw' && selectedId?.startsWith('obstacle-') ? Number(selectedId.slice(9)) : -1;
  const response = RESPONSE_PRESETS[plan.response ?? 'typical'];

  return (
    <div className="screen">
      <header className="topbar">
        <button className="btn small" onClick={() => nav(mode === 'draw' ? '/' : '/draw')} aria-label="Back">
          {mode === 'draw' ? '← Back' : '← Building'}
        </button>
        <input
          aria-label="Plan name"
          className="plan-name"
          value={plan.name}
          onChange={(e) => patchPlan((p) => ({ ...p, name: e.target.value }))}
        />
        <button className="btn small" onClick={doUndo} disabled={undoDepth === 0} data-testid="undo">Undo</button>
        <button className="btn small" onClick={doRedo} disabled={redoDepth === 0} data-testid="redo">Redo</button>
        <button className="btn small" onClick={fitPlan}>Fit</button>
        <button className={`btn small${more ? ' active' : ''}`} onClick={() => setMore((m) => !m)} aria-expanded={more} data-testid="more">More</button>
        <button className="btn primary" disabled={!nextOk} onClick={goNext} data-testid="next">
          {nextLabel}
        </button>
      </header>
      {more ? (
        <div className="subbar" data-testid="more-bar">
          {mode === 'draw' ? (
            <>
              <span className="seg" role="group" aria-label="Snapping">
                <button className="btn small" onClick={() => setGridStep(GRID_STEPS[(GRID_STEPS.indexOf(gridStep as 0.25) + 1) % GRID_STEPS.length]!)} data-testid="grid-step">
                  Grid: {gridStep > 0 ? `${gridStep} m` : 'off'}
                </button>
                <button className={`btn small${angleSnap ? ' active' : ''}`} aria-pressed={angleSnap} onClick={() => setAngleSnap((v) => !v)}>Angles 15°</button>
                <button className={`btn small${dims ? ' active' : ''}`} aria-pressed={dims} onClick={() => setDims((v) => !v)}>Lengths</button>
              </span>
              <span className="seg">
                <button className="btn small" onClick={() => imageInput.current?.click()} data-testid="trace-image">Trace a picture…</button>
                {plan.underlay ? (
                  <>
                    <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Picture
                      <input type="range" min={0.1} max={1} step={0.05} value={plan.underlay.opacity} aria-label="Picture opacity"
                        onChange={(e) => patchPlan((p) => (p.underlay ? { ...p, underlay: { ...p.underlay, opacity: Number(e.target.value) } } : p))} />
                    </label>
                    <button className="btn small" onClick={() => edit((p) => ({ ...p, underlay: undefined }))}>Remove picture</button>
                  </>
                ) : null}
              </span>
            </>
          ) : (
            <button className="btn small" onClick={() => setDlg({ k: 'scenario' })} data-testid="scenario">
              Alarm at {plan.alarmTimeSeconds} s · response: {response.label.split(' (')[0]}
            </button>
          )}
          <span className="seg">
            <button className="btn small" onClick={() => fileInput.current?.click()} data-testid="open-file">Open file…</button>
            <button className="btn small" onClick={saveFile} data-testid="save-file">Save file</button>
          </span>
          <input ref={imageInput} type="file" accept="image/*" hidden onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = ''; }} />
          <input ref={fileInput} type="file" accept=".json,application/json" hidden data-testid="open-file-input" onChange={(e) => { void openFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      ) : null}
      <div className="editor">
        {vertical ? toolbar : null}
        <div className="editor-col">
          <PlanCanvas ref={canvas} paint={paint} handlers={handlers} panMode={tool === 'pan'} initialFit={plan.buildingPerimeterWorld} cursor={tool === 'pan' ? 'grab' : tool === 'select' ? 'default' : 'crosshair'} ariaLabel="Floor plan editor" />
          {toast ? <div className="toast" role="status">{toast}</div> : null}
          <div className="subbar">
            <span className="muted">{hints[tool]}</span>
            {tool === 'area' ? (
              <span className="seg" role="group" aria-label="Area shape">
                {(['rect', 'poly', 'room'] as const).map((k) => (
                  <button key={k} className={`btn small${areaShape === k ? ' active' : ''}`} onClick={() => { cancelDraft(); setAreaShape(k); }} data-testid={`shape-${k}`}>
                    {k === 'rect' ? 'Rectangle' : k === 'poly' ? 'Polygon' : 'Whole room'}
                  </button>
                ))}
              </span>
            ) : null}
            {drafting && poly.length > 0 ? (
              <span className="seg">
                <button className="btn small primary" disabled={poly.length < 3} onClick={finishPoly} data-testid="finish-poly">Finish</button>
                <button className="btn small" onClick={cancelDraft}>Cancel</button>
              </span>
            ) : null}
            {selWall ? (
              <span className="seg" data-testid="wall-inspector">
                <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  Length (m)
                  <input value={lenStr} inputMode="decimal" style={{ width: '5.5em' }} aria-label="Wall length in metres" data-testid="wall-length"
                    onChange={(e) => setLenStr(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.currentTarget.nextElementSibling as HTMLButtonElement | null)?.click(); }} />
                  <button className="btn small" data-testid="wall-length-set" disabled={!(Number(lenStr) >= 0.1 && Number(lenStr) <= 1000)} onClick={() => edit((p) => rebuild(setWallLength(p, selWall.id, Number(lenStr))))}>Set</button>
                </label>
                <button className="btn small" onClick={() => edit((p) => rebuild(splitWall(p, selWall.id, { x: (selWall.a.x + selWall.b.x) / 2, y: (selWall.a.y + selWall.b.y) / 2 }, uid('wall'))))}>Split in two</button>
                <button className="btn small danger" onClick={deleteSelected}>Delete wall</button>
              </span>
            ) : null}
            {selObstacle >= 0 && plan.obstaclesWorld[selObstacle] ? (
              <span className="seg">
                <button className="btn small" onClick={() => edit((p) => addObstacles(p, [movePoly(p.obstaclesWorld[selObstacle]!, 0.5, -0.5)], p.obstacleLabels?.[selObstacle] ?? '', () => uid('obstacle')))}>Duplicate</button>
                <button className="btn small danger" onClick={deleteSelected}>Delete</button>
              </span>
            ) : null}
          </div>
          {!vertical ? toolbar : null}
          {shown ? (
            <div className="validation" data-testid="validation" aria-live="polite">
              {shown.checks.map((c) => (
                <span className="row" key={c.id} title={c.detail}>
                  <span className={c.ok ? 'ok' : c.blocking ? 'danger' : 'warn-text'}>{c.ok ? '✓' : c.blocking ? '✗' : '!'}</span> {c.label}
                </span>
              ))}
              {nextOk && quick ? (
                <span className="muted" data-testid="quick-estimate" title="A small neural network trained on simulated rooms; the full simulation is more precise.">
                  Quick estimate: last person out in about {fmtEst(quick.p95)} (likely {fmtEst(quick.p95Low)}–{fmtEst(quick.p95High)}){quick.outOfRange.length > 0 ? ' · outside the model’s training range, treat with caution' : ''}
                </span>
              ) : null}
              {!nextOk ? (
                <span className="muted">
                  {shown.checks.find((c) => c.blocking && !c.ok)?.detail}
                </span>
              ) : shown.checks.find((c) => !c.ok)?.detail ? (
                <span className="warn-text">{shown.checks.find((c) => !c.ok)?.detail}</span>
              ) : null}
              {mode === 'mark' && shown.warnings.length > 0 ? (
                <ul className="warnings" data-testid="warnings" style={{ flexBasis: '100%', margin: '2px 0 0', paddingLeft: 18 }}>
                  {shown.warnings.map((w) => (
                    <li key={w.id} className={w.level === 'severe' ? 'danger' : 'warn-text'}>{w.text}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {dialog}
    </div>
  );
}

const fmtEst = (s: number) => (s >= 120 ? `${(s / 60).toFixed(1)} min` : `${Math.round(s)} s`);
