/**
 * RES-18 (A8). The building's 3-D model as a file: glTF (binary .glb), which 3-D tools read, and USDZ, which an iPhone
 * opens in AR Quick Look so that the building can be placed on a table. The building only (walls with their openings,
 * floor, furniture, stairs and ramps), never people or results. Loaded with the 3-D view, not before.
 */
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';
import type { Model3D, Part } from './geometry';
import { COLOURS } from '../theme';

/** Scale of the AR model: 1 to 50, so that a 30 m building is 60 cm long on a table (Quick Look lets it be resized). */
export const TABLE_SCALE = 1 / 50;

const COLOUR: Record<Part['kind'], string> = {
  floor: COLOURS.paperEdge, wall: '#f4f5f7', furniture: COLOURS.rule, stairs: COLOURS.paperEdge, ramp: COLOURS.paperEdge,
};
const NAME: Record<Part['kind'], string> = { floor: 'Floor', wall: 'Wall', furniture: 'Furniture', stairs: 'Stairs', ramp: 'Ramp' };

/** The building as a scene in metres, y up, centred on its footprint and standing on y = 0. */
export function exportScene(model: Model3D, scale = 1): THREE.Scene {
  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = 'Building';
  const cx = (model.min.x + model.max.x) / 2, cy = (model.min.y + model.max.y) / 2, z0 = model.min.z;
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (c: string) => { let m = mats.get(c); if (!m) { m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, metalness: 0 }); mats.set(c, m); } return m; };
  const count: Partial<Record<Part['kind'], number>> = {};
  for (const p of model.parts) {
    const pos = new Float32Array(p.positions.length);
    for (let k = 0; k < p.positions.length; k += 3) {
      pos[k] = (p.positions[k]! - cx) * scale;
      pos[k + 1] = (p.positions[k + 2]! - z0) * scale;
      pos[k + 2] = -(p.positions[k + 1]! - cy) * scale;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(p.indices);
    const flat = g.toNonIndexed();
    flat.computeVertexNormals();
    const mesh = new THREE.Mesh(flat, mat(COLOUR[p.kind]));
    count[p.kind] = (count[p.kind] ?? 0) + 1;
    mesh.name = `${NAME[p.kind]} ${count[p.kind]}`;
    root.add(mesh);
  }
  scene.add(root);
  return scene;
}

export async function toGlb(model: Model3D): Promise<Blob> {
  const buf = await new GLTFExporter().parseAsync(exportScene(model), { binary: true });
  return new Blob([buf as ArrayBuffer], { type: 'model/gltf-binary' });
}

export async function toUsdz(model: Model3D, scale = TABLE_SCALE): Promise<Blob> {
  const bytes = await new USDZExporter().parseAsync(exportScene(model, scale), {
    quickLookCompatible: true,
    ar: { anchoring: { type: 'plane' }, planeAnchoring: { alignment: 'horizontal' } },
  });
  return new Blob([bytes as BlobPart], { type: 'model/vnd.usdz+zip' });
}

/** iPhone or iPad Safari, which opens a USDZ link marked rel="ar" in AR Quick Look. */
export function arQuickLook(): boolean {
  const a = document.createElement('a');
  return !!a.relList?.supports?.('ar');
}

/** Save a file; a USDZ on a device with AR Quick Look is opened there instead (the visitor places it on the table). */
export function deliver(blob: Blob, name: string): 'ar' | 'download' {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  if (name.endsWith('.usdz') && arQuickLook()) {
    a.rel = 'ar';
    a.appendChild(document.createElement('img')); // AR Quick Look requires the link to hold an image
  } else a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return a.rel === 'ar' ? 'ar' : 'download';
}
