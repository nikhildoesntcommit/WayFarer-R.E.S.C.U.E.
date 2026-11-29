/**
 * EDIT-01. The tools of each step, in toolbar order. A new tool is one file implementing `EditorTool` plus a line here.
 * Tools that keep a half-finished drawing between taps are made fresh for each editor (`make`), so two editors never
 * share one.
 */
import { area } from './tools/area';
import { assembly, furniture, nogo, room, stairs } from './tools/boxes';
import { doorTool } from './tools/doors';
import { erase, eraseMark, pan } from './tools/erase';
import { calibrateTool, measureTool } from './tools/measuring';
import { block, fire, hotspot } from './tools/points';
import { selectTool } from './tools/select';
import { wallTool } from './tools/wall';
import type { EditorMode, EditorTool } from './types';

export function makeTools(mode: EditorMode): EditorTool[] {
  if (mode === 'draw') return [selectTool(), wallTool(), room, doorTool(false), furniture, stairs, measureTool(), erase, calibrateTool(), pan];
  return [doorTool(true), area, hotspot, fire, block, nogo, assembly, eraseMark, selectTool(), pan];
}
