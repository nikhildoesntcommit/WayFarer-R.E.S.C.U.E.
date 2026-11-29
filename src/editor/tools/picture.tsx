/**
 * EDIT-18. The Picture tool: the pictures traced under the plan. Drag a picture to move it, its corner handle to scale
 * it, the handle above it to turn it; fade, turn and crop it by numbers; add several; square up a photographed paper
 * plan by dragging four handles onto the sheet's corners and pressing Apply. Then Calibrate sets the scale.
 */
import { useRef } from 'react';
import { COLOURS } from '../../draw/render';
import { addPicture, insidePicture, pictureAt, pictureCorners, pictureCount, removePicture, scaleTo, setPicture, toPixel } from '../../draw/pictures';
import { rectifiedSize, rectify } from '../../draw/rectify';
import { underlayImage } from '../../draw/render';
import type { Plan, Underlay, WorldPoint } from '../../types';
import { fileToUnderlay } from '../files';
import { NumberField } from '../Bars';
import { dashed, handle } from '../paint';
import type { EditorCtx, EditorTool } from '../types';

type Grip = { k: 'move'; from: WorldPoint; start: Underlay } | { k: 'scale' } | { k: 'turn' } | { k: 'corner'; i: number };

const turnHandle = (u: Underlay): WorldPoint => {
  const c = pictureCorners(u);
  const top = { x: (c[0]!.x + c[1]!.x) / 2, y: (c[0]!.y + c[1]!.y) / 2 };
  const mid = { x: (c[0]!.x + c[2]!.x) / 2, y: (c[0]!.y + c[2]!.y) / 2 };
  const d = Math.hypot(top.x - mid.x, top.y - mid.y) || 1;
  return { x: top.x + ((top.x - mid.x) / d) * 0.8, y: top.y + ((top.y - mid.y) / d) * 0.8 };
};

/** Square up: the quadrilateral the four handles mark becomes the whole picture, as a rectangle. */
function squareUp(u: Underlay, corners: WorldPoint[]): Underlay | null {
  const img = underlayImage(u.dataUrl);
  if (!img || typeof document === 'undefined') return null;
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const src = document.createElement('canvas');
  src.width = iw;
  src.height = ih;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  if (!sctx) return null;
  sctx.drawImage(img, 0, 0);
  const px = corners.map((w) => toPixel(u, w, iw, ih));
  const { w, h } = rectifiedSize(px);
  const pixels = rectify(sctx.getImageData(0, 0, iw, ih).data, iw, ih, px, w, h);
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  out.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
  // on the plan: as wide as the marked sheet's top and bottom edges on average, its lower-left where the sheet's was
  const d = (a: WorldPoint, b: WorldPoint) => Math.hypot(b.x - a.x, b.y - a.y);
  const widthM = (d(corners[0]!, corners[1]!) + d(corners[3]!, corners[2]!)) / 2;
  return { dataUrl: out.toDataURL('image/jpeg', 0.85), x: Math.min(...corners.map((c) => c.x)), y: Math.min(...corners.map((c) => c.y)), widthM, heightM: (widthM * h) / w, opacity: u.opacity };
}

function AddPicture({ ctx, onAdded }: { ctx: EditorCtx; onAdded: (k: number) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="btn small" onClick={() => input.current?.click()} data-testid="picture-add">{ctx.plan() && pictureCount(ctx.plan()!) ? 'Add another picture…' : 'Add a picture…'}</button>
      <input ref={input} type="file" accept="image/*" hidden data-testid="picture-input" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        void fileToUnderlay(f).then(({ dataUrl, aspect }) => {
          let k = 0;
          ctx.edit((p) => { const r = addPicture(p, { dataUrl, x: 0, y: 0, widthM: 20, heightM: 20 * aspect, opacity: 0.55 }); k = r.index; return r.plan; }, 'Add picture');
          onAdded(k);
        }).catch((err: Error) => ctx.say(err.message));
      }} />
    </>
  );
}

export function pictureTool(): EditorTool {
  let active = 0;
  let grip: Grip | null = null;
  let square: WorldPoint[] | null = null;
  let moved = false;
  const cur = (ctx: EditorCtx): Underlay | undefined => { const p = ctx.plan(); return p ? pictureAt(p, active) : undefined; };
  const put = (ctx: EditorCtx, u: Underlay, label: string, key?: string) => ctx.edit((p: Plan) => setPicture(p, active, u), label, key);
  return {
    id: 'picture', text: 'Picture', snap: 'none', cursor: 'move',
    hint: () => (square ? 'Drag the four handles onto the corners of the paper plan in the photo, then Apply. Then use Calibrate to set the scale.'
      : 'Drag the picture to move it, its corner handle to scale it, the handle above it to turn it. Square up a photo of a paper plan from its four corners.'),
    reset: () => { grip = null; },
    down: (ctx, e) => {
      const u = cur(ctx);
      if (!u) return;
      const near = (p: WorldPoint) => Math.hypot(p.x - e.w.x, p.y - e.w.y) <= e.tol * 1.5;
      if (square) { const i = square.findIndex(near); grip = i >= 0 ? { k: 'corner', i } : null; return; }
      if (near(pictureCorners(u)[1]!)) grip = { k: 'scale' };
      else if (near(turnHandle(u))) grip = { k: 'turn' };
      else if (insidePicture(u, e.w)) grip = { k: 'move', from: e.w, start: u };
      else grip = null;
      moved = false;
    },
    move: (ctx, e) => {
      const u = cur(ctx);
      if (!grip || !u) return false;
      if (grip.k === 'corner') { square![grip.i] = e.w; ctx.redraw(); return true; }
      if (!moved) { moved = true; ctx.pushUndo(ctx.plan()!, grip.k === 'move' ? 'Move picture' : grip.k === 'scale' ? 'Scale picture' : 'Turn picture'); }
      let next = u;
      if (grip.k === 'move') next = { ...grip.start, x: grip.start.x + e.w.x - grip.from.x, y: grip.start.y + e.w.y - grip.from.y };
      if (grip.k === 'scale') next = scaleTo(u, e.w);
      if (grip.k === 'turn') {
        const c = { x: u.x + u.widthM / 2, y: u.y + u.heightM / 2 };
        next = { ...u, rotationDeg: Math.round(((Math.atan2(e.w.y - c.y, e.w.x - c.x) * 180) / Math.PI - 90) * 2) / 2 };
      }
      ctx.preview(setPicture(ctx.plan()!, active, next));
      ctx.redraw();
      return true;
    },
    up: (ctx) => { grip = null; ctx.refresh(); },
    cancel: () => { grip = null; },
    paint: (ctx, g) => {
      const u = cur(ctx);
      if (!u) return;
      const c = pictureCorners(u);
      if (square) { dashed(g, square, true); square.forEach((p) => handle(g, p, COLOURS.vermillion, 6)); return; }
      dashed(g, c, true);
      handle(g, c[1]!, COLOURS.brass, 6);
      const t = turnHandle(u);
      const s = g.w2s(t);
      g.ctx.strokeStyle = COLOURS.brass;
      g.ctx.beginPath(); g.ctx.arc(s.x, s.y, 6, 0, Math.PI * 2); g.ctx.stroke();
    },
    bar: (ctx) => {
      const plan = ctx.plan();
      const n = plan ? pictureCount(plan) : 0;
      if (active >= n) active = Math.max(0, n - 1);
      const u = cur(ctx);
      if (!u) return <span className="seg"><AddPicture ctx={ctx} onAdded={(k) => { active = k; ctx.refresh(); }} /></span>;
      const crop = u.crop ?? { left: 0, right: 0, top: 0, bottom: 0 };
      const setCrop = (side: keyof typeof crop, pct: number) => put(ctx, { ...u, crop: { ...crop, [side]: Math.min(0.45, Math.max(0, pct / 100)) } }, 'Crop picture', `crop:${active}`);
      return (
        <span className="seg" data-testid="picture-bar">
          {n > 1 ? (
            <select aria-label="Which picture" value={active} onChange={(e) => { active = Number(e.target.value); square = null; ctx.refresh(); ctx.redraw(); }} data-testid="picture-pick">
              {Array.from({ length: n }, (_, k) => <option key={k} value={k}>Picture {k + 1}</option>)}
            </select>
          ) : null}
          {square ? <>
            <button className="btn small primary" data-testid="picture-apply" onClick={() => {
              const next = squareUp(u, square!);
              if (!next) { ctx.say('The picture is not loaded yet; try again in a moment.'); return; }
              put(ctx, next, 'Square up picture');
              square = null;
              ctx.refresh();
            }}>Apply</button>
            <button className="btn small" onClick={() => { square = null; ctx.refresh(); ctx.redraw(); }}>Cancel</button>
          </> : <>
            <label className="muted num-field">Fade <input type="range" min={0.1} max={1} step={0.05} value={u.opacity} aria-label="Picture opacity" onChange={(e) => ctx.patchPlan((p) => setPicture(p, active, { ...u, opacity: Number(e.target.value) }))} /></label>
            <NumberField label="Turn" unit="°" value={u.rotationDeg ?? 0} digits={1} min={-360} max={360} testId="picture-turn" onSet={(v) => put(ctx, { ...u, rotationDeg: v }, 'Turn picture', `turn:${active}`)} />
            <NumberField label="Crop left" unit="%" value={crop.left * 100} digits={0} min={0} max={45} testId="picture-crop-left" onSet={(v) => setCrop('left', v)} />
            <NumberField label="right" unit="%" value={crop.right * 100} digits={0} min={0} max={45} testId="picture-crop-right" onSet={(v) => setCrop('right', v)} />
            <NumberField label="top" unit="%" value={crop.top * 100} digits={0} min={0} max={45} testId="picture-crop-top" onSet={(v) => setCrop('top', v)} />
            <NumberField label="bottom" unit="%" value={crop.bottom * 100} digits={0} min={0} max={45} testId="picture-crop-bottom" onSet={(v) => setCrop('bottom', v)} />
            <button className="btn small" data-testid="picture-square" onClick={() => { square = pictureCorners(u); ctx.refresh(); ctx.redraw(); }}>Square up…</button>
            <AddPicture ctx={ctx} onAdded={(k) => { active = k; ctx.refresh(); }} />
            <button className="btn small danger" onClick={() => { ctx.edit((p) => removePicture(p, active), 'Remove picture'); active = 0; ctx.refresh(); }}>Remove</button>
          </>}
        </span>
      );
    },
  };
}
