/**
 * RES-17. The 3-D view: the only module that imports the 3-D library, loaded on demand (View3D.tsx) so that the 2-D
 * first load and the offline bundle do not grow. A view only: it reads a plan's geometry and draws it; it never writes
 * to a plan or a result.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildModel, type LevelInput, type Part } from './geometry';
import { dollhouseFaded, glide, levelLift, levelShown } from './camera';
import type { Plan } from '../types';
import { COLOURS } from '../theme';

export interface Scene3DHandle {
  /** look straight down on the plan, as in 2-D */
  top: () => void;
  /** draw again (after an overlay changed) */
  redraw: () => void;
}

export interface Scene3DProps {
  /** the plan drawn, or several levels (its 3-D model is built here, in the chunk loaded on demand) */
  plan: Plan | LevelInput[];
  ariaLabel: string;
  /** called once after the first seconds of drawing, with the measured frame rate, if it is too low to use */
  onSlow?: (fps: number) => void;
  /** reduced motion: camera moves jump instead of gliding, and the view does not drift after a drag */
  still?: boolean;
}

/** below this many frames a second over the first seconds, the 3-D view gives way to 2-D */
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
  furniture: () => new THREE.MeshLambertMaterial({ color: COLOURS.inkFaint }),
  stairs: () => new THREE.MeshLambertMaterial({ color: COLOURS.rule }),
  ramp: () => new THREE.MeshLambertMaterial({ color: COLOURS.rule }),
};

interface Live {
  markDirty: () => void;
  top: () => void;
  home: () => void;
  setDollhouse: (on: boolean) => void;
  setLevels: (chosen: number | 'all', explode: number) => void;
}

export const Scene3D = forwardRef<Scene3DHandle, Scene3DProps>(function Scene3D({ plan, ariaLabel, onSlow, still = false }, ref) {
  const model = useMemo(() => buildModel(plan), [plan]);
  const host = useRef<HTMLDivElement>(null);
  const live = useRef<Live | null>(null);
  const slowRef = useRef(onSlow);
  slowRef.current = onSlow;
  const [dollhouse, setDollhouse] = useState(true);
  const [floor, setFloor] = useState<number | 'all'>('all');
  const [explode, setExplode] = useState(0);
  const settings = useRef({ dollhouse, floor, explode });
  settings.current = { dollhouse, floor, explode };
  useImperativeHandle(ref, () => ({ top: () => live.current?.top(), redraw: () => live.current?.markDirty() }), []);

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

    // camera: framed on the building from the south-west, above it
    const cx = (model.min.x + model.max.x) / 2, cy = (model.min.y + model.max.y) / 2;
    const c = toView(cx, cy, (model.min.z + model.max.z) / 2);
    const span = Math.max(4, model.max.x - model.min.x, model.max.y - model.min.y);
    const half = span / 2;
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, span * 20);
    const homePos = new THREE.Vector3(c.x - span * 0.55, c.y + span * 0.9, c.z + span * 0.95);
    camera.position.copy(homePos);
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(c);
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
      if (Math.round(r.width) === w && Math.round(r.height) === h) return;
      w = Math.max(1, Math.round(r.width)); h = Math.max(1, Math.round(r.height));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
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
    const frames: number[] = [];
    let measuring = true;
    const t0 = performance.now();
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
      if (measuring) {
        frames.push(performance.now());
        if (performance.now() - t0 > 2500) {
          measuring = false;
          const fps = (frames.length - 1) / ((frames[frames.length - 1]! - frames[0]!) / 1000);
          if (fps < MIN_FPS) slowRef.current?.(fps);
        }
      }
      if (!dirty && !moved && !measuring) return;
      dirty = false;
      size();
      fadeWalls();
      renderer.render(scene, camera);
      // what the view shows, for tests and assistive tools: the camera's angle from straight down, in degrees
      el.dataset.polar = (controls.getPolarAngle() * 180 / Math.PI).toFixed(1);
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => { dirty = true; });
    ro.observe(el);
    controls.addEventListener('change', () => { dirty = true; });

    const storey = Math.max(...model.levels.map((l) => l.heightM), 2.7) + 0.3;
    live.current = {
      markDirty: () => { dirty = true; },
      top: () => moveTo(new THREE.Vector3(c.x, c.y + span * 1.6, c.z + 0.001), c.clone()),
      home: () => moveTo(homePos.clone(), c.clone()),
      setDollhouse: () => { dirty = true; },
      setLevels: (chosen, ex) => {
        levels.forEach((g, k) => { g.visible = levelShown(k, chosen); g.position.y = levelLift(k, ex, storey); });
        dirty = true;
      },
    };
    live.current.setLevels(settings.current.floor, settings.current.explode);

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
      canvas.remove();
      live.current = null;
    };
  }, [model, ariaLabel, still]);

  useEffect(() => { live.current?.setDollhouse(dollhouse); }, [dollhouse]);
  useEffect(() => { live.current?.setLevels(floor, explode); }, [floor, explode]);

  const many = model.levels.length > 1;
  return (
    <div ref={host} className="view3d-host" data-testid="view3d">
      <div className="view3d-tools seg" role="group" aria-label="3-D view">
        <button className="btn small" onClick={() => live.current?.top()} data-testid="view3d-top" title="Look straight down, as on the plan">Top</button>
        <button className="btn small" onClick={() => live.current?.home()} data-testid="view3d-home" title="Back to the first view">Reset</button>
        <button className={`btn small ${dollhouse ? 'active' : ''}`} aria-pressed={dollhouse} onClick={() => setDollhouse((d) => !d)} data-testid="view3d-dollhouse" title="Fade the walls between you and the rooms">Dollhouse</button>
        {many ? (
          <>
            <label className="inline">Floor <select value={String(floor)} onChange={(e) => setFloor(e.target.value === 'all' ? 'all' : Number(e.target.value))} data-testid="view3d-floor">
              <option value="all">All</option>
              {model.levels.map((l, k) => <option key={k} value={k}>{l.name}</option>)}
            </select></label>
            <label className="inline">Exploded <input type="range" min={0} max={1} step={0.05} value={explode} onChange={(e) => setExplode(Number(e.target.value))} data-testid="view3d-explode" /></label>
          </>
        ) : null}
      </div>
    </div>
  );
});

export default Scene3D;
