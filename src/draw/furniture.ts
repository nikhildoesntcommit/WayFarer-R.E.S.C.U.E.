/**
 * EDIT-16. A library of furniture and fixtures, and the arrangement of many of them in the box the user drags: rows,
 * blocks separated by aisles, and staggered rows. Sizes are typical catalogue dimensions (ASSUMED, editable in the form).
 * Things people walk round become obstacles; things they can step over (low benches, pew kneelers are not modelled)
 * become slow floor instead.
 */
import type { WorldPoint, WorldPolygon } from '../types';
import { rectPoly } from './model';

export interface LibraryItem {
  id: string;
  label: string;
  shape: 'rect' | 'circle';
  /** size of one piece along the row and across it, m (for a circle, w is the diameter) */
  w: number;
  d: number;
  /** clear gap between pieces in a row, and between rows, m */
  gapX: number;
  gapY: number;
  /** seats in a row are one continuous fixed row (an auditorium): drawn and simulated as one strip per row and block */
  joined?: boolean;
  /** low enough to step over: slow floor, not an obstacle */
  stepOver?: boolean;
  /** what one piece holds, for the count shown (seats, beds) */
  holds?: string;
}

export const FURNITURE: LibraryItem[] = [
  { id: 'block', label: 'One block (as drawn)', shape: 'rect', w: 1.2, d: 0.6, gapX: 0.6, gapY: 0.9 },
  { id: 'desk', label: 'Desks', shape: 'rect', w: 1.2, d: 0.6, gapX: 0.6, gapY: 0.9, holds: 'desk' },
  { id: 'auditorium', label: 'Auditorium seats', shape: 'rect', w: 0.5, d: 0.5, gapX: 0, gapY: 0.4, joined: true, holds: 'seat' },
  { id: 'bench', label: 'Benches', shape: 'rect', w: 1.8, d: 0.4, gapX: 0.6, gapY: 0.8 },
  { id: 'pew', label: 'Pews', shape: 'rect', w: 3.0, d: 0.5, gapX: 0.9, gapY: 0.45 },
  { id: 'shelving', label: 'Shelving', shape: 'rect', w: 1.0, d: 0.45, gapX: 0, gapY: 1.2, joined: true },
  { id: 'counter', label: 'Counters', shape: 'rect', w: 2.0, d: 0.6, gapX: 1.0, gapY: 1.5 },
  { id: 'bed', label: 'Beds', shape: 'rect', w: 0.9, d: 2.0, gapX: 1.0, gapY: 1.2, holds: 'bed' },
  { id: 'round-table', label: 'Round tables', shape: 'circle', w: 1.5, d: 1.5, gapX: 1.2, gapY: 1.2, holds: 'table' },
  { id: 'turnstiles', label: 'Turnstile line', shape: 'rect', w: 0.2, d: 1.0, gapX: 0.6, gapY: 1.0 },
  { id: 'stage', label: 'Stage', shape: 'rect', w: 6, d: 4, gapX: 0, gapY: 0 },
  { id: 'barrier', label: 'Crowd barriers', shape: 'rect', w: 2.0, d: 0.1, gapX: 0.5, gapY: 1.5 },
  { id: 'mats', label: 'Floor mats or low benches (stepped over)', shape: 'rect', w: 1.2, d: 0.6, gapX: 0.3, gapY: 0.3, stepOver: true },
];

export interface Arrangement {
  item: LibraryItem;
  /** piece size actually used (the item's, or as edited) */
  w: number;
  d: number;
  /** blocks across the box, separated by aisles of `aisleM` */
  blocks: number;
  aisleM: number;
  /** rows and pieces per row in each block; absent = as many as fit */
  rows?: number;
  perRow?: number;
  /** every other row shifted by half a piece */
  stagger: boolean;
}

export interface Layout { pieces: WorldPolygon[]; rows: number; perRow: number; blocks: number; count: number; fits: boolean }

const circle = (c: WorldPoint, r: number): WorldPolygon => Array.from({ length: 16 }, (_, k) => ({ x: c.x + r * Math.cos((k * Math.PI) / 8), y: c.y + r * Math.sin((k * Math.PI) / 8) }));

/** Lay the arrangement out in the box from a to b, centred; rows run along x. */
export function arrange(a: WorldPoint, b: WorldPoint, o: Arrangement): Layout {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const W = Math.abs(b.x - a.x);
  const D = Math.abs(b.y - a.y);
  const { item } = o;
  if (item.id === 'block') return { pieces: [rectPoly(a, b)], rows: 1, perRow: 1, blocks: 1, count: 1, fits: W > 0.05 && D > 0.05 };
  const pitchX = o.w + item.gapX;
  const pitchY = o.d + item.gapY;
  const blocks = Math.max(1, Math.floor(o.blocks));
  const blockW = (W - (blocks - 1) * o.aisleM) / blocks;
  // staggered rows lose half a pitch of room
  const usable = o.stagger ? blockW - pitchX / 2 : blockW;
  const fitPerRow = Math.max(0, Math.floor((usable + item.gapX + 1e-9) / pitchX));
  const fitRows = Math.max(0, Math.floor((D + item.gapY + 1e-9) / pitchY));
  const perRow = o.perRow ?? fitPerRow;
  const rows = o.rows ?? fitRows;
  const fits = perRow >= 1 && rows >= 1 && perRow <= fitPerRow && rows <= fitRows;
  const pieces: WorldPolygon[] = [];
  if (fits) {
    const rowLen = perRow * pitchX - item.gapX + (o.stagger ? pitchX / 2 : 0);
    const totalW = blocks * rowLen + (blocks - 1) * o.aisleM;
    const totalD = rows * pitchY - item.gapY;
    const sx = x0 + (W - totalW) / 2;
    const sy = y0 + (D - totalD) / 2;
    for (let k = 0; k < blocks; k++) {
      const bx = sx + k * (rowLen + o.aisleM);
      for (let r = 0; r < rows; r++) {
        const y = sy + r * pitchY;
        const shift = o.stagger && r % 2 === 1 ? pitchX / 2 : 0;
        if (item.joined) {
          pieces.push(rectPoly({ x: bx + shift, y }, { x: bx + shift + perRow * pitchX - item.gapX, y: y + o.d }));
          continue;
        }
        for (let c = 0; c < perRow; c++) {
          const x = bx + shift + c * pitchX;
          pieces.push(item.shape === 'circle' ? circle({ x: x + o.w / 2, y: y + o.d / 2 }, o.w / 2) : rectPoly({ x, y }, { x: x + o.w, y: y + o.d }));
        }
      }
    }
  }
  return { pieces, rows, perRow, blocks, count: fits ? rows * perRow * blocks : 0, fits };
}
