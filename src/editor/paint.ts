/** Drawing aids the tools share: dashed outlines, handles, a line with its length, the pointer cross, the snap indicator. */
import type { Gfx } from '../components/PlanCanvas';
import type { SnapResult } from '../draw/model';
import { COLOURS, label as drawLabel, polyPath } from '../draw/render';
import type { WorldPoint, WorldPolygon } from '../types';
import { dist } from '../utils/geo';

export function dashed(g: Gfx, pts: WorldPolygon, close: boolean): void {
  polyPath(g, pts, close);
  g.ctx.setLineDash([4, 3]);
  g.ctx.strokeStyle = COLOURS.brass;
  g.ctx.lineWidth = 1.5;
  g.ctx.stroke();
  g.ctx.setLineDash([]);
}

export function handle(g: Gfx, p: WorldPoint, colour: string, r = 4): void {
  const s = g.w2s(p);
  g.ctx.fillStyle = COLOURS.paper;
  g.ctx.fillRect(s.x - r, s.y - r, 2 * r, 2 * r);
  g.ctx.strokeStyle = colour;
  g.ctx.lineWidth = 1.5;
  g.ctx.strokeRect(s.x - r, s.y - r, 2 * r, 2 * r);
}

/** A straight line from a to b with its length (and an angle, if given) written at its middle. */
export function measuredLine(g: Gfx, a: WorldPoint, b: WorldPoint, opts: { colour: string; width: number; alpha?: number; angleDeg?: number }): void {
  const sa = g.w2s(a);
  const sb = g.w2s(b);
  g.ctx.strokeStyle = opts.colour;
  g.ctx.globalAlpha = opts.alpha ?? 1;
  g.ctx.lineWidth = opts.width;
  g.ctx.beginPath();
  g.ctx.moveTo(sa.x, sa.y);
  g.ctx.lineTo(sb.x, sb.y);
  g.ctx.stroke();
  g.ctx.globalAlpha = 1;
  const ang = opts.angleDeg !== undefined ? ` · ${(((Math.round(opts.angleDeg) % 360) + 360) % 360)}°` : '';
  drawLabel(g, `${dist(a, b).toFixed(2)} m${ang}`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, { dy: -12, colour: opts.colour === COLOURS.ink ? undefined : opts.colour });
}

export function crosshair(g: Gfx, p: WorldPoint): void {
  const s = g.w2s(p);
  g.ctx.strokeStyle = COLOURS.inkFaint;
  g.ctx.lineWidth = 1;
  g.ctx.beginPath();
  g.ctx.moveTo(s.x - 5, s.y);
  g.ctx.lineTo(s.x + 5, s.y);
  g.ctx.moveTo(s.x, s.y - 5);
  g.ctx.lineTo(s.x, s.y + 5);
  g.ctx.stroke();
}

/** Guide lines and a mark for what the point snapped to: a square on a corner, a triangle on a wall's middle, a circle on a wall. */
export function snapIndicator(g: Gfx, sn: SnapResult): void {
  const { ctx } = g;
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
  const s = g.w2s(sn.p);
  ctx.strokeStyle = COLOURS.brass;
  ctx.lineWidth = 2;
  ctx.beginPath();
  switch (sn.kind) {
    case 'vertex': ctx.rect(s.x - 6, s.y - 6, 12, 12); break;
    case 'midpoint': ctx.moveTo(s.x, s.y - 7); ctx.lineTo(s.x + 7, s.y + 6); ctx.lineTo(s.x - 7, s.y + 6); ctx.closePath(); break;
    case 'intersection': ctx.moveTo(s.x - 7, s.y - 7); ctx.lineTo(s.x + 7, s.y + 7); ctx.moveTo(s.x + 7, s.y - 7); ctx.lineTo(s.x - 7, s.y + 7); break;
    case 'perpendicular': ctx.moveTo(s.x - 8, s.y - 8); ctx.lineTo(s.x - 8, s.y + 8); ctx.lineTo(s.x + 8, s.y + 8); ctx.moveTo(s.x - 8, s.y + 1); ctx.lineTo(s.x - 1, s.y + 1); ctx.lineTo(s.x - 1, s.y + 8); break;
    case 'parallel': ctx.moveTo(s.x - 8, s.y + 6); ctx.lineTo(s.x - 2, s.y - 6); ctx.moveTo(s.x + 2, s.y + 6); ctx.lineTo(s.x + 8, s.y - 6); break;
    case 'wall': case 'extension': case 'picture': ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); break;
    default: break;
  }
  ctx.stroke();
  if (sn.equalLength !== undefined) drawLabel(g, `= ${sn.equalLength.toFixed(2)} m`, sn.p, { dy: 14, colour: COLOURS.brass });
}
