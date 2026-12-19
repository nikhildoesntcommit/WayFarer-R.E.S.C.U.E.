import { useCallback, useEffect, useRef, useState } from 'react';
import { aimFromSamples, cameraAim, HOLD_STILL_THRESHOLD, motionVariance, type AimSample } from './geometry';

export interface Orientation {
  beta: number;
  gamma: number;
  alpha: number;
  /** where the back camera points: degrees clockwise, from wherever the readings started */
  heading: number;
  /** the camera's tilt as if the phone had no roll: 90 is level, less is down */
  pitch: number;
  /** true once at least one event with real values arrived */
  live: boolean;
  /** the direction comes from the compass, because this browser gives nothing else */
  absolute: boolean;
}

export type MotionState = 'idle' | 'needs-gesture' | 'granted' | 'denied' | 'unavailable';

type IOSPermission = { requestPermission?: () => Promise<'granted' | 'denied' | 'prompt' | 'default'> };

/**
 * Orientation + stillness. Only the latest reading is kept in a ref (it changes ~60 times a second and must not re-render
 * the camera view); `stillVariance` and `live` are sampled into state at 4 Hz.
 */
export function useSensors() {
  const orient = useRef<Orientation>({ beta: 90, gamma: 0, alpha: 0, heading: 0, pitch: 90, live: false, absolute: false });
  const accel = useRef<number[]>([]);
  const history = useRef<AimSample[]>([]);
  const [motion, setMotion] = useState<MotionState>('idle');
  const [snapshot, setSnapshot] = useState({ live: false, still: true, absolute: false });
  const attached = useRef(false);

  const attach = useCallback(() => {
    if (attached.current) return;
    attached.current = true;
    const onOrient = (e: DeviceOrientationEvent, abs: boolean) => {
      if (e.beta === null || e.alpha === null) return;
      // A room's shape needs the turn from one corner to the next, not north. The gyroscope gives that to about a degree
      // over a minute; a compass indoors is pulled by steel and wiring by an amount that changes with direction, and that
      // turns a rectangle into a parallelogram. So the compass (absolute) readings are used only if there are no others.
      const isAbs = abs || e.absolute === true;
      if (isAbs && orient.current.live && !orient.current.absolute) return;
      if (!isAbs && orient.current.absolute) history.current = [];
      const gamma = e.gamma ?? 0;
      const aim = cameraAim(e.alpha, e.beta, gamma);
      orient.current = { beta: e.beta, gamma, alpha: e.alpha, heading: aim.azimuthDeg, pitch: 90 - aim.belowDeg, live: true, absolute: isAbs };
      const now = performance.now();
      history.current.push({ t: now, beta: orient.current.pitch, heading: aim.azimuthDeg });
      while (history.current.length > 0 && now - history.current[0]!.t > 1000) history.current.shift();
    };
    window.addEventListener('deviceorientationabsolute', (e) => onOrient(e as DeviceOrientationEvent, true));
    window.addEventListener('deviceorientation', (e) => onOrient(e, false));
    window.addEventListener('devicemotion', (e) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x === null || a.y === null || a.z === null) return;
      accel.current.push(Math.hypot(a.x, a.y, a.z));
      if (accel.current.length > 20) accel.current.shift();
    });
  }, []);

  /** Must be called from a user gesture on iOS 13+. */
  const requestMotion = useCallback(async () => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setMotion('unavailable');
      return false;
    }
    const ctor = DeviceOrientationEvent as unknown as IOSPermission;
    try {
      if (typeof ctor.requestPermission === 'function') {
        const r = await ctor.requestPermission();
        // Only an explicit refusal stops us. Newer Chrome also has this call and can answer 'prompt' (no decision yet):
        // the sensors are then simply listened to, and the screens say so if no readings arrive.
        if (r === 'denied') {
          setMotion('denied');
          return false;
        }
        const dm = DeviceMotionEvent as unknown as IOSPermission;
        if (typeof dm.requestPermission === 'function') await dm.requestPermission().catch(() => undefined);
      }
      attach();
      setMotion('granted');
      return true;
    } catch {
      setMotion('denied');
      return false;
    }
  }, [attach]);

  // Non-iOS browsers need no permission: start listening at once. iOS waits for a tap.
  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setMotion('unavailable');
      return;
    }
    const ctor = DeviceOrientationEvent as unknown as IOSPermission;
    if (typeof ctor.requestPermission === 'function') setMotion('needs-gesture');
    else {
      attach();
      setMotion('granted');
    }
  }, [attach]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSnapshot({
        live: orient.current.live,
        absolute: orient.current.absolute,
        still: motionVariance(accel.current) <= HOLD_STILL_THRESHOLD,
      });
    }, 250);
    return () => window.clearInterval(id);
  }, []);

  /** The aim over the last few hundred milliseconds (median), or null if no sensor reading arrived. */
  const sampleAim = useCallback((windowMs?: number) => aimFromSamples(history.current, performance.now(), windowMs), []);

  return { orient, motion, requestMotion, sampleAim, ...snapshot };
}
