/**
 * Room scan, capture with WebXR (V4): the phone is carried round the room and every frame's depth image is turned into
 * measurements. Where the browser gives no depth image, a fan of AR hit-test rays is used instead (fewer points, same
 * pipeline). Android Chrome with ARCore only; iPhones do not expose AR to web pages.
 *
 * NOT YET MEASURED ON A REAL PHONE. The geometry (un-projecting a depth pixel through the view's projection matrix and
 * pose) is covered by a browser test that feeds this code a synthetic depth camera in a known room, but how good a
 * real device's depth is, and how well this copes with it, is unknown until someone tries it and writes the numbers down.
 */
import type { Ingest } from './evidence';

interface Vec3 { x: number; y: number; z: number }
interface XrView { transform: { position: Vec3; matrix: Float32Array | number[] }; projectionMatrix: Float32Array | number[] }
interface XrDepth { getDepthInMeters(x: number, y: number): number }
interface XrFrame {
  getViewerPose(space: unknown): { views: XrView[] } | null | undefined;
  getDepthInformation?: (view: XrView) => XrDepth | null | undefined;
  getHitTestResults?: (source: unknown) => { getPose(space: unknown): { transform: { position: Vec3 } } | null | undefined }[];
  getLightEstimate?: (probe: unknown) => { primaryLightIntensity?: Vec3 } | null | undefined;
}
interface XrSession {
  requestReferenceSpace(kind: string): Promise<unknown>;
  requestHitTestSource?: (opts: Record<string, unknown>) => Promise<unknown>;
  requestLightProbe?: () => Promise<unknown>;
  requestAnimationFrame(cb: (t: number, frame: XrFrame) => void): number;
  updateRenderState(state: { baseLayer: unknown }): void;
  renderState: { baseLayer?: { framebuffer?: WebGLFramebuffer | null } };
  addEventListener(type: 'end' | 'visibilitychange', cb: () => void): void;
  end(): Promise<void>;
  /** 'visible-blurred' or 'hidden' while a system dialog or another app covers the session */
  visibilityState?: string;
  depthUsage?: string;
  enabledFeatures?: string[];
}
interface XrSystem { requestSession(mode: string, opts: unknown): Promise<XrSession> }

/** The grid of depth readings taken from each frame (recorded scans carry the same grid). */
export const DEPTH_GRID = { cols: 28, rows: 21 } as const;
const DEPTH_COLS = DEPTH_GRID.cols;
const DEPTH_ROWS = DEPTH_GRID.rows;

export interface XrStatus {
  /** 'depth' = depth images; 'rays' = hit-test rays only */
  source: 'depth' | 'rays';
  tracking: boolean;
  frames: number;
  /** where the phone is and where its camera looks (plan coordinates, radians anticlockwise from +x) */
  pose?: { x: number; y: number; heading: number };
  /** recent movement, smoothed: metres a second and radians a second */
  speed?: { linear: number; angular: number };
  /** the phone has paused the session: a system dialog or another app is in front */
  paused?: boolean;
  /** the room's brightness as the phone estimates it, smoothed (see ScanFrame.light) */
  light?: number;
}

export interface XrCapture {
  stop: () => void;
  status: () => XrStatus;
}

const FRAME_GAP_MS = 120;

/**
 * World position of the point seen at normalised view coordinates (u, v) (origin top-left) at depth `d` metres.
 * `d` is the distance along the camera's forward axis, which is how the WebXR depth API reports it.
 */
export function unproject(u: number, v: number, d: number, P: ArrayLike<number>, M: ArrayLike<number>): Vec3 {
  const ndcX = 2 * u - 1;
  const ndcY = 1 - 2 * v;
  const vx = ((ndcX + P[8]!) / P[0]!) * d;
  const vy = ((ndcY + P[9]!) / P[5]!) * d;
  const vz = -d;
  return {
    x: M[0]! * vx + M[4]! * vy + M[8]! * vz + M[12]!,
    y: M[1]! * vx + M[5]! * vy + M[9]! * vz + M[13]!,
    z: M[2]! * vx + M[6]! * vy + M[10]! * vz + M[14]!,
  };
}

/**
 * One frame of what the phone measured: where the camera was and what it saw (a grid of depths, or hit points). This
 * is exactly what goes into the evidence, so a recorded scan can be replayed through any later reconstruction (SCAN-01,
 * SCAN-03). Depth 0 means no reading at that point.
 */
export interface ScanFrame {
  t: number;
  cam: [number, number, number];
  /** view transform and projection (column-major), with a depth grid of DEPTH_COLS x DEPTH_ROWS, row by row */
  M?: ArrayLike<number>;
  P?: ArrayLike<number>;
  depth?: Float32Array;
  /** hit-test points, x y z ... */
  hits?: number[];
  /** the brightness of the room as the phone estimates it (luminance of its main light), where it can */
  light?: number;
}


/** File one frame's measurements: the same code for a live scan and for a replayed recording. */
export function ingestFrame(f: ScanFrame, ingest: Ingest): void {
  const [cx, cy, cz] = f.cam;
  ingest.pose(cx, cz);
  if (f.depth && f.M && f.P) {
    const { cols, rows } = DEPTH_GRID;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        const d = f.depth[r * cols + c]!;
        if (!(d > 0)) continue;
        const p = unproject((c + 0.5) / cols, (r + 0.5) / rows, d, f.P, f.M);
        ingest.point(cx, cy, cz, p.x, p.y, p.z);
      }
  } else if (f.hits) {
    for (let i = 0; i + 2 < f.hits.length; i += 3) ingest.point(cx, cy, cz, f.hits[i]!, f.hits[i + 1]!, f.hits[i + 2]!);
  }
}

export async function startXrCapture(root: HTMLElement, ingest: Ingest, onEnd: () => void, record?: (f: ScanFrame) => void): Promise<XrCapture> {
  const xr = (navigator as unknown as { xr?: XrSystem }).xr;
  if (!xr) throw new Error('This browser has no AR support.');
  const base = { requiredFeatures: ['local'], domOverlay: { root } };
  let session: XrSession;
  try {
    session = await xr.requestSession('immersive-ar', {
      ...base,
      optionalFeatures: ['local-floor', 'dom-overlay', 'depth-sensing', 'hit-test', 'light-estimation'],
      depthSensing: { usagePreference: ['cpu-optimized'], dataFormatPreference: ['luminance-alpha', 'float32'] },
    });
  } catch {
    // an older browser that rejects the depth options outright: ask again without them
    session = await xr.requestSession('immersive-ar', { ...base, optionalFeatures: ['local-floor', 'dom-overlay', 'hit-test'] });
  }
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { xrCompatible: true }) as WebGLRenderingContext | null;
  if (!gl) { void session.end().catch(() => undefined); throw new Error('WebGL is not available.'); }
  const Layer = (window as unknown as { XRWebGLLayer: new (s: unknown, g: unknown) => unknown }).XRWebGLLayer;
  session.updateRenderState({ baseLayer: new Layer(session, gl) });
  let ref: unknown;
  try { ref = await session.requestReferenceSpace('local-floor'); } catch { ref = await session.requestReferenceSpace('local'); }

  // hit-test rays: a fan across the view, used when there is no depth image
  const sources: unknown[] = [];
  if (session.requestHitTestSource) {
    try {
      const viewer = await session.requestReferenceSpace('viewer');
      const Ray = (window as unknown as { XRRay?: new (o: Vec3 & { w: number }, d: Vec3 & { w: number }) => unknown }).XRRay;
      const fan: [number, number][] = Ray ? [-0.36, -0.18, 0, 0.18, 0.36].flatMap((az) => [0.15, -0.12, -0.45].map((el) => [az, el] as [number, number])) : [[0, 0]];
      for (const [az, el] of fan) {
        const opts: Record<string, unknown> = { space: viewer };
        if (Ray) opts.offsetRay = new Ray({ x: 0, y: 0, z: 0, w: 1 }, { x: Math.sin(az) * Math.cos(el), y: Math.sin(el), z: -Math.cos(az) * Math.cos(el), w: 0 });
        try { sources.push(await session.requestHitTestSource({ ...opts, entityTypes: ['plane', 'point'] })); }
        catch { try { sources.push(await session.requestHitTestSource(opts)); } catch { /* this ray is not available */ } }
      }
    } catch { /* no hit testing: depth only */ }
  }

  // light estimation: only to word the "tracking lost" message, and kept in recordings to set a threshold from
  let probe: unknown;
  try { probe = await session.requestLightProbe?.(); } catch { probe = undefined; }
  const st: XrStatus = { source: 'rays', tracking: false, frames: 0 };
  let ended = false;
  let last = 0;
  let lastT = 0;
  session.addEventListener('end', () => { if (!ended) { ended = true; onEnd(); } });
  session.addEventListener('visibilitychange', () => { st.paused = !!session.visibilityState && session.visibilityState !== 'visible'; });
  const onFrame = (time: number, frame: XrFrame) => {
    if (ended) return;
    session.requestAnimationFrame(onFrame);
    gl.bindFramebuffer(gl.FRAMEBUFFER, session.renderState.baseLayer?.framebuffer ?? null);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const pose = frame.getViewerPose(ref);
    const view = pose?.views[0];
    st.tracking = !!view;
    if (!view) return;
    const now = typeof performance !== 'undefined' ? performance.now() : time;
    if (now - last < FRAME_GAP_MS) return;
    last = now;
    const cam = view.transform.position;
    const f: ScanFrame = { t: now, cam: [cam.x, cam.y, cam.z] };
    if (probe) {
      let li: Vec3 | undefined;
      try { li = frame.getLightEstimate?.(probe)?.primaryLightIntensity; } catch { li = undefined; }
      if (li) { f.light = 0.2126 * li.x + 0.7152 * li.y + 0.0722 * li.z; st.light = st.light === undefined ? f.light : 0.8 * st.light + 0.2 * f.light; }
    }
    // the camera looks along its -z axis; plan coordinates are (x, -z)
    const Mv = view.transform.matrix;
    const here = { x: cam.x, y: -cam.z, heading: Math.atan2(Mv[10]!, -Mv[8]!) };
    if (st.pose) {
      const dt = Math.max(0.03, (now - lastT) / 1000);
      let dh = here.heading - st.pose.heading;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      const lin = Math.hypot(here.x - st.pose.x, here.y - st.pose.y) / dt, ang = Math.abs(dh) / dt;
      st.speed = st.speed ? { linear: 0.7 * st.speed.linear + 0.3 * lin, angular: 0.7 * st.speed.angular + 0.3 * ang } : { linear: lin, angular: ang };
    }
    st.pose = here;
    lastT = now;
    let depth: XrDepth | null | undefined;
    try { depth = frame.getDepthInformation?.(view); } catch { depth = null; }
    if (depth) {
      st.source = 'depth';
      const grid = new Float32Array(DEPTH_COLS * DEPTH_ROWS);
      for (let r = 0; r < DEPTH_ROWS; r++)
        for (let c = 0; c < DEPTH_COLS; c++) {
          let d = 0;
          try { d = depth.getDepthInMeters((c + 0.5) / DEPTH_COLS, (r + 0.5) / DEPTH_ROWS); } catch { d = 0; }
          grid[r * DEPTH_COLS + c] = d > 0 ? d : 0;
        }
      f.M = Array.from(view.transform.matrix);
      f.P = Array.from(view.projectionMatrix);
      f.depth = grid;
    } else if (frame.getHitTestResults) {
      const hits: number[] = [];
      for (const s of sources) {
        let p: Vec3 | undefined;
        try { p = frame.getHitTestResults(s)[0]?.getPose(ref)?.transform.position; } catch { p = undefined; }
        if (p) hits.push(p.x, p.y, p.z);
      }
      f.hits = hits;
    }
    ingestFrame(f, ingest);
    record?.(f);
    st.frames++;
  };
  session.requestAnimationFrame(onFrame);
  return {
    stop: () => { if (!ended) { ended = true; void session.end().catch(() => undefined); } ingest.settleFloor(); },
    status: () => ({ ...st }),
  };
}
