/**
 * The statement of intended use and limits (GOV-02). Shown once before the app is first used, on the Help page, and at the
 * foot of every report. It is worded to be true of the app as it is: when the validation record grows, the third
 * paragraph is the one to change. It has NOT yet been reviewed by a lawyer or a professional body; until it has, treat
 * it as the authors' own statement.
 */
export const INTENDED_USE_VERSION = 1;

export const INTENDED_USE = {
  title: 'What this app is for, and what it is not',
  short: 'A planning aid, not a certification. Results depend on what you enter and on assumptions listed in Help.',
  paragraphs: [
    'WayFarer R.E.S.C.U.E. is a planning aid. From the plan and the numbers you give it, it estimates how an evacuation might go, so that you can find weak points and compare ways of fixing them.',
    'It is not a certification, an approval or a compliance check, and it does not replace a qualified fire-safety engineer or the authority responsible for your building. It never tells you that a building is safe.',
    'Its results are only as good as its inputs and its assumptions. The model has been checked against hand calculations and published reference curves (Help → What was measured). It has not yet been compared with real evacuations, and scanning has not yet been measured on real phones.',
    'Do not use a result from this app as the only basis for a decision that affects people’s safety.',
  ],
} as const;

const KEY = 'wayfarer.intendedUse.v';

export function intendedUseAccepted(): boolean {
  try {
    return localStorage.getItem(KEY) === String(INTENDED_USE_VERSION);
  } catch {
    return true; // storage blocked: the notice cannot be remembered, so it is not forced on every visit; it stays in Help and in reports
  }
}

export function acceptIntendedUse(): void {
  try { localStorage.setItem(KEY, String(INTENDED_USE_VERSION)); } catch { /* shown again next time */ }
}
