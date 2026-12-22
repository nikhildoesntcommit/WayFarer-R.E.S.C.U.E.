/**
 * RES-17. The 3-D view: the only module that imports the 3-D library, loaded on demand (View3D.tsx) so that the 2-D
 * first load and the offline bundle do not grow. It draws a plan's geometry; only with `onEdit` (the editor's 3-D layout)
 * does it change the plan, and then through that function alone (layout.ts).
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildModel, type LevelInput, type Part } from './geometry';
import { dollhouseFaded, glide, levelLift, levelShown, fitDistance } from './camera';
import { areaRoutes, smokeAt } from './overlays';
import { inspect } from './inspect';
import type { PickKind } from './inspect';
import { LayoutBar, type Picked } from './LayoutBar';
import { moveDoor, moveFurniture, type Edit } from './layout';
import { deliver, toGlb, toUsdz } from './export3d';
import type { Plan, SimulationResult, WorldPoint } from '../types';
import { COLOURS } from '../theme';

/** One replay frame (A6): positions (x, y pairs, plan metres) and status per person, as the 2-D replay draws them. */
export interface PeopleFrame {
  pos: Float32Array;
  status: Uint8Array;
  /** each person's colour, as in the 2-D replay */
  colour: (i: number) => string;
  /** the person being followed, drawn taller and ringed */
  follow?: number | null;
}

export interface Scene3DHandle {
  /** draw the people of one replay frame (null: none) */
  setPeople: (f: PeopleFrame | null) => void;
  /** the plan point the camera looks at */
  centre: () => WorldPoint | null;
  /** look straight down on the plan, as in 2-D */
  top: () => void;
  /** draw again (after an overlay changed) */
  redraw: () => void;
}

/** What a result adds to the building (A5). Drawn on the ground floor. */
export interface Overlay3D {
  /** a picture on the floor covering x0..x1, y0..y1 (plan metres), north at the top of the picture */
  floor?: { image: HTMLCanvasElement; x0: number; y0: number; x1: number; y1: number; nearest?: boolean };
  /** the result the routes and the exits used come from */
  result?: SimulationResult;
  /** draw each people area's route to the exit most of its people used */
  routes?: boolean;
  /** draw the flames and the underside of the smoke at this time (s) */
  smokeAtS?: number;
}

export interface Scene3DProps {
  overlay?: Overlay3D;
  /** the plan drawn, or several levels (its 3-D model is built here, in the chunk loaded on demand) */
  plan: Plan | LevelInput[];
  ariaLabel: string;
  /** called once after the first seconds of drawing, with the measured frame rate, if it is too low to use */
  onSlow?: (fps: number) => void;
  /** reduced motion: camera moves jump instead of gliding, and the view does not drift after a drag */
  still?: boolean;
  /** the 3-D layout: given, the plan can be changed here (one plan only); every change goes through it, so undo works */
  onEdit?: (fn: (p: Plan) => Plan, label: string, key?: string) => void;
  /** a page that has its own controls for the furniture: only furniture is picked, and what is picked is kept there */
  furnish?: { picked: Picked | null; pick: (p: Picked | null) => void; run: (fn: (p: Plan) => Edit, label: string, key?: string) => void };
  /** called when the scene is ready to take people and overlays */
  onReady?: () => void;
}

/** if the building takes longer to draw than this many frames a second allow (median of the first frames), 3-D gives way to 2-D */
export const MIN_FPS = 12;
const GLIDE_MS = 450;
const FADED = 0.12;

/** plan (x, y, z up) to the library's frame (x, y up, z towards the viewer) */
const toView = (x: number, y: number, z: number) => new THREE.Vector3(x, z, -y);

function geometryOf(p: Part): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(p.positions.length);
  for (let k = 0; k < p.positions.length; k += 3) { pos[k] = p.positions[k]!; pos[k + 1] = p.positions[k + 2]!; pos[k + 2] = -p.positions[k + 1]!; }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(p.indices);
  // flat faces: each triangle its own normal
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

const MATERIAL: Record<Part['kind'], () => THREE.Material> = {
  floor: () => new THREE.MeshLambertMaterial({ color: COLOURS.paperEdge, side: THREE.DoubleSide }),
  wall: () => new THREE.MeshLambertMaterial({ color: COLOURS.paper, transparent: true, opacity: 1 }),
  // furniture light, so that people (grey while waiting, black walking) stand out against it
  furniture: () => new THREE.MeshLambertMaterial({ color: COLOURS.rule, transparent: true, opacity: 0.75 }),
  stairs: () => new THREE.MeshLambertMaterial({ color: COLOURS.paperEdge }),
  ramp: () => new THREE.MeshLambertMaterial({ color: COLOURS.paperEdge }),
};

interface Live {
  setPeople: (f: PeopleFrame | null) => void;
  setOverlay: (g: THREE.Group | null) => void;
  markDirty: () => void;
  top: () => void;
  home: () => void;
  setDollhouse: (on: boolean) => void;
  setLevels: (chosen: number | 'all', explode: number) => void;
  /** light what is picked, after it was chosen outside the view */
  light: (p: Picked | null) => void;
  /** the plan point the camera looks at */
  centre: () => WorldPoint;
}

export const Scene3D = forwardRef<Scene3DHandle, Scene3DProps>(function Scene3D({ plan, overlay, ariaLabel, onSlow, still = false, onReady, onEdit, furnish }, ref) {
  const model = useMemo(() => buildModel(plan), [plan]);
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const slowRef = useRef(onSlow);
  slowRef.current = onSlow;
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const pickRef = useRef<(p: Picked | null) => void>(() => {});
  const [dollhouse, setDollhouse] = useState(true);
  const [floor, setFloor] = useState<number | 'all'>('all');
  const [explode, setExplode] = useState(0);
  const [pickedHere, setPickedHere] = useState<Picked | null>(null);
  const picked = furnish ? furnish.picked : pickedHere;
  const setPicked = furnish ? furnish.pick : setPickedHere;
  pickRef.current = (p) => { setPicked(p); setNote(null); };
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  const [note, setNote] = useState<string | null>(null);
  // a change made here: worked out first, so that what cannot be done is said and leaves no step in the undo list
  const run = (fn: (p: Plan) => Edit, label: string, key?: string) => {
    if (furnish) { furnish.run(fn, label, key); return; }
    if (!onEdit || Array.isArray(plan)) return;
    const r = fn(plan);
    if ('problem' in r) { setNote(r.problem); live.current?.markDirty(); return; }
    setNote(null);
    if (r.pick) setPicked({ ...r.pick, level: 0 }); else if (label.startsWith('Delete') || label === 'Add room') setPicked(null);
    onEdit(() => r.plan, label, key);
  };
  const runRef = useRef(run);
  runRef.current = run;
  const editable = useRef(!!onEdit);
  editable.current = (!!onEdit || !!furnish) && !Array.isArray(plan);
  const furnitureOnly = useRef(false);
  furnitureOnly.current = !!furnish;
  // the camera stays where it was while the same building is being changed
  const eye = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const measured = useRef(false);
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (kind: 'glb' | 'usdz') => {
    const one = Array.isArray(plan) ? plan[0]?.plan : plan;
    const base = (one?.name ?? 'building').replace(/[^\w-]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'building';
    setSaving(kind === 'glb' ? 'Making the glTF file…' : 'Making the USDZ file…');
    try {
      const how = kind === 'glb' ? deliver(await toGlb(model), `${base}.glb`) : deliver(await toUsdz(model), `${base}-1to50.usdz`);
      setSaving(how === 'ar' ? 'Opened in AR: place it on a flat surface.' : null);
    } catch (e) {
      setSaving(`The file could not be made: ${(e as Error).message}`);
    }
  };
  const settings = useRef({ dollhouse, floor, explode });
  settings.current = { dollhouse, floor, explode };
  useImperativeHandle(ref, () => ({ setPeople: (f) => { lastPeople.current = f; live.current?.setPeople(f); }, centre: () => live.current?.centre() ?? null, top: () => live.current?.top(), redraw: () => live.current?.markDirty() }), []);
  const lastPeople = useRef<PeopleFrame | null>(null);

  useEffect(() => {
    const el = host.current!;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', ariaLabel);
    canvas.dataset.testid = 'view3d-canvas';
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.touchAction = 'none';
    el.prepend(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(COLOURS.paper);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3ad, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-0.6, 1, 0.4);
    scene.add(sun);

    // one group per level, so that a level can be lifted (exploded view) or hidden (floor selector)
    const levels = model.levels.map(() => new THREE.Group());
    levels.forEach((g) => scene.add(g));
    const edgeMat = new THREE.LineBasicMaterial({ color: COLOURS.inkSoft, transparent: true, opacity: 0.55 });
    const walls: { mesh: THREE.Mesh; at: { x: number; y: number }; edges: THREE.LineSegments }[] = [];
    for (const p of model.parts) {
      const geo = geometryOf(p);
      const mesh = new THREE.Mesh(geo, MATERIAL[p.kind]());
      mesh.userData = { kind: p.kind, id: p.id, level: p.level };
      levels[p.level]!.add(mesh);
      if (p.kind === 'floor') continue;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), p.kind === 'wall' ? edgeMat.clone() : edgeMat);
      mesh.add(edges);
      if (p.kind === 'wall') {
        let sx = 0, sy = 0;
        for (let k = 0; k < p.positions.length; k += 3) { sx += p.positions[k]!; sy += p.positions[k + 1]!; }
        const n = p.positions.length / 3;
        walls.push({ mesh, at: { x: sx / n, y: sy / n }, edges });
      }
    }

    // A7: a thin pane in each opening, so that a door or window can be tapped (exits in the exit colour)
    for (const o of model.openings) {
      const len = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
      if (len < 1e-3 || !levels[o.level]) continue;
      const pane = new THREE.Mesh(
        new THREE.BoxGeometry(len, o.headM - o.sillM, 0.04),
        new THREE.MeshBasicMaterial({ color: o.kind === 'window' ? '#8fb9ec' : o.isExit ? COLOURS.brass : COLOURS.inkSoft, transparent: true, opacity: o.kind === 'window' ? 0.3 : 0.12, depthWrite: false }),
      );
      const zl = model.levels[o.level]!.elevationM;
      pane.position.copy(toView((o.a.x + o.b.x) / 2, (o.a.y + o.b.y) / 2, zl + (o.sillM + o.headM) / 2));
      pane.rotation.y = Math.atan2(o.b.y - o.a.y, o.b.x - o.a.x);
      pane.userData = { kind: o.kind, id: o.id, level: o.level, pane: true };
      levels[o.level]!.add(pane);
    }

    // camera: framed on the building from the south-west, above it
    const cx = (model.min.x + model.max.x) / 2, cy = (model.min.y + model.max.y) / 2;
    const c = toView(cx, cy, (model.min.z + model.max.z) / 2);
    const span = Math.max(4, model.max.x - model.min.x, model.max.y - model.min.y);
    const half = span / 2;
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, span * 20);
    const boxHalf: [number, number, number] = [Math.max(2, model.max.x - model.min.x) / 2, Math.max(1, model.max.z - model.min.z) / 2, Math.max(2, model.max.y - model.min.y) / 2];
    const homePos = () => {
      const d = new THREE.Vector3(-0.39, 0.64, 0.66).normalize();
      return c.clone().addScaledVector(d, fitDistance(boxHalf, [d.x, d.y, d.z], camera.fov, frame.w / Math.max(1, frame.h)));
    };
    // the part of the view that nothing is drawn over: the building is framed in it
    const frame = { w: 1, h: 1, pad: 0 };
    let touched = !!eye.current;
    camera.position.copy(homePos());
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(c);
    if (eye.current) { camera.position.copy(eye.current.pos); controls.target.copy(eye.current.target); }
    controls.addEventListener('start', () => { touched = true; });
    controls.enableDamping = !still;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 1;
    controls.maxDistance = span * 6;
    controls.screenSpacePanning = true;
    // the arrow keys pan once the view has the focus
    canvas.tabIndex = 0;
    controls.listenToKeyEvents(canvas);
    controls.update();

    let w = 0, h = 0;
    const size = () => {
      const r = el.getBoundingClientRect();
      const panel = el.querySelector<HTMLElement>('.view3d-inspect');
      // a panel as wide as the view (a phone) hides its lower part; it only grows, so that picking something does not move the view
      const pad = editable.current && panel && panel.offsetWidth > 0.8 * r.width ? Math.min(0.45 * r.height, Math.max(frame.pad, panel.offsetHeight)) : 0;
      if (Math.round(r.width) === w && Math.round(r.height) === h && pad === frame.pad) return;
      w = Math.max(1, Math.round(r.width)); h = Math.max(1, Math.round(r.height));
      frame.w = w; frame.h = Math.max(1, h - pad); frame.pad = pad;
      renderer.setSize(w, h, false);
      camera.aspect = frame.w / frame.h;
      if (pad > 0) camera.setViewOffset(w, frame.h, 0, 0, w, h); else camera.clearViewOffset();
      camera.updateProjectionMatrix();
      if (!touched) { camera.position.copy(homePos()); controls.update(); }
    };

    // dollhouse: walls between the camera and the rooms fade
    const fadeWalls = () => {
      const on = settings.current.dollhouse;
      const faded = on ? dollhouseFaded(walls.map((x) => x.at), { x: cx, y: cy }, { x: camera.position.x, y: -camera.position.z }, half) : walls.map(() => false);
      el.dataset.faded = String(faded.filter(Boolean).length);
      walls.forEach((x, k) => {
        const m = x.mesh.material as THREE.MeshLambertMaterial;
        const op = faded[k] ? FADED : 1;
        if (m.opacity !== op) { m.opacity = op; m.depthWrite = op === 1; (x.edges.material as THREE.LineBasicMaterial).opacity = faded[k] ? 0.15 : 0.55; }
      });
    };

    // camera glides (or jumps, with reduced motion)
    let move: { t0: number; fromPos: THREE.Vector3; toPos: THREE.Vector3; fromTarget: THREE.Vector3; toTarget: THREE.Vector3 } | null = null;
    const moveTo = (pos: THREE.Vector3, target: THREE.Vector3) => {
      move = { t0: performance.now(), fromPos: camera.position.clone(), toPos: pos, fromTarget: controls.target.clone(), toTarget: target };
      dirty = true;
    };

    // draw on demand: only while something moves
    let dirty = true;
    let raf = 0;
    let lastDraw = 0, drawGap = 0;
    // the frame-rate check times the drawing itself (finished on the GPU: one pixel is read back), so that a page busy
    // with other work does not count against 3-D; the median of 30 frames after 5 to warm up
    const drawMs: number[] = [];
    let measuring = !measured.current;
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (move) {
        const k = glide(performance.now() - move.t0, GLIDE_MS, still);
        camera.position.lerpVectors(move.fromPos, move.toPos, k);
        controls.target.lerpVectors(move.fromTarget, move.toTarget, k);
        if (k >= 1) move = null;
        dirty = true;
      }
      const moved = controls.update();
      if (!dirty && !moved && !measuring) return;
      dirty = false;
      const tr = performance.now();
      if (lastDraw > 0 && tr - lastDraw < 250) { drawGap = drawGap ? drawGap * 0.9 + (tr - lastDraw) * 0.1 : tr - lastDraw; el.dataset.fps = (1000 / drawGap).toFixed(1); }
      lastDraw = tr;
      size();
      fadeWalls();
      const td = performance.now();
      renderer.render(scene, camera);
      if (measuring && document.visibilityState === 'visible') {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        drawMs.push(performance.now() - td);
        if (drawMs.length >= 35) {
          measuring = false;
          measured.current = true;
          const kept = drawMs.slice(5).sort((a, b) => a - b);
          const fps = 1000 / Math.max(1e-3, kept[Math.floor(kept.length / 2)]!);
          el.dataset.drawFps = fps.toFixed(0);
          if (fps < MIN_FPS) slowRef.current?.(fps);
        }
      }
      // what the view shows, for tests and assistive tools: the camera's angle from straight down, in degrees
      el.dataset.polar = (controls.getPolarAngle() * 180 / Math.PI).toFixed(1);
    };
    raf = requestAnimationFrame(loop);
    // A7: a tap (not a drag) picks what is under it; walls faded by the dollhouse are looked through
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number; t: number } | null = null;
    let lit: { mesh: THREE.Mesh; colour: THREE.Color; opacity: number } | null = null;
    const highlight = (mesh: THREE.Mesh | null) => {
      if (lit) { const mt = lit.mesh.material as THREE.MeshLambertMaterial; mt.color.copy(lit.colour); if (lit.mesh.userData.pane) mt.opacity = lit.opacity; lit = null; }
      if (mesh) {
        const mt = mesh.material as THREE.MeshLambertMaterial;
        lit = { mesh, colour: mt.color.clone(), opacity: mt.opacity };
        mt.color.set(COLOURS.signal);
        if (mesh.userData.pane) mt.opacity = 0.6;
      }
      dirty = true;
    };
    const hitAt = (cx: number, cy: number) => {
      size(); // the camera must match the canvas as it is now
      const r = canvas.getBoundingClientRect();
      ray.setFromCamera(new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1), camera);
      const targets: THREE.Object3D[] = [];
      levels.forEach((g) => { if (g.visible) g.children.forEach((o) => { const k = o.userData.kind; if ((o as THREE.Mesh).isMesh && k && k !== 'smoke') targets.push(o); }); });
      return ray.intersectObjects(targets, false).find((h) => {
        const mt = (h.object as THREE.Mesh).material as THREE.Material;
        return h.object.userData.kind !== 'wall' || mt.opacity >= 1 || h.object === lit?.mesh;
      });
    };
    const pickAt = (cx: number, cy: number) => {
      const any = hitAt(cx, cy);
      const hit = furnitureOnly.current && any?.object.userData.kind !== 'furniture' ? undefined : any;
      const o = hit?.object as THREE.Mesh | undefined;
      highlight(o ?? null);
      pickRef.current(o && hit ? { kind: o.userData.kind as PickKind, id: o.userData.id as string, level: o.userData.level as number, at: { x: hit.point.x, y: -hit.point.z } } : null);
    };
    // the 3-D layout: furniture or a door already picked is moved by dragging it; anything else turns the view
    let drag: { mesh: THREE.Mesh; from: THREE.Vector3; home: THREE.Vector3; plane: THREE.Plane; along: THREE.Vector3 | null } | null = null;
    const dragTo = (e: PointerEvent): THREE.Vector3 | null => {
      const r = canvas.getBoundingClientRect(), v = new THREE.Vector3();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
      if (!drag || !ray.ray.intersectPlane(drag.plane, v)) return null;
      v.sub(drag.from);
      if (drag.along) return drag.along.clone().multiplyScalar(v.dot(drag.along));
      return v.set(Math.round(v.x * 20) / 20, 0, Math.round(v.z * 20) / 20); // steps of 5 cm
    };
    // before the camera controls hear of it
    canvas.addEventListener('pointerdown', (e) => {
      const p = pickedRef.current;
      // where only furniture is changed, a piece is dragged at once, as on the 2-D plan
      const free = furnitureOnly.current;
      if (!editable.current || !e.isPrimary || (!free && p?.kind !== 'furniture' && p?.kind !== 'door')) return;
      const hit = hitAt(e.clientX, e.clientY);
      const mesh = hit?.object as THREE.Mesh | undefined;
      if (!hit || !mesh || (free ? mesh.userData.kind !== 'furniture' : mesh.userData.kind !== p!.kind || mesh.userData.id !== p!.id)) return;
      const along = mesh.userData.kind === 'door' ? new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.quaternion) : null;
      drag = { mesh, from: hit.point.clone(), home: mesh.position.clone(), plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y), along };
      controls.enabled = false;
      canvas.setPointerCapture(e.pointerId);
    }, { capture: true });
    canvas.addEventListener('pointermove', (e) => {
      const v = drag && dragTo(e);
      if (drag && v) { drag.mesh.position.copy(drag.home).add(v); dirty = true; }
    });
    const drop = (e: PointerEvent, keep: boolean) => {
      if (!drag) return;
      const { mesh, home } = drag, v = keep ? dragTo(e) : null;
      drag = null;
      controls.enabled = true;
      mesh.position.copy(home);
      dirty = true;
      if (!v || v.length() < 0.04) return;
      const id = mesh.userData.id as string;
      if (furnitureOnly.current) pickRef.current({ kind: 'furniture', id, level: mesh.userData.level as number });
      if (mesh.userData.kind === 'door') runRef.current((p) => moveDoor(p, id, { x: home.x + v.x, y: -(home.z + v.z) }), 'Move door');
      else runRef.current((p) => moveFurniture(p, id, v.x, -v.z), 'Move furniture');
    };
    canvas.addEventListener('pointerup', (e) => drop(e, true));
    canvas.addEventListener('pointercancel', (e) => drop(e, false));
    canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; });
    canvas.addEventListener('pointerup', (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6 && performance.now() - down.t < 600) pickAt(e.clientX, e.clientY);
      down = null;
    });
    // for tests: where a plan point appears on the screen (CSS pixels from the canvas's top left)
    (el as HTMLElement & { project?: (x: number, y: number, z: number) => { x: number; y: number } }).project = (x, y, z) => {
      size();
      camera.updateMatrixWorld();
      const v = toView(x, y, z).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: ((v.x + 1) / 2) * r.width, y: ((1 - v.y) / 2) * r.height };
    };
    const ro = new ResizeObserver(() => { dirty = true; });
    ro.observe(el);
    controls.addEventListener('change', () => { dirty = true; });

    const storey = Math.max(...model.levels.map((l) => l.heightM), 2.7) + 0.3;
    let overlayGroup: THREE.Group | null = null;
    // A6: everyone in one instanced mesh (one draw call), a simple upright figure 1.6 m tall
    let crowd: THREE.InstancedMesh | null = null;
    const figure = new THREE.CapsuleGeometry(0.2, 1.2, 2, 8);
    const crowdMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), at = new THREE.Vector3();
    const colours = new Map<string, THREE.Color>();
    const colourOf = (c: string) => { let x = colours.get(c); if (!x) { x = new THREE.Color(c); colours.set(c, x); } return x; };
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.06, 6, 24), new THREE.MeshBasicMaterial({ color: COLOURS.vermillion }));
    ring.rotation.x = Math.PI / 2;
    ring.visible = false;
    levels[0]?.add(ring);
    const z0 = model.levels[0]?.elevationM ?? 0;
    live.current = {
      setPeople: (f) => {
        const n = f ? f.status.length : 0;
        if (!crowd || crowd.count < n) {
          if (crowd) { levels[0]?.remove(crowd); crowd.dispose(); }
          crowd = n > 0 ? new THREE.InstancedMesh(figure, crowdMat, n) : null;
          if (crowd) { crowd.frustumCulled = false; levels[0]?.add(crowd); }
        }
        ring.visible = false;
        if (crowd && f) {
          crowd.count = n;
          let shown = 0;
          for (let i = 0; i < n; i++) {
            const st = f.status[i]!;
            const x = f.pos[2 * i]!, y = f.pos[2 * i + 1]!;
            if (st === 3) sc.set(0, 0, 0); // out of the building
            else if (st === 4) sc.set(1, 0.35, 1); // overcome: low
            else { sc.set(1, 1, 1); shown++; }
            const tall = f.follow === i ? 1.25 : 1;
            at.copy(toView(x, y, z0 + 0.8 * sc.y * tall));
            mtx.compose(at, q, sc.y ? sc.set(sc.x, sc.y * tall, sc.z) : sc);
            crowd.setMatrixAt(i, mtx);
            crowd.setColorAt(i, colourOf(f.colour(i)));
            if (f.follow === i && st !== 3) { ring.visible = true; ring.position.copy(toView(x, y, z0 + 0.03)); }
          }
          crowd.instanceMatrix.needsUpdate = true;
          if (crowd.instanceColor) crowd.instanceColor.needsUpdate = true;
          el.dataset.people = String(shown);
        } else el.dataset.people = '0';
        dirty = true;
      },
      setOverlay: (g) => {
        if (overlayGroup) { levels[0]?.remove(overlayGroup); disposeTree(overlayGroup); }
        overlayGroup = g;
        if (g) levels[0]?.add(g);
        // what is drawn over the building, for tests and assistive tools
        el.dataset.overlay = g ? String(g.children.length) : '0';
        el.dataset.smoke = String(g?.children.find((x) => x.userData.kind === 'smoke')?.userData.cells ?? 0);
        dirty = true;
      },
      markDirty: () => { dirty = true; },
      light: (p) => {
        let m: THREE.Mesh | null = null;
        if (p) levels[p.level]?.children.forEach((o) => { if (o.userData.kind === p.kind && o.userData.id === p.id) m = o as THREE.Mesh; });
        highlight(m);
      },
      centre: () => ({ x: controls.target.x, y: -controls.target.z }),
      top: () => { touched = true; moveTo(new THREE.Vector3(c.x, c.y + fitDistance(boxHalf, [0, 1, 0], camera.fov, frame.w / frame.h), c.z + 0.001), c.clone()); },
      home: () => { touched = false; moveTo(homePos(), c.clone()); },
      setDollhouse: () => { dirty = true; },
      setLevels: (chosen, ex) => {
        levels.forEach((g, k) => { g.visible = levelShown(k, chosen); g.position.y = levelLift(k, ex, storey); });
        dirty = true;
      },
    };
    live.current.setLevels(settings.current.floor, settings.current.explode);
    if (pickedRef.current) live.current.light(pickedRef.current);
    if (lastPeople.current) live.current.setPeople(lastPeople.current);
    readyRef.current?.();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
      });
      renderer.dispose();
      eye.current = touched && editable.current && model.parts.length ? { pos: camera.position.clone(), target: controls.target.clone() } : null;
      canvas.remove();
      live.current = null;
    };
  }, [model, ariaLabel, still]);

  // A5: the result over the building, rebuilt when it changes (the building is not)
  const planOnly = Array.isArray(plan) ? plan[0]?.plan : plan;
  useEffect(() => {
    if (!live.current) return;
    live.current.setOverlay(overlay && planOnly ? overlayGroupOf(overlay, planOnly, model) : null);
  }, [overlay, planOnly, model]);

  useEffect(() => { live.current?.light(picked); }, [picked]);
  useEffect(() => { live.current?.setDollhouse(dollhouse); }, [dollhouse]);
  useEffect(() => { live.current?.setLevels(floor, explode); }, [floor, explode]);

  const many = model.levels.length > 1;
  const planOne = Array.isArray(plan) ? plan[picked?.level ?? 0]?.plan : plan;
  const about = picked && planOne ? inspect(planOne, model, picked.kind, picked.id, picked.level) : null;
  return (
    <div ref={host} className="view3d-host" data-testid="view3d">
      {model.parts.length ? <div className="view3d-tools seg" role="group" aria-label="3-D view">
        <button className="btn small" onClick={() => live.current?.top()} data-testid="view3d-top" title="Look straight down, as on the plan">Top</button>
        <button className="btn small" onClick={() => live.current?.home()} data-testid="view3d-home" title="Back to the first view">Reset</button>
        <button className={`btn small ${dollhouse ? 'active' : ''}`} aria-pressed={dollhouse} onClick={() => setDollhouse((d) => !d)} data-testid="view3d-dollhouse" title="Fade the walls between you and the rooms">See inside</button>
        <button className="btn small" onClick={() => void save('glb')} data-testid="view3d-save-glb" title="The building as a glTF file (.glb), in metres, for 3-D tools">glTF</button>
        <button className="btn small" onClick={() => void save('usdz')} data-testid="view3d-save-usdz" title="The building as a USDZ file at 1:50; on an iPhone it opens in AR so you can place it on a table">USDZ (AR)</button>
        {saving ? <span className="muted" role="status" data-testid="view3d-saving">{saving}</span> : null}
        {many ? (
          <>
            <label className="inline">Floor <select value={String(floor)} onChange={(e) => setFloor(e.target.value === 'all' ? 'all' : Number(e.target.value))} data-testid="view3d-floor">
              <option value="all">All</option>
              {model.levels.map((l, k) => <option key={k} value={k}>{l.name}</option>)}
            </select></label>
            <label className="inline">Exploded <input type="range" min={0} max={1} step={0.05} value={explode} onChange={(e) => setExplode(Number(e.target.value))} data-testid="view3d-explode" /></label>
          </>
        ) : null}
      </div> : null}
      {furnish ? null : <div className={`view3d-inspect ${!about && !editable.current ? 'idle' : editable.current && !model.parts.length ? 'start' : ''}`} role="status" aria-live="polite" data-testid="view3d-inspect">
        {about ? (
          <>
            <div className="view3d-inspect-head"><strong>{about.title}</strong><button className="btn small" aria-label="Close" onClick={() => { setPicked(null); live.current?.markDirty(); }}>×</button></div>
            <table><tbody>{about.rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>
            {editable.current ? (picked?.kind === 'furniture' || picked?.kind === 'door' ? <p className="muted">Drag it to move it{picked.kind === 'door' ? ' along its wall' : ''}.</p> : null) : <p className="muted">To change it, open the plan in the editor.</p>}
          </>
        ) : editable.current && !model.parts.length ? <><h2>Start with a room</h2><p className="muted">Its size inside the walls. You can change it later.</p></> : <p className="muted">{!editable.current ? 'Tap a wall, door, window or piece of furniture to see it.' : 'Tap a wall, door or piece of furniture to change it.'}</p>}
        {editable.current && !Array.isArray(plan) ? <LayoutBar plan={plan} picked={picked} centre={() => live.current?.centre() ?? { x: 0, y: 0 }} run={run} /> : null}
        {note ? <p className="danger" role="alert" data-testid="layout-note">{note}</p> : null}
      </div>}
    </div>
  );
});

export default Scene3D;

function disposeTree(o: THREE.Object3D): void {
  o.traverse((x) => {
    const m = x as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.MeshBasicMaterial | undefined;
    mat?.map?.dispose();
    mat?.dispose();
  });
}

/** A flat picture lying on (or under the ceiling above) the plan rectangle x0..x1, y0..y1 at height z, facing up. */
function picture(image: HTMLCanvasElement, x0: number, y0: number, x1: number, y1: number, z: number, opts: { nearest?: boolean; opacity?: number } = {}): THREE.Mesh {
  const tex = new THREE.CanvasTexture(image);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (opts.nearest) { tex.magFilter = THREE.NearestFilter; tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; }
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: opts.opacity ?? 1 });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.copy(toView((x0 + x1) / 2, (y0 + y1) / 2, z));
  mesh.renderOrder = 2;
  return mesh;
}

/** A flat band along a polyline, `width` wide, at height z: a line drawn on the floor that keeps its width in 3-D. */
function ribbon(points: WorldPoint[], width: number, z: number, colour: string): THREE.Mesh {
  const pos: number[] = [];
  for (let k = 1; k < points.length; k++) {
    const a = points[k - 1]!, b = points[k]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1e-6) continue;
    const nx = (-(b.y - a.y) / l) * (width / 2), ny = ((b.x - a.x) / l) * (width / 2);
    const q = [toView(a.x - nx, a.y - ny, z), toView(b.x - nx, b.y - ny, z), toView(b.x + nx, b.y + ny, z), toView(a.x + nx, a.y + ny, z)];
    for (const i of [0, 1, 2, 0, 2, 3]) pos.push(q[i]!.x, q[i]!.y, q[i]!.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthWrite: false }));
  m.renderOrder = 3;
  return m;
}

/** Everything a result adds to the building, in one group (ground floor). */
function overlayGroupOf(o: Overlay3D, plan: Plan, model: ReturnType<typeof buildModel>): THREE.Group {
  const g = new THREE.Group();
  const z0 = model.levels[0]?.elevationM ?? 0;
  const H = model.levels[0]?.heightM ?? 2.7;
  if (o.floor) g.add(picture(o.floor.image, o.floor.x0, o.floor.y0, o.floor.x1, o.floor.y1, z0 + 0.012, { nearest: o.floor.nearest }));
  // exits: a band across each exit opening, raised off the floor, in the exit colour of the 2-D plan
  for (const op of model.openings) if (op.isExit && op.level === 0) g.add(ribbon([op.a, op.b], 0.35, z0 + 0.05, COLOURS.brass));
  if (o.routes && o.result) for (const r of areaRoutes(plan, o.result)) g.add(ribbon(r.points, 0.12, z0 + 0.04, COLOURS.brass));
  if (o.smokeAtS !== undefined) {
    const sm = smokeAt(plan, o.smokeAtS);
    for (const sheet of sm?.sheets ?? []) {
      const { frame: f } = sm!;
      const c = document.createElement('canvas');
      c.width = f.cols; c.height = f.rows;
      const x = c.getContext('2d');
      if (!x) continue;
      const img = x.createImageData(f.cols, f.rows);
      for (let i = 0; i < sheet.reached.length; i++) {
        if (!sheet.reached[i]) continue;
        const p = 4 * ((f.rows - 1 - Math.floor(i / f.cols)) * f.cols + (i % f.cols));
        img.data[p] = 60; img.data[p + 1] = 63; img.data[p + 2] = 70; img.data[p + 3] = 165;
      }
      x.putImageData(img, 0, 0);
      const m = picture(c, f.originX, f.originY, f.originX + f.cols * f.metresPerCell, f.originY + f.rows * f.metresPerCell, z0 + Math.min(H - 0.05, sheet.heightM), { nearest: true });
      m.userData = { kind: 'smoke', cells: sm!.cells };
      g.add(m);
    }
    for (const f of sm?.fires ?? []) {
      const h = Math.min(H * 0.8, 0.4 + 2 * f.flameM);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(f.flameM, h, 20), new THREE.MeshBasicMaterial({ color: COLOURS.vermillion, transparent: true, opacity: 0.9 }));
      flame.position.copy(toView(f.x, f.y, z0 + h / 2));
      flame.userData = { kind: 'flame' };
      g.add(flame);
    }
  }
  return g;
}
