/**
 * EDIT-01. The plan editor is a shell (canvas, selection, history, snapping, inspector) and a set of tools. A tool is one
 * file that implements `EditorTool` and has an entry in `registry.ts`; it reaches the plan and the shell only through
 * `EditorCtx`.
 */
import type { ReactNode } from 'react';
import type { Gfx } from '../components/PlanCanvas';
import type { SnapResult } from '../draw/model';
import type { Validation } from '../marking/validation';
import type { Hazard, Plan, WorldPoint, WorldPolygon } from '../types';

export type EditorMode = 'draw' | 'mark';
export type ToolId = 'wall' | 'room' | 'door' | 'furniture' | 'stairs' | 'measure' | 'notes' | 'picture' | 'erase' | 'calibrate' | 'pan' | 'exit' | 'area' | 'hotspot' | 'fire' | 'block' | 'nogo' | 'assembly' | 'select';
export type HazardKind = Hazard['kind'];
export type AreaShape = 'rect' | 'poly' | 'room';

/** What the inspector is showing. */
export type Dlg =
  | { k: 'door'; segmentId: string; at: WorldPoint; exit: boolean }
  | { k: 'doorEdit'; id: string }
  | { k: 'areaNew'; poly: WorldPolygon; areaM2: number; label?: string; people?: number }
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

/** How a tool wants the pointer snapped: to walls (corners, middles, angles, grid), to the grid only, or not at all. */
export type SnapKind = 'wall' | 'grid' | 'none';

/** Everything a tool may use. Functions read the current state when called, so a tool never holds a stale plan. */
export interface EditorCtx {
  mode: EditorMode;
  plan: () => Plan | null;
  /** pixels per metre at the last paint */
  scale: () => number;
  /** apply an edit as a named command in the history ("Move wall"); `key` joins quick repeats on the same thing (EDIT-03) */
  edit: (fn: (p: Plan) => Plan, label: string, key?: string) => void;
  /** replace the plan (no history entry); `pushUndo` records one by hand */
  setPlan: (p: Plan) => void;
  patchPlan: (fn: (p: Plan) => Plan) => void;
  pushUndo: (p: Plan, label: string) => void;
  /** drop the last history entry (an edit that was refused after it began) */
  popUndo: () => void;
  say: (message: string) => void;
  open: (d: Dlg) => void;
  redraw: () => void;
  /** re-render the editor's controls (a tool changed a mode it shows in its bar) */
  refresh: () => void;
  /** wall snapping from an optional start point (draw/model.ts `snapPoint`); records the snap for its on-canvas indicator */
  wallSnap: (p: WorldPoint, from?: WorldPoint | null, ignorePoint?: WorldPoint | null, ignore?: Set<string>) => WorldPoint;
  gridSnap: (p: WorldPoint) => WorldPoint;
  gridStep: () => number;
  setSnap: (r: SnapResult | null) => void;
  snapResult: () => SnapResult | null;
  /** the one selected object, when exactly one is selected */
  selectedId: () => string | null;
  select: (id: string | null) => void;
  /** EDIT-10: everything selected */
  selectedIds: () => string[];
  setSelection: (ids: string[]) => void;
  /** the selected wall's length field */
  setLength: (text: string) => void;
  areaShape: () => AreaShape;
  setAreaShape: (s: AreaShape) => void;
  /** show a plan while a drag is in progress: cheap geometry, no history; the release commits it */
  preview: (p: Plan) => void;
  /** the polygon being drawn by the Area tool */
  poly: () => WorldPolygon;
  setPoly: (fn: (p: WorldPolygon) => WorldPolygon) => void;
  /** check a drawn outline, then ask for its people */
  submitArea: (pts: WorldPolygon, areaM2?: number, at?: WorldPoint) => void;
  lastValidation: () => Validation | null;
  /** remove whatever has this id, as the Delete key does */
  removeById: (id: string) => void;
}

/** A pointer event as a tool sees it: the raw point and, for presses, where the press began (snapped as the tool asked). */
export interface ToolPointer {
  w: WorldPoint;
  start: WorldPoint | null;
  /** pointer tolerance for picking things, in metres at the current zoom */
  tol: number;
  /** Shift held: add to or take from the selection */
  shift?: boolean;
}

export interface EditorTool {
  id: ToolId;
  /** label on the tool button */
  text: string;
  /** EDIT-20: the single key that picks this tool (shown on its button and in the shortcut sheet) */
  key?: string;
  hint: (ctx: EditorCtx) => string;
  snap?: SnapKind;
  cursor?: string;
  /** a press (after the shell has recorded where it began) */
  down?: (ctx: EditorCtx, e: ToolPointer) => void;
  /** pointer movement; return true if the tool handled it entirely (the shell then does not track the hover point) */
  move?: (ctx: EditorCtx, e: ToolPointer) => boolean | void;
  up?: (ctx: EditorCtx, e: ToolPointer) => void;
  /** a second finger arrived: abandon the gesture */
  cancel?: (ctx: EditorCtx) => void;
  /** forget any half-finished drawing (Escape, tool change, undo) */
  reset?: () => void;
  /** where the pointer snaps while moving and when released; by default as `snap` says */
  snapAt?: (ctx: EditorCtx, w: WorldPoint, start: WorldPoint | null) => WorldPoint;
  /** what the tool draws over the plan: the thing being made, its handles */
  paint?: (ctx: EditorCtx, g: Gfx, hover: WorldPoint | null, start: WorldPoint | null) => void;
  /** whether the snap indicator is shown for this tool right now */
  showsSnap?: (ctx: EditorCtx) => boolean;
  /** extra controls under the canvas while the tool is active */
  bar?: (ctx: EditorCtx) => ReactNode;
}
