/**
 * RES-17. The 3-D view: the only module that imports the 3-D library, loaded on demand (View3D.tsx) so that the 2-D
 * first load and the offline bundle do not grow. A view only: it reads a plan's geometry and draws it; it never writes
 * to a plan or a result.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildModel, type Part } from './geometry';
import type { Plan } from '../types';
import { COLOURS } from '../theme';

export interface Scene3DHandle {
  /** look straight down on the plan, as in 2-D */
  top: () => void;
  /** draw again (after an overlay changed) */
  redraw: () => void;
}

export interface Scene3DProps {
  /** the plan drawn (its 3-D model is built here, in the chunk loaded on demand) */
  plan: Plan;
  ariaLabel: string;
  /** called once after the first seconds of drawing, with the measured frame rate, if it is too low to use */
  onSlow?: (fps: number) => void;
  /** reduced motion: camera moves jump instead of gliding */
  still?: boolean;
}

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

export const Scene3D = forwardRef<Scene3DHandle, Scene3DProps>(function Scene3D({ plan, ariaLabel, onSlow, still }, ref) {
  const model = useMemo(() => buildModel(plan), [plan]);
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<Scene3DHandle>({ top: () => {}, redraw: () => {} });
  useImperativeHandle(ref, () => ({ top: () => api.current.top(), redraw: () => api.current.redraw() }), []);
  const slowRef = useRef(onSlow);
  slowRef.current = onSlow;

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
    el.appendChild(canvas);
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setClearColor(COLOURS.paper);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3ad, 2.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(-0.6, 1, 0.4);
    scene.add(sun);

    const root = new THREE.Group();
    scene.add(root);
    const edgeMat = new THREE.LineBasicMaterial({ color: COLOURS.inkSoft, transparent: true, opacity: 0.55 });
    for (const p of model.parts) {
      const geo = geometryOf(p);
      const mesh = new THREE.Mesh(geo, MATERIAL[p.kind]());
      mesh.userData = { kind: p.kind, id: p.id, level: p.level };
      root.add(mesh);
      if (p.kind !== 'floor') {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edgeMat);
        mesh.add(edges);
      }
    }

    // camera: framed on the building from the south-west, above it
    const c = toView((model.min.x + model.max.x) / 2, (model.min.y + model.max.y) / 2, (model.min.z + model.max.z) / 2);
    const span = Math.max(4, model.max.x - model.min.x, model.max.y - model.min.y);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, span * 20);
    camera.position.set(c.x - span * 0.55, c.y + span * 0.9, c.z + span * 0.95);
    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(c);
    controls.enableDamping = !still;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.minDistance = 1;
    controls.maxDistance = span * 6;
    controls.screenSpacePanning = true;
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

    // draw on demand: only while something moves
    let dirty = true;
    let raf = 0;
    const frames: number[] = [];
    let measuring = true;
    const t0 = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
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
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => { dirty = true; });
    ro.observe(el);
    controls.addEventListener('change', () => { dirty = true; });

    api.current = {
      redraw: () => { dirty = true; },
      top: () => {
        controls.target.copy(c);
        camera.position.set(c.x, c.y + span * 1.6, c.z + 0.001);
        controls.update();
        dirty = true;
      },
    };

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose();
      });
      renderer.dispose();
      canvas.remove();
    };
  }, [model, ariaLabel, still]);

  return <div ref={host} className="view3d-host" data-testid="view3d" />;
});

/** below this many frames a second over the first seconds, the 3-D view gives way to 2-D */
export const MIN_FPS = 12;

export default Scene3D;
