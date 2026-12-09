/**
 * SCAN-08. What to tell the person scanning, one thing at a time, in order of what matters: tracking lost, moving too
 * fast, a wall not seen yet (and which way to turn for it), part of a wall where nothing was seen (a doorway is
 * recognised only by looking through it), and when the room is complete, that it is. Pure: the capture screen calls
 * it about once a second with the live fit, the evidence and the phone's position.
 */
import type { WorldPoint } from '../../types';
import { cellKey, EV, type Evidence } from './evidence';
import { wallSteps, type ScanResult } from './reconstruct';

export interface GuideInput {
  /** the live fit of the outline (null before there is one) */
  live: ScanResult | null;
  ev: Evidence;
  /** where the phone is, plan coordinates; heading = direction the camera looks, radians anticlockwise from +x */
  pose: { x: number; y: number; heading?: number } | null;
  tracking: boolean;
  /** recent movement of the phone: metres a second, and radians a second of turning */
  speed?: { linear: number; angular: number };
  /** the phone has paused the AR session */
  paused?: boolean;
  /** the room's brightness as the phone estimates it, where it can */
  light?: number;
}

export type GuideTone = 'info' | 'warn' | 'done';
export interface Guide {
  tone: GuideTone;
  text: string;
  /** share of the outline backed by measurements, 0..1 */
  coverage: number;
  /** where to look next, plan coordinates */
  target?: WorldPoint;
  /** a wall to walk along, end to end, camera on it */
  along?: [WorldPoint, WorldPoint];
}

/**
 * Below this estimated brightness, lost tracking is put down to the dark. NOT MEASURED: a placeholder well below
 * ordinary indoor light, to be set from the light values in field recordings. It changes only the words of the
 * "tracking lost" message, never whether a warning is shown.
 */
export const DARK_LIGHT = 0.05;

/** Walking faster than this, or turning faster than this, blurs the walls and loses tracking. */
export const TOO_FAST = { linearMps: 1.0, angularRadps: 1.6 } as const;
/** A wall counts as seen when this share of it is backed by measurements; the room is done at this coverage. */
export const SEEN_SUPPORT = 0.6;
export const DONE_COVERAGE = 0.9;
/** A wall longer than this, not yet seen, is to be walked along rather than looked at. */
export const LONG_WALL_M = 5;

/** A wall measured, along most of its length, only from farther than this was seen only from far off. */
export const FAR_M = 3;

/** A stretch of a seen wall where nothing was seen, this long or longer, is worth a look. */
const GAP_STEPS = 6;

/** "ahead", "on your left", "on your right" or "behind you", from where the camera looks to where the target is. */
export function direction(pose: { x: number; y: number; heading?: number } | null, at: WorldPoint): string | null {
  if (!pose || pose.heading === undefined) return null;
  let d = Math.atan2(at.y - pose.y, at.x - pose.x) - pose.heading;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const deg = (Math.abs(d) * 180) / Math.PI;
  if (deg <= 35) return 'ahead';
  if (deg >= 145) return 'behind you';
  return d > 0 ? 'on your left' : 'on your right';
}

/** The warnings that cannot wait (cheap: checked on every frame). */
export function warning(g: Pick<GuideInput, 'tracking' | 'speed' | 'paused' | 'light'>, coverage = 0): Guide | null {
  if (g.paused) return { tone: 'warn', coverage, text: 'Paused: something is in front of the camera view (a message or another app). Close it to carry on; what was measured is kept.' };
  if (!g.tracking && g.light !== undefined && g.light < DARK_LIGHT) return { tone: 'warn', coverage, text: 'Tracking lost: the room is too dark for the camera. Turn on the lights or open the curtains, then hold still for a moment.' };
  if (!g.tracking) return { tone: 'warn', coverage, text: 'Tracking lost. Hold still for a moment, then move slowly with the camera on something with detail, in good light.' };
  if (g.speed && (g.speed.linear > TOO_FAST.linearMps || g.speed.angular > TOO_FAST.angularRadps)) {
    return { tone: 'warn', coverage, text: g.speed.angular > TOO_FAST.angularRadps ? 'Turn more slowly: the walls blur when the phone swings fast.' : 'Walk more slowly: the walls blur when the phone moves fast.' };
  }
  return null;
}

/**
 * The middle of the widest arc of directions, seen from where the phone is, with no wall measured within 6 m (12
 * sectors of 30 degrees; at least two in a row), or null when every way has walls.
 */
function emptiest(ev: Evidence, pose: { x: number; y: number } | null): number | null {
  if (!pose) return null;
  const S = 12, hit = new Array<boolean>(S).fill(false);
  for (const m of [ev.wall, ev.high]) for (const c of m.values()) {
    const x = c.sx / c.n - pose.x, y = c.sy / c.n - pose.y;
    if (x * x + y * y > 36) continue;
    let a = Math.atan2(y, x);
    if (a < 0) a += 2 * Math.PI;
    hit[Math.floor((a / (2 * Math.PI)) * S) % S] = true;
  }
  let best = -1, bestLen = 0;
  for (let i = 0; i < S; i++) {
    if (hit[i] || !hit[(i + S - 1) % S]) continue; // the start of an empty run
    let n = 0;
    while (n < S && !hit[(i + n) % S]) n++;
    if (n > bestLen) { bestLen = n; best = i; }
  }
  if (bestLen < 2) return null;
  return ((best + bestLen / 2) / S) * 2 * Math.PI;
}

export function guide(g: GuideInput): Guide {
  const coverage = g.live?.ok ? g.live.quality.measuredShare : 0;
  const w = warning(g, coverage);
  if (w) return w;
  if (!g.live?.ok) {
    // not enough for a room yet: which way has nothing been measured? (the walls may be beyond the camera's reach)
    const open = emptiest(g.ev, g.pose);
    if (open && g.pose) {
      const at = { x: g.pose.x + Math.cos(open) * 4.5, y: g.pose.y + Math.sin(open) * 4.5 };
      const d = direction(g.pose, at);
      if (d) return { tone: 'info', coverage, target: at, text: `Nothing has been measured ${d === 'ahead' ? 'ahead of you' : d} yet. ${d === 'ahead' ? 'Walk' : 'Turn that way and walk'} towards it until the camera reaches a wall: it measures up to about 5 metres.` };
    }
    return { tone: 'info', coverage, text: g.live?.problem ?? 'Point the camera at the walls and move slowly round the room.' };
  }

  const where = (at: WorldPoint, fallback: string) => { const d = direction(g.pose, at); return d ? `the wall ${d}` : fallback; };
  // 1. the wall with the most still unseen
  let worst: { at: WorldPoint; unseenM: number; e: { a: WorldPoint; b: WorldPoint }; len: number } | null = null;
  for (const e of g.live.edges) {
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (!(e.inferred || e.support < SEEN_SUPPORT)) continue;
    const unseenM = len * (1 - (e.inferred ? 0 : e.support));
    if (unseenM >= 0.5 && (!worst || unseenM > worst.unseenM)) worst = { at: { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, unseenM, e, len };
  }
  if (worst && worst.len > LONG_WALL_M) {
    // one look takes in a few metres of wall: a long one is walked along
    const w = where(worst.at, 'the red dashed wall');
    return { tone: 'info', coverage, target: worst.at, along: [worst.e.a, worst.e.b], text: `Walk along ${w}, about 2 metres from it, camera on it, from one end to the other: most of it has not been seen yet.` };
  }
  if (worst) {
    const w = where(worst.at, 'the red dashed wall');
    return { tone: 'info', coverage, target: worst.at, text: `${w[0]!.toUpperCase()}${w.slice(1)} has not been seen yet: point the camera at it${direction(g.pose, worst.at) === 'behind you' ? ' (turn round)' : ''}.` };
  }
  // 2. a stretch of a seen wall where nothing was seen: a doorway looked past, or a patch of wall not yet seen
  let gap: { at: WorldPoint; n: number } | null = null;
  for (const e of g.live.edges) {
    const st = wallSteps(g.ev, e);
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) || 1;
    const ux = (e.b.x - e.a.x) / len, uy = (e.b.y - e.a.y) / len;
    // furniture standing in front of the wall hides it: that stretch is as seen as it can be
    const hidden = (k: number) => {
      const px = e.a.x + ux * (k * 0.1 + 0.05), py = e.a.y + uy * (k * 0.1 + 0.05);
      return [0.3, 0.6, 0.9].some((d) => g.ev.surfaceAt(px - uy * d, py + ux * d));
    };
    // a stretch with no surface where at least GAP_STEPS spots were not seen at all (spots seen through, 'o', do not
    // break it: a doorway half seen through is exactly what needs another look)
    let run = 0, unseen = 0;
    for (let k = 0; k <= st.length; k++) {
      if (k < st.length && st[k] !== '#' && !hidden(k)) { run++; if (st[k] === '?') unseen++; continue; }
      // ...or a doorway half seen: some of it seen through, too much of it not seen for it to count as a doorway yet
      const halfDoor = run >= 5 && unseen >= 3 && run - unseen >= 2 && (run - unseen) / run < 0.6;
      if (unseen >= GAP_STEPS || halfDoor) {
        const mid = ((k - run / 2) * 0.1) / len;
        if (!gap || unseen > gap.n) gap = { at: { x: e.a.x + (e.b.x - e.a.x) * mid, y: e.a.y + (e.b.y - e.a.y) * mid }, n: unseen };
      }
      run = 0; unseen = 0;
    }
  }
  if (gap) {
    const w = where(gap.at, 'one of the walls');
    return { tone: 'info', coverage, target: gap.at, text: `Part of ${w} has not been seen. Point the camera at it; if it is a doorway, look through it for a moment so it is recognised.` };
  }
  // 3. a wall seen only from far off: its measurements are rough (depth error grows with the square of the distance)
  // and its doorways cannot be told from a wall, as nothing is seen through them at a slant from across the room
  let far: { at: WorldPoint; d: number; e: { a: WorldPoint; b: WorldPoint } } | null = null;
  for (const e of g.live.edges) {
    const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
    if (len < 1.5 || e.inferred) continue;
    // the share of the wall measured from close enough, from the shortest range each spot of it was measured from
    const ux = (e.b.x - e.a.x) / len, uy = (e.b.y - e.a.y) / len;
    let spots = 0, close = 0, known = 0;
    for (let t = 0.05; t < len; t += 0.1) {
      const px = e.a.x + ux * t, py = e.a.y + uy * t;
      let best = Infinity, seen = false;
      for (let c = -2; c <= 2; c++) {
        const cell = g.ev.wall.get(cellKey(Math.floor((px - uy * c * 0.05) / EV.cellM), Math.floor((py + ux * c * 0.05) / EV.cellM)));
        if (cell) { seen = true; if (cell.r !== undefined) best = Math.min(best, cell.r); }
      }
      if (!seen) continue;
      spots++;
      if (best < Infinity) known++;
      if (best <= FAR_M) close++;
    }
    // (saved evidence has no ranges: say nothing then)
    if (spots < 5 || known < spots / 2) continue;
    const d = 1 - close / spots;
    if (close < 0.5 * spots && (!far || d > far.d)) far = { at: { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, d, e };
  }
  if (far) {
    const w = where(far.at, 'one of the walls');
    return { tone: 'info', coverage, target: far.at, along: [far.e.a, far.e.b], text: `Walk along ${w}, about 2 metres from it, camera on it, from one end to the other: from across the room its doorways cannot be seen.` };
  }
  if (coverage >= DONE_COVERAGE) return { tone: 'done', coverage, text: 'The whole room has been measured. Press Finish.' };
  // not done, nothing glaring: the wall least measured
  let thin: { at: WorldPoint; support: number } | null = null;
  for (const e of g.live.edges) {
    if (Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) < 0.8) continue;
    if (!thin || e.support < thin.support) thin = { at: { x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 }, support: e.support };
  }
  if (thin) {
    const w = where(thin.at, 'the wall with the fewest measurements');
    return { tone: 'info', coverage, target: thin.at, text: `Nearly done. Sweep the camera slowly along ${w}, from one corner to the other.` };
  }
  return { tone: 'info', coverage, text: 'Keep going round the room, slowly, with the camera on the walls.' };
}
