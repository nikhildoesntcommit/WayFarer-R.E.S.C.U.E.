/**
 * Fault injection (PLAT-02, release gate 7.2). A fault is a named point in the code that can be made to fail on purpose,
 * so that the recovery path behind it is exercised by a test instead of being trusted. Faults are off unless a test (or a
 * developer) names them in sessionStorage under `wayfarer.fault`; in normal use this file does nothing.
 *
 *   render        the current screen throws while rendering            -> the error boundary must catch it
 *   worker-once   a simulation worker dies part-way, the first time    -> the run must still finish with every trial
 *   worker-always every simulation worker dies                          -> the run must stop with a clear message
 *   storage       saving to the device fails                            -> the user must be told, and nothing may be lost from the tab
 */
export type FaultName = 'render' | 'worker-once' | 'worker-always' | 'storage';

export function activeFaults(): FaultName[] {
  try {
    const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('wayfarer.fault') : null;
    return raw ? (raw.split(',').map((s) => s.trim()).filter(Boolean) as FaultName[]) : [];
  } catch {
    return [];
  }
}

export const faultOn = (name: FaultName): boolean => activeFaults().includes(name);

/** Rendered inside every error boundary: throws during render when the `render` fault is on. */
export function FaultProbe(): null {
  if (faultOn('render')) throw new Error('Injected fault: render');
  return null;
}
