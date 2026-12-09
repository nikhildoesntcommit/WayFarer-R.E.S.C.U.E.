/**
 * Plain words for the things that stop a camera scan: why AR is not available on this phone, why the camera could not
 * be opened, and how much a phone can hold. What the browser throws is meant for programmers ("NotAllowedError:
 * Permission denied"); what the person holding the phone needs is what happened and what to do next.
 */

export type NoArReason = 'insecure' | 'apple' | 'no-webxr' | 'no-arcore';

/** Why this browser cannot do an AR scan (called when arSupported() said no). */
export function noArReason(env: { secure: boolean; ua: string; hasXr: boolean; touchMac?: boolean }): NoArReason {
  if (!env.secure) return 'insecure';
  if (/iPhone|iPad|iPod/.test(env.ua) || env.touchMac) return 'apple';
  if (!env.hasXr) return 'no-webxr';
  return 'no-arcore';
}

export function noArText(r: NoArReason): string {
  switch (r) {
    case 'insecure': return 'AR scanning needs the app to be opened over https (a secure address). Open it from its https address and try again.';
    case 'apple': return 'iPhones and iPads do not let a web page use AR (Safari has no WebXR), so the walk-round scan cannot run here. The trace from one spot works on an iPhone, and so does typing the room’s size.';
    case 'no-webxr': return 'This browser has no AR support (WebXR). On an Android phone, open the app in Chrome.';
    case 'no-arcore': return 'This phone or browser cannot start AR. It needs Chrome on an Android phone with Google Play Services for AR (ARCore) installed and up to date.';
  }
}

export function noArHere(): NoArReason {
  const n = typeof navigator !== 'undefined' ? navigator : undefined;
  return noArReason({
    secure: typeof window === 'undefined' || window.isSecureContext,
    ua: n?.userAgent ?? '',
    hasXr: !!(n as unknown as { xr?: unknown } | undefined)?.xr,
    // an iPad asking for the desktop site says it is a Mac, but a Mac has no touch screen
    touchMac: /Macintosh/.test(n?.userAgent ?? '') && (n?.maxTouchPoints ?? 0) > 1,
  });
}

/** What to tell the person when starting the scan failed. */
export function startProblem(e: unknown, kind: 'ar' | 'camera'): string {
  const name = e instanceof Error || (typeof DOMException !== 'undefined' && e instanceof DOMException) ? (e as Error).name : '';
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  if (name === 'NotAllowedError' || /denied|not allowed|permission/i.test(msg)) {
    return kind === 'ar'
      ? 'The camera was not allowed, so the scan cannot see the room. Allow the camera for this site (in Chrome: the icon left of the address, then Permissions, then Camera) and press Start again.'
      : 'The camera was not allowed. Allow the camera for this site in the browser’s settings and press Start again.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The camera is being used by another app. Close it (or restart the browser) and press Start again.';
  if (name === 'SecurityError') return 'The browser blocked the camera on this page. Open the app from its https address and try again.';
  if (name === 'NotSupportedError') return kind === 'ar' ? 'This phone could not start AR. Check that Google Play Services for AR (ARCore) is installed and up to date, then try again.' : 'This browser cannot open a camera.';
  if (name === 'InvalidStateError') return 'An AR session is already running. Close other AR pages or apps and try again.';
  return msg || 'The scan could not be started.';
}

/** How many raw frames a scan recording may hold on this phone: about 2.4 kB each, so a phone with little memory keeps fewer. */
export function maxRecordedFrames(deviceMemoryGb?: number): number {
  if (deviceMemoryGb !== undefined && deviceMemoryGb <= 2) return 5_000; // about 10 minutes at 8 frames a second
  if (deviceMemoryGb !== undefined && deviceMemoryGb <= 4) return 10_000;
  return 20_000;
}
