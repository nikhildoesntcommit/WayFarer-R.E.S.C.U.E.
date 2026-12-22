import { thicknessOf, wallPolygons } from './walls';
import type { Gfx } from '../components/PlanCanvas';
import type { Door, Plan, Underlay, WorldPoint, WorldPolygon } from '../types';
import { polygonCentroid } from '../utils/geo';
import { exitLabels } from '../ai/rules';

import { COLOURS, rgba } from '../theme';

/** A hazard's name, with its start only when it starts after the alarm. */
const after = (what: string, t: number) => (t > 0 ? `${what} from ${t} s` : what);

export { COLOURS, rgba };

export const MONO = "'IBM Plex Mono', ui-monospace, monospace";
export const SANS = "'IBM Plex Sans', system-ui, sans-serif";

export interface RenderOpts {
  grid?: boolean;
  clusters?: boolean;
  hazards?: boolean;
  /** id of a highlighted element (zone, door or hazard) */
  selectedId?: string | null;
  /** draw door/exit labels */
  labels?: boolean;
  /** fainter geometry, for use under a heatmap */
  faint?: boolean;
  /** write each wall's length beside it */
  dimensions?: boolean;
  /** show the traced picture under the plan */
  underlay?: boolean;
}

const underlayCache = new Map<string, HTMLImageElement>();
export function underlayImage(dataUrl: string, onLoad?: () => void): HTMLImageElement | null {
  if (typeof Image === 'undefined') return null;
  let img = underlayCache.get(dataUrl);
  if (!img) {
    if (underlayCache.size > 3) underlayCache.clear();
    img = new Image();
    if (onLoad) img.onload = onLoad;
    img.src = dataUrl;
    underlayCache.set(dataUrl, img);
  }
  return img.complete && img.naturalWidth > 0 ? img : null;
}
let underlayRedraw: (() => void) | undefined;
/** The editor registers its redraw so a freshly loaded picture appears without waiting for the next pointer move. */
export function onUnderlayLoaded(fn: (() => void) | undefined): void {
  underlayRedraw = fn;
}

export function polyPath(g: Gfx, poly: WorldPolygon, close = true): void {
  const { ctx } = g;
  ctx.beginPath();
  poly.forEach((p, i) => {
    const s = g.w2s(p);
    if (i === 0) ctx.moveTo(s.x, s.y);
    else ctx.lineTo(s.x, s.y);
  });
  if (close) ctx.closePath();
}

const NICE_STEPS_M = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];

function drawGrid(g: Gfx): void {
  const { ctx } = g;
  // the finest grid whose lines are still at least 14 px apart: 1 m for a room, 100 m for a campus
  const step = NICE_STEPS_M.find((n) => n * g.scale >= 14) ?? 1000;
  const tl = g.s2w(0, 0);
  const br = g.s2w(g.width, g.height);
  const major = step * 5;
  ctx.lineWidth = 1;
  for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
    const s = g.w2s({ x, y: 0 });
    ctx.strokeStyle = Math.abs(x % major) < 1e-6 ? rgba(COLOURS.inkFaint, 0.3) : rgba(COLOURS.rule, 0.55);
    ctx.beginPath();
    ctx.moveTo(Math.round(s.x) + 0.5, 0);
    ctx.lineTo(Math.round(s.x) + 0.5, g.height);
    ctx.stroke();
  }
  for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
    const s = g.w2s({ x: 0, y });
    ctx.strokeStyle = Math.abs(y % major) < 1e-6 ? rgba(COLOURS.inkFaint, 0.3) : rgba(COLOURS.rule, 0.55);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(s.y) + 0.5);
    ctx.lineTo(g.width, Math.round(s.y) + 0.5);
    ctx.stroke();
  }
}

export function hatch(g: Gfx, poly: WorldPolygon, colour: string): void {
  const { ctx } = g;
  ctx.save();
  polyPath(g, poly);
  ctx.clip();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1;
  const pts = poly.map((p) => g.w2s(p));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  for (let d = x0 - (y1 - y0); d < x1; d += 8) {
    ctx.beginPath();
    ctx.moveTo(d, y1);
    ctx.lineTo(d + (y1 - y0), y0);
    ctx.stroke();
  }
  ctx.restore();
}

export function label(g: Gfx, text: string, at: WorldPoint, opts: { colour?: string; size?: number; font?: string; dy?: number; bg?: boolean } = {}): void {
  const { ctx } = g;
  const s = g.w2s(at);
  ctx.font = `${opts.size ?? 11}px ${opts.font ?? MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const y = s.y + (opts.dy ?? 0);
  if (opts.bg !== false) {
    const w = ctx.measureText(text).width + 6;
    ctx.fillStyle = rgba(COLOURS.paper, 0.85);
    ctx.fillRect(s.x - w / 2, y - 8, w, 16);
  }
  ctx.fillStyle = opts.colour ?? COLOURS.ink;
  ctx.fillText(text, s.x, y);
}

/**
 * Labels that keep clear of each other: each is tried at its places in turn (in screen pixels) and left out when every one
 * of them is taken. `blocked` can rule a place out for another reason (a wall runs through it).
 */
export function labelSpace(g: Gfx, blocked?: (x0: number, y0: number, x1: number, y1: number) => boolean) {
  const taken: [number, number, number, number][] = [];
  const box = (text: string, size: number, x: number, y: number): [number, number, number, number] => {
    g.ctx.font = `${size}px ${MONO}`;
    const w = g.ctx.measureText(text).width / 2 + 4;
    return [x - w, y - size / 2 - 3, x + w, y + size / 2 + 3];
  };
  const free = (b: [number, number, number, number]) => !taken.some((t) => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]);
  return {
    /** keep this place for a label drawn elsewhere */
    hold(text: string, size: number, at: { x: number; y: number }) { taken.push(box(text, size, at.x, at.y)); },
    put(text: string, places: { x: number; y: number }[], opts: { colour?: string; size?: number; bg?: boolean } = {}): boolean {
      for (const p of places) {
        const b = box(text, opts.size ?? 11, p.x, p.y);
        if (!free(b) || blocked?.(...b)) continue;
        taken.push(b);
        label(g, text, g.s2w(p.x, p.y), opts);
        return true;
      }
      return false;
    },
  };
}

/** The plan itself: perimeter, thick walls, doors/exits, zones, hazards. Pure drawing, no interaction state. */
export function renderPlan(g: Gfx, plan: Plan | null, o: RenderOpts = {}): void {
  const { ctx } = g;
  ctx.fillStyle = COLOURS.paper;
  ctx.fillRect(0, 0, g.width, g.height);
  if (o.grid !== false) drawGrid(g);
  if (!plan) return;
  const faint = o.faint ? 0.55 : 1;

  // building footprint
  if (plan.buildingPerimeterWorld.length >= 3) {
    polyPath(g, plan.buildingPerimeterWorld);
    ctx.fillStyle = rgba(COLOURS.paperEdge, plan.underlay && o.underlay !== false ? 0.25 : 0.55);
    ctx.fill();
  }

  // pictures being traced (EDIT-18: several, each turned and cropped as set)
  if (o.underlay !== false) for (const u of allUnderlays(plan)) drawUnderlay(g, u);

  // stairs, ramps and other slow floor
  for (const z of plan.zones ?? []) {
    if (z.polygonWorld.length < 3) continue;
    const sel = o.selectedId === z.id;
    hatch(g, z.polygonWorld, rgba(COLOURS.inkSoft, 0.35));
    polyPath(g, z.polygonWorld);
    ctx.lineWidth = sel ? 2.5 : 1;
    ctx.strokeStyle = COLOURS.inkSoft;
    ctx.stroke();
    // along its upper edge: the middle is where the people area on it has its name
    if (o.labels !== false) label(g, `${z.label} ×${z.speedFactor.toFixed(2)}`, { x: polygonCentroid(z.polygonWorld).x, y: Math.max(...z.polygonWorld.map((p) => p.y)) }, { colour: COLOURS.inkSoft, size: 10, dy: 9 });
  }

  // ENG-10: assembly areas outside the building
  for (const a of plan.assemblyAreas ?? []) {
    if (a.polygonWorld.length < 3) continue;
    polyPath(g, a.polygonWorld);
    ctx.fillStyle = rgba(COLOURS.olive, 0.12);
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = o.selectedId === a.id ? 2.5 : 1.5;
    ctx.strokeStyle = COLOURS.olive;
    ctx.stroke();
    ctx.setLineDash([]);
    if (o.labels !== false) label(g, `${a.label}${a.capacity !== undefined ? ` (${a.capacity})` : ''}`, polygonCentroid(a.polygonWorld), { colour: COLOURS.olive, size: 11 });
  }

  // walls
  ctx.globalAlpha = faint;
  ctx.fillStyle = COLOURS.ink;
  // EDIT-11: drawn with mitred corners and each wall's kind; a plan without wall centre-lines (an old scan) as stored
  const segs = plan.wallSegments ?? [];
  const shapes = segs.length ? wallPolygons(segs) : plan.wallsWorld;
  shapes.forEach((w, k) => {
    const kind = segs[k]?.kind ?? 'solid';
    polyPath(g, w);
    if (kind === 'solid') { ctx.fillStyle = COLOURS.ink; ctx.fill(); return; }
    // the other kinds: a pale fill and a pattern that says what they are, still clearly a barrier to walking
    ctx.fillStyle = rgba(COLOURS.ink, kind === 'glazed' ? 0.18 : 0.35);
    ctx.fill();
    ctx.strokeStyle = COLOURS.ink;
    ctx.lineWidth = 1;
    ctx.setLineDash(kind === 'fence' ? [2, 3] : kind === 'partition' ? [6, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
    if (kind === 'barrier') hatch(g, w, rgba(COLOURS.ink, 0.6));
  });
  ctx.globalAlpha = 1;
  // obstacles (camera scans never produce any, imported plans may)
  plan.obstaclesWorld.forEach((o2, k) => {
    if (o2.length < 3) return;
    const sel = o.selectedId === `obstacle-${k}`;
    polyPath(g, o2);
    ctx.fillStyle = rgba(COLOURS.inkSoft, faint * (sel ? 0.95 : 0.7));
    ctx.fill();
    if (sel) { ctx.strokeStyle = COLOURS.brass; ctx.lineWidth = 2; ctx.stroke(); }
    const name = plan.obstacleLabels?.[k];
    const wide = Math.max(...o2.map((p) => p.x)) - Math.min(...o2.map((p) => p.x));
    // a name wider than the thing itself (a chair) is left out: it would be cut or run over what is beside it
    if (name && o.labels !== false && g.scale > 22 && name.length * 5.4 + 2 <= wide * g.scale) label(g, name, polygonCentroid(o2), { colour: COLOURS.paper, size: 9, bg: false });
  });

  // wall lengths
  if (o.dimensions && g.scale > 9) {
    const walls = (plan.wallSegments ?? []).map((sg) => ({ a: g.w2s(sg.a), b: g.w2s(sg.b), len: Math.hypot(sg.b.x - sg.a.x, sg.b.y - sg.a.y) }));
    // a length is written beside its wall, on whichever side has room: never on a wall, nor on another length
    const onWall = (x0: number, y0: number, x1: number, y1: number): boolean => walls.length <= 400 && walls.some(({ a, b }) => {
      let t0 = 0, t1 = 1;
      for (const [p, d, lo, hi] of [[a.x, b.x - a.x, x0, x1], [a.y, b.y - a.y, y0, y1]] as const) {
        if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
        const u = (lo - p) / d, v = (hi - p) / d;
        t0 = Math.max(t0, Math.min(u, v));
        t1 = Math.min(t1, Math.max(u, v));
      }
      return t0 <= t1;
    });
    const space = labelSpace(g, onWall);
    const done = new Set<string>(); // two rooms that share a wall may each have drawn it
    for (const { a, b, len } of [...walls].sort((p, q) => q.len - p.len)) {
      const px = len * g.scale;
      const same = [a, b].map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).sort().join(' ');
      if (px < 46 || done.has(same)) continue;
      done.add(same);
      const text = len.toFixed(2);
      ctx.font = `10px ${MONO}`;
      const nx = (a.y - b.y) / px, ny = (b.x - a.x) / px;
      const off = Math.max(3, 0.1 * g.scale) + Math.abs(nx) * (ctx.measureText(text).width / 2 + 5) + Math.abs(ny) * 9;
      const at = (f: number, side: number) => ({ x: a.x + (b.x - a.x) * f + side * nx * off, y: a.y + (b.y - a.y) * f + side * ny * off });
      space.put(text, [0.5, 0.35, 0.65].flatMap((f) => [at(f, -1), at(f, 1)]), { colour: COLOURS.inkSoft, size: 10, bg: false });
    }
  }
  if (o.selectedId) {
    const sg = (plan.wallSegments ?? []).find((w) => w.id === o.selectedId);
    if (sg) {
      const a = g.w2s(sg.a);
      const b = g.w2s(sg.b);
      ctx.strokeStyle = COLOURS.brass;
      ctx.lineWidth = Math.max(3, 0.2 * g.scale);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  // zones
  if (o.clusters !== false) {
    for (const c of plan.clusters) {
      if (c.polygonWorld.length < 3) continue;
      const sel = o.selectedId === c.id;
      polyPath(g, c.polygonWorld);
      ctx.fillStyle = sel ? rgba(COLOURS.brass, 0.3) : rgba(COLOURS.brass, 0.14);
      ctx.fill();
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeStyle = COLOURS.brass;
      ctx.stroke();
      ctx.setLineDash([]);
      const ctr = polygonCentroid(c.polygonWorld);
      // as much as fits across the area, so that neighbouring areas do not write over each other
      const xs = c.polygonWorld.map((q) => g.w2s(q).x);
      const across = Math.max(...xs) - Math.min(...xs);
      ctx.font = `11px ${MONO}`;
      const texts = [`${c.label}: ${c.people}`, `${c.people} people`, `${c.people}`];
      label(g, texts.find((t) => ctx.measureText(t).width + 8 <= across) ?? texts[2]!, ctr, { colour: COLOURS.inkSoft });
    }
  }

  // hotspots: a dashed catchment ring, a solid centre, a label
  if (o.clusters !== false) {
    for (const h of plan.hotspots ?? []) {
      const sel = o.selectedId === h.id;
      const s = g.w2s(h.at);
      const r = Math.max(6, h.radiusM * g.scale);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
      ctx.fillStyle = sel ? rgba(COLOURS.brass, 0.3) : rgba(COLOURS.brass, 0.14);
      ctx.fill();
      ctx.setLineDash([5, 3]);
      ctx.lineWidth = sel ? 2 : 1;
      ctx.strokeStyle = COLOURS.brass;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = COLOURS.brass;
      ctx.fill();
      label(g, `${h.label}: ${h.people}`, h.at, { colour: COLOURS.inkSoft, dy: -(r + 12) });
    }
  }

  // hazards
  if (o.hazards !== false) {
    for (const h of plan.hazards) {
      const sel = o.selectedId === h.id;
      if (h.kind === 'no_go_zone' && h.polygonWorld && h.polygonWorld.length >= 3) {
        hatch(g, h.polygonWorld, rgba(COLOURS.vermillion, 0.55));
        polyPath(g, h.polygonWorld);
        ctx.lineWidth = sel ? 2 : 1;
        ctx.strokeStyle = COLOURS.vermillion;
        ctx.stroke();
        const what = h.effect === 'closed' ? 'Closed' : h.effect === 'slow' ? `Slow ×${(h.speedFactor ?? 0.5).toFixed(1)}` : (h.lethalAfterS ?? 0) > 0 ? `Deadly after ${h.lethalAfterS}s` : 'Deadly';
        label(g, after(what, h.activeAtSeconds), polygonCentroid(h.polygonWorld), { colour: COLOURS.vermillion });
      } else if (h.kind === 'fire_origin' && h.polygonWorld && h.polygonWorld[0]) {
        const s = g.w2s(h.polygonWorld[0]);
        ctx.strokeStyle = COLOURS.vermillion;
        ctx.lineWidth = sel ? 3 : 2;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 9, 0, Math.PI * 2);
        ctx.moveTo(s.x - 6, s.y - 6);
        ctx.lineTo(s.x + 6, s.y + 6);
        ctx.moveTo(s.x + 6, s.y - 6);
        ctx.lineTo(s.x - 6, s.y + 6);
        ctx.stroke();
        label(g, after('Fire', h.activeAtSeconds), h.polygonWorld[0], { colour: COLOURS.vermillion, dy: 20 });
      } else if (h.kind === 'blocked_exit') {
        const d = plan.doors.find((x) => x.id === h.doorId);
        if (!d) continue;
        const a = g.w2s(d.startWorld);
        const b = g.w2s(d.endWorld);
        ctx.strokeStyle = COLOURS.vermillion;
        ctx.lineWidth = sel ? 4 : 3;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
        label(g, after('Blocked', h.activeAtSeconds), mid, { colour: COLOURS.vermillion, dy: -16 });
      }
    }
  }

  // windows (EDIT-14): a thin double line across the wall, not an opening people can use
  for (const win of plan.windows ?? []) {
    const a = g.w2s(win.startWorld);
    const b = g.w2s(win.endWorld);
    const t = thicknessOf((plan.wallSegments ?? []).find((s) => s.id === win.wallId) ?? {}) * g.scale;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (-(b.y - a.y) / len) * t * 0.25;
    const ny = ((b.x - a.x) / len) * t * 0.25;
    ctx.strokeStyle = COLOURS.paper;
    ctx.lineWidth = Math.max(3, t * 0.9);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = o.selectedId === win.id ? COLOURS.brass : COLOURS.inkSoft;
    ctx.lineWidth = o.selectedId === win.id ? 2 : 1;
    for (const k of [-1, 0, 1]) { ctx.beginPath(); ctx.moveTo(a.x + nx * k, a.y + ny * k); ctx.lineTo(b.x + nx * k, b.y + ny * k); ctx.stroke(); }
  }

  // doors / exits: the opening through the wall, then the door as its kind is drawn on plans (EDIT-14)
  const names = exitLabels(plan);
  for (const d of plan.doors) {
    const a = g.w2s(d.startWorld);
    const b = g.w2s(d.endWorld);
    const sel = o.selectedId === d.id;
    const wallT = thicknessOf((plan.wallSegments ?? []).find((s) => s.id === d.wallId) ?? {});
    ctx.lineCap = 'butt';
    ctx.strokeStyle = COLOURS.paper;
    ctx.lineWidth = Math.max(4, (wallT + 0.06) * g.scale);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    const colour = d.isExit ? COLOURS.brass : COLOURS.inkSoft;
    ctx.strokeStyle = colour;
    ctx.lineWidth = d.isExit ? (sel ? 5 : 3) : sel ? 3 : 1.5;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    drawDoorKind(g, d, colour);
    if (o.labels !== false && d.isExit) {
      const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
      label(g, names[d.id] ?? 'Exit', mid, { colour: COLOURS.brass, size: 11, dy: 16, font: SANS });
    }
  }
  drawAnnotations(g, plan, o.selectedId);
}

/** Every picture of the plan, the main one first. */
export const allUnderlays = (plan: Pick<Plan, 'underlay' | 'moreUnderlays'>): Underlay[] => [...(plan.underlay ? [plan.underlay] : []), ...(plan.moreUnderlays ?? [])];

/** A picture placed by its lower-left corner and size in metres, turned about its centre, the cropped part only. */
function drawUnderlay(g: Gfx, u: Underlay): void {
  const img = underlayImage(u.dataUrl, () => underlayRedraw?.());
  if (!img) return;
  const { ctx } = g;
  const c = u.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const sx = c.left * iw;
  const sy = c.top * ih;
  const sw = Math.max(1, (1 - c.left - c.right) * iw);
  const sh = Math.max(1, (1 - c.top - c.bottom) * ih);
  const centre = g.w2s({ x: u.x + u.widthM / 2, y: u.y + u.heightM / 2 });
  const w = u.widthM * g.scale;
  const h = u.heightM * g.scale;
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0.05, u.opacity));
  ctx.translate(centre.x, centre.y);
  ctx.rotate((-(u.rotationDeg ?? 0) * Math.PI) / 180); // anticlockwise on the plan is clockwise on a screen whose y points down
  // the cropped part occupies the same share of the placed rectangle as it does of the picture
  ctx.drawImage(img, sx, sy, sw, sh, -w / 2 + c.left * w, -h / 2 + c.top * h, w * (1 - c.left - c.right), h * (1 - c.top - c.bottom));
  ctx.restore();
}

/** EDIT-17: the notes on a drawing, in the plan's metres; the north arrow sits in the top right corner of the view. */
function drawAnnotations(g: Gfx, plan: Plan, selectedId: string | null | undefined): void {
  const { ctx } = g;
  for (const n of plan.annotations ?? []) {
    const sel = selectedId === n.id;
    const colour = sel ? COLOURS.brass : COLOURS.ink;
    ctx.strokeStyle = colour;
    ctx.fillStyle = colour;
    ctx.lineWidth = sel ? 2 : 1.2;
    if (n.kind === 'text') { label(g, n.text ?? '', n.a, { colour, size: 13, font: SANS }); continue; }
    if (n.kind === 'title') {
      const p = g.w2s(n.a);
      const lines = [n.text || plan.name, `Updated ${new Date(plan.updatedAt).toISOString().slice(0, 10)}`, 'Drawn with WayFarer R.E.S.C.U.E.'];
      ctx.font = `600 13px ${SANS}`;
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 24;
      const h = 16 * lines.length + 10;
      ctx.fillStyle = COLOURS.paper;
      ctx.fillRect(p.x, p.y, w, h);
      ctx.strokeRect(p.x, p.y, w, h);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      lines.forEach((l, k) => { ctx.fillStyle = k === 0 ? colour : COLOURS.inkSoft; ctx.font = `${k === 0 ? 600 : 400} ${k === 0 ? 13 : 11}px ${SANS}`; ctx.fillText(l, p.x + 8, p.y + 18 + 16 * k); });
      continue;
    }
    if (!n.b) continue;
    const a = g.w2s(n.a);
    const b = g.w2s(n.b);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    if (n.kind === 'arrow') {
      ctx.beginPath();
      ctx.moveTo(b.x, b.y); ctx.lineTo(b.x - ux * 10 - uy * 5, b.y - uy * 10 + ux * 5); ctx.lineTo(b.x - ux * 10 + uy * 5, b.y - uy * 10 - ux * 5); ctx.closePath(); ctx.fill();
      if (n.text) label(g, n.text, n.a, { colour, size: 12, dy: -10, font: SANS });
    } else {
      // a dimension line: ticks at both ends, the length written at the middle
      for (const q of [a, b]) { ctx.beginPath(); ctx.moveTo(q.x - uy * 7 - ux * 4, q.y + ux * 7 - uy * 4); ctx.lineTo(q.x + uy * 7 + ux * 4, q.y - ux * 7 + uy * 4); ctx.stroke(); }
      const m = Math.hypot(n.b.x - n.a.x, n.b.y - n.a.y);
      label(g, n.text || `${m.toFixed(2)} m`, { x: (n.a.x + n.b.x) / 2, y: (n.a.y + n.b.y) / 2 }, { colour, size: 11, dy: -10 });
    }
  }
  if (plan.northDeg !== undefined) {
    const c = { x: 34, y: 40 }; // top left: clear of the zoom buttons (top right) and the scale bar (bottom left)
    const r = (-plan.northDeg * Math.PI) / 180;
    const tip = { x: c.x + Math.sin(-r) * 18, y: c.y - Math.cos(-r) * 18 };
    const tail = { x: c.x - Math.sin(-r) * 14, y: c.y + Math.cos(-r) * 14 };
    ctx.strokeStyle = COLOURS.ink;
    ctx.fillStyle = COLOURS.ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(tail.x, tail.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    ctx.beginPath(); ctx.arc(tip.x, tip.y, 4, 0, Math.PI * 2); ctx.fill();
    ctx.font = `700 12px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('N', tip.x + (tip.x - c.x) * 0.5 - 4, tip.y + (tip.y - c.y) * 0.5 + 4);
  }
}

/**
 * A door's kind as architects draw it: a hinged door (or a gate) as its leaf open at a right angle with the arc it
 * sweeps, on the side it swings into; a double door as two leaves; a sliding door as its leaf beside the opening; a
 * revolving door as a circle with its wings; a turnstile as a cross; a roller shutter as a dashed line. A plain opening
 * is only the gap.
 */
function drawDoorKind(g: Gfx, d: Door, colour: string): void {
  const kind = d.doorType ?? 'opening';
  if (kind === 'opening') return;
  const { ctx } = g;
  const a = d.startWorld;
  const b = d.endWorld;
  const w = Math.hypot(b.x - a.x, b.y - a.y);
  if (w < 1e-6) return;
  const u = { x: (b.x - a.x) / w, y: (b.y - a.y) / w };
  // the side the leaf swings into: left of start -> end unless set to the right
  const side = d.swing === 'right' ? -1 : 1;
  const n = { x: -u.y * side, y: u.x * side };
  ctx.save();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.2;
  const leaf = (hinge: WorldPoint, along: WorldPoint, len: number) => {
    const tip = { x: hinge.x + n.x * len, y: hinge.y + n.y * len };
    const h = g.w2s(hinge);
    const t = g.w2s(tip);
    ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(t.x, t.y); ctx.stroke();
    // the arc the leaf's tip sweeps, from the closed position to the open one
    const closed = g.w2s({ x: hinge.x + along.x * len, y: hinge.y + along.y * len });
    const r = len * g.scale;
    const a0 = Math.atan2(closed.y - h.y, closed.x - h.x);
    const a1 = Math.atan2(t.y - h.y, t.x - h.x);
    let sweep = a1 - a0;
    while (sweep > Math.PI) sweep -= 2 * Math.PI;
    while (sweep < -Math.PI) sweep += 2 * Math.PI;
    ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.arc(h.x, h.y, r, a0, a1, sweep < 0); ctx.stroke();
    ctx.setLineDash([]);
  };
  if (kind === 'hinged' || kind === 'gate') {
    if ((d.leaves ?? 1) === 2) { leaf(a, u, w / 2); leaf(b, { x: -u.x, y: -u.y }, w / 2); } else leaf(a, u, w);
  } else if (kind === 'double') {
    leaf(a, u, w / 2); leaf(b, { x: -u.x, y: -u.y }, w / 2);
  } else if (kind === 'sliding') {
    const off = 0.18;
    const p = g.w2s({ x: a.x + n.x * off, y: a.y + n.y * off });
    const q = g.w2s({ x: b.x + n.x * off - u.x * w * 0.1, y: b.y + n.y * off - u.y * w * 0.1 });
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
  } else if (kind === 'revolving') {
    const c = g.w2s({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const r = (w / 2) * g.scale;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.stroke();
    for (const k of [0, 1]) { const ang = Math.PI / 4 + (k * Math.PI) / 2; ctx.beginPath(); ctx.moveTo(c.x - Math.cos(ang) * r, c.y - Math.sin(ang) * r); ctx.lineTo(c.x + Math.cos(ang) * r, c.y + Math.sin(ang) * r); ctx.stroke(); }
  } else if (kind === 'turnstile') {
    const c = g.w2s({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const r = Math.min(10, (w / 3) * g.scale);
    ctx.beginPath(); ctx.moveTo(c.x - r, c.y - r); ctx.lineTo(c.x + r, c.y + r); ctx.moveTo(c.x + r, c.y - r); ctx.lineTo(c.x - r, c.y + r); ctx.stroke();
  } else if (kind === 'roller-shutter') {
    const p = g.w2s({ x: a.x + n.x * 0.12, y: a.y + n.y * 0.12 });
    const q = g.w2s({ x: b.x + n.x * 0.12, y: b.y + n.y * 0.12 });
    ctx.setLineDash([4, 2]);
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/** Distance scale bar, bottom left. */
export function scaleBar(g: Gfx): void {
  const { ctx } = g;
  const target = 90 / g.scale;
  const nice = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((n) => n >= target) ?? 1000;
  const px = nice * g.scale;
  const x = g.width - px - 14; // bottom right: the bars of the editor stand at the bottom left
  const y = g.height - 14;
  ctx.strokeStyle = COLOURS.ink;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + px, y);
  ctx.moveTo(x, y - 4);
  ctx.lineTo(x, y + 4);
  ctx.moveTo(x + px, y - 4);
  ctx.lineTo(x + px, y + 4);
  ctx.stroke();
  ctx.font = `11px ${MONO}`;
  ctx.fillStyle = COLOURS.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.lineWidth = 3; // a pale edge, so that a wall behind it does not cross the figure out
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.strokeText(`${nice} m`, x, y - 6);
  ctx.fillText(`${nice} m`, x, y - 6);
}

/** EDIT-17: what a printed view of the plan should frame: the building and every note on it (a title block counts as about 6 by 3 m). */
export function framePoints(plan: Plan): WorldPoint[] {
  const pts: WorldPoint[] = [...plan.buildingPerimeterWorld];
  for (const n of plan.annotations ?? []) {
    pts.push(n.a);
    if (n.b) pts.push(n.b);
    if (n.kind === 'title') pts.push({ x: n.a.x + 6, y: n.a.y - 3 });
  }
  return pts;
}

