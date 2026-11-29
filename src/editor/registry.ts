/**
 * EDIT-01. The tools of each step, in toolbar order. A new tool is one file implementing `EditorTool` plus a line here.
 * Tools that keep a half-finished drawing between taps are made fresh for each editor (`make`), so two editors never
 * share one.
 */
import { area } from './tools/area';
import { assembly, furnitureTool, nogo, room, stairs } from './tools/boxes';
import { doorTool } from './tools/doors';
import { erase, eraseMark, pan } from './tools/erase';
import { calibrateTool, measureTool } from './tools/measuring';
import { block, fire, hotspot } from './tools/points';
import { selectTool } from './tools/select';
import { notesTool } from './tools/notes';
import { pictureTool } from './tools/picture';
import { wallTool } from './tools/wall';
import type { EditorMode, EditorTool } from './types';

/** EDIT-20: one key per tool, unique within its layer */
const KEYS: Record<EditorMode, Partial<Record<EditorTool['id'], string>>> = {
  draw: { select: 'v', wall: 'w', room: 'r', door: 'd', furniture: 'f', stairs: 's', measure: 'm', notes: 'n', picture: 'p', erase: 'e', calibrate: 'c', pan: 'h' },
  mark: { exit: 'x', area: 'a', hotspot: 'p', fire: 'f', block: 'b', nogo: 'z', assembly: 'g', erase: 'e', select: 'v', pan: 'h' },
};

export function makeTools(mode: EditorMode): EditorTool[] {
  const tools = mode === 'draw'
    ? [selectTool(), wallTool(), room, doorTool(false), furnitureTool(), stairs, measureTool(), notesTool(), pictureTool(), erase, calibrateTool(), pan]
    : [doorTool(true), area, hotspot, fire, block, nogo, assembly, eraseMark, selectTool(), pan];
  return tools.map((t) => ({ ...t, key: KEYS[mode][t.id] }));
}
