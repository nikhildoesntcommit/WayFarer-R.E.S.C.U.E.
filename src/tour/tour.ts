/**
 * DOC-01. The first-run guided project: open an example building, run it, read one finding, try one change. It can be
 * skipped at any point and replayed from Home or Help. Its state is kept on this device only (localStorage); nothing
 * about it is sent anywhere.
 *
 * The tour never drives the app itself (apart from opening the example when asked): each step waits for the person to
 * do the real thing, and moves on when the route changes or the screen reports a small event (`tourEvent`).
 */

export const TOUR_STEPS = ['open', 'run', 'read', 'change', 'done'] as const;
export type TourStep = (typeof TOUR_STEPS)[number];

/** `offer`: never taken on this device; `active`: under way; `done` or `skipped`: not shown again unless replayed. */
export type TourStatus = 'offer' | 'active' | 'done' | 'skipped';
export interface TourState { status: TourStatus; step: TourStep }

/** The example the tour opens: small enough to run in a few seconds on a phone, with two exits to compare. */
export const TOUR_TEMPLATE = 'classroom-block';

const KEY = 'wayfarer.tour.v1';
const CHANGE = 'wayfarer-tour';
/** What the screens report. */
export type TourEvent = 'evidence' | 'whatif-outcome' | 'state';

export function readTour(): TourState {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { status: 'offer', step: 'open' };
    const s = JSON.parse(raw) as Partial<TourState>;
    const status: TourStatus = s.status === 'active' || s.status === 'done' || s.status === 'skipped' ? s.status : 'offer';
    const step: TourStep = TOUR_STEPS.includes(s.step as TourStep) ? (s.step as TourStep) : 'open';
    return { status, step };
  } catch {
    // storage refused (private mode): offer the tour, and do not insist
    return { status: 'offer', step: 'open' };
  }
}

export function writeTour(s: TourState): void {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* the tour simply restarts next time */ }
  tourEvent('state');
}

/** Called by the screens: the person opened a finding's evidence, or a What-if comparison finished. */
export function tourEvent(name: TourEvent): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<TourEvent>(CHANGE, { detail: name }));
}

export function onTourEvent(fn: (name: TourEvent) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<TourEvent>).detail);
  window.addEventListener(CHANGE, h);
  return () => window.removeEventListener(CHANGE, h);
}

/** Start (or restart) the tour from its first step. */
export function startTour(): void { writeTour({ status: 'active', step: 'open' }); }

/**
 * The step after `step`, given where the person is and what just happened; the same step if nothing moved it on.
 * Pure, so the whole sequence is tested without a browser.
 */
export function advance(step: TourStep, at: { path: string; hasPlan: boolean; hasResult: boolean; event?: TourEvent }): TourStep {
  switch (step) {
    case 'open':
      return at.hasPlan && (at.path === '/mark' || at.path === '/draw') ? 'run' : step;
    case 'run':
      return at.path === '/results' && at.hasResult ? 'read' : step;
    case 'read':
      return at.event === 'evidence' ? 'change' : step;
    case 'change':
      return at.event === 'whatif-outcome' ? 'done' : step;
    case 'done':
      return step;
  }
}
