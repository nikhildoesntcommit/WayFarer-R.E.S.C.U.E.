/**
 * SCAN-09. The scan quality report: how a room was captured and how far its walls can be trusted, stored on the plan
 * (`Plan.scanInfo`, saved in the file) and printed in the report.
 */
import type { ScanInfo } from '../types';
import type { ScanResult } from './room/reconstruct';

/** A short, non-identifying description of the device from its user-agent string: kind of device and browser. */
export function describeDevice(ua: string): string {
  const kind = /iPad/.test(ua) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows computer'
    : /CrOS/.test(ua) ? 'Chromebook'
    : /Linux/.test(ua) ? 'Linux computer'
    : 'Unknown device';
  // in order of precedence: Edge and Samsung Internet also say Chrome, and Chrome also says Safari
  const BROWSERS: [string, string][] = [['Edg', 'Edge'], ['SamsungBrowser', 'Samsung Internet'], ['FxiOS', 'Firefox'], ['Firefox', 'Firefox'], ['CriOS', 'Chrome'], ['Chrome', 'Chrome'], ['Version', 'Safari']];
  let browser = 'unknown browser';
  for (const [token, name] of BROWSERS) {
    const m = new RegExp(`${token}/(\\d+)`).exec(ua);
    if (m) { browser = `${name} ${m[1]}`; break; }
  }
  return `${kind}, ${browser}`;
}

export function thisDevice(): string | undefined {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return ua ? describeDevice(ua) : undefined;
}

/** The quality record of a room reconstructed from scan evidence. */
export function scanInfoFromRoom(scan: ScanResult, o: { method: string; sensor: ScanInfo['sensor']; samples?: number; device?: string }): ScanInfo {
  const inferred = scan.edges.flatMap((e, i) => (e.inferred ? [i + 1] : []));
  return {
    method: o.method,
    capturedAt: Date.now(),
    wallSupport: scan.quality.measuredShare,
    ...(Number.isFinite(scan.quality.rmsM) ? { rmsM: scan.quality.rmsM } : {}),
    ...(o.device ? { device: o.device } : {}),
    sensor: o.sensor,
    walls: scan.edges.length,
    inferredWalls: inferred,
    ...(o.samples !== undefined ? { samples: o.samples } : {}),
    squared: scan.quality.squared,
  };
}

/** The quality record of a room given as its corners (corner taps, a walk, aiming, typed sizes). */
export function scanInfoFromCorners(method: string, sensor: ScanInfo['sensor'], corners: number, device?: string): ScanInfo {
  return { method, capturedAt: Date.now(), sensor, walls: corners, ...(device ? { device } : {}) };
}

/**
 * A tape measurement rescales the plan: record it, and scale what is in metres. A second measurement rescales the
 * already rescaled plan, so the scales multiply; the latest measurement is the one kept.
 */
export function withCalibration(info: ScanInfo, measuredM: number, trueM: number): ScanInfo {
  const step = trueM / measuredM;
  const scale = (info.calibration?.scale ?? 1) * step;
  return { ...info, ...(info.rmsM !== undefined ? { rmsM: info.rmsM * step } : {}), calibration: { measuredM, trueM, scale } };
}

const SENSOR: Record<NonNullable<ScanInfo['sensor']>, string> = {
  depth: 'the phone’s depth camera, through AR',
  rays: 'AR hit tests (no depth camera)',
  orientation: 'the phone’s tilt and compass, from the phone height that was typed',
  motion: 'step counting and the compass',
  simulated: 'a simulated phone in a simulated room: not a measurement of anything real',
  typed: 'sizes typed in by hand',
};

const list = (n: number[]): string => (n.length === 1 ? `${n[0]}` : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);

export type ScanTrust = 'good' | 'check' | 'rough' | 'practice';

/**
 * How far to trust the plan, in one plain sentence, for someone who will not read the rows below it: what was
 * measured, what was guessed, and what to check. A scanner that has not been tried against a tape on real phones
 * cannot claim more than "check one wall".
 */
export function scanVerdict(info: ScanInfo): { trust: ScanTrust; text: string } {
  if (info.sensor === 'simulated') return { trust: 'practice', text: 'A practice scan of a made-up room: it measures nothing real.' };
  if (info.sensor === 'typed') return { trust: 'good', text: 'Drawn from sizes typed in by hand: it is as right as the sizes typed.' };
  const guessed = info.inferredWalls?.length ?? 0;
  const cover = info.wallSupport;
  const unscaled = (info.sensor === 'orientation' || info.sensor === 'motion') && !info.calibration;
  const walls = (n: number[]) => `${n.length === 1 ? 'wall' : 'walls'} ${list(n)}`;
  if (unscaled) return { trust: 'rough', text: 'Rough: the size comes from the phone height that was typed and was not checked with a tape. Measure one wall and calibrate before relying on it.' };
  if ((cover !== undefined && cover < 0.6) || guessed >= 2) {
    return { trust: 'rough', text: `Rough: ${guessed > 0 ? `${walls(info.inferredWalls!)} ${guessed === 1 ? 'was' : 'were'} guessed, not measured` : 'much of the outline was not measured'}. Measure ${guessed === 1 ? 'it' : 'them'} with a tape, or scan again, before relying on this plan.` };
  }
  if (guessed === 1 || (cover !== undefined && cover < 0.85) || (info.rmsM !== undefined && info.rmsM > 0.05)) {
    const why = guessed === 1 ? `${walls(info.inferredWalls!)} was guessed, not measured` : info.rmsM !== undefined && info.rmsM > 0.05 ? `the wall measurements were scattered (${(info.rmsM * 100).toFixed(0)} cm)` : 'part of the outline was not measured';
    return { trust: 'check', text: `Usable with a check: ${why}. Check ${guessed === 1 ? 'that wall' : 'the walls'} with a tape on site.` };
  }
  return { trust: 'good', text: `Good: ${info.walls ? `all ${info.walls} walls` : 'the walls'} were measured${info.calibration ? ' and the scale was checked with a tape' : ''}. ${info.calibration ? 'Spot-check a doorway on site.' : 'Check one wall with a tape: the scanner has not yet been tried against a tape on real phones.'}` };
}

/** The report's rows, in words. Rows for which nothing was recorded are left out rather than shown as blank. */
export function scanQualityRows(info: ScanInfo): { label: string; value: string; warn?: boolean }[] {
  const v = scanVerdict(info);
  const rows: { label: string; value: string; warn?: boolean }[] = [{ label: 'In short', value: v.text, warn: v.trust !== 'good' }, { label: 'Method', value: info.method }];
  if (info.sensor) rows.push({ label: 'Measured by', value: SENSOR[info.sensor], warn: info.sensor === 'simulated' });
  if (info.device) rows.push({ label: 'Device', value: info.device });
  rows.push({ label: 'Captured', value: new Date(info.capturedAt).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' });
  if (info.samples !== undefined) rows.push({ label: 'Measurements', value: info.samples.toLocaleString('en-GB') });
  if (info.wallSupport !== undefined) {
    const pc = Math.round(info.wallSupport * 100);
    rows.push({ label: 'Coverage', value: `${pc} % of the outline is backed by wall measurements`, warn: pc < 80 });
  }
  if (info.rmsM !== undefined) rows.push({ label: 'Wall scatter', value: `${(info.rmsM * 100).toFixed(1)} cm (RMS of the measurements about the fitted walls)`, warn: info.rmsM > 0.05 });
  if (info.inferredWalls && info.walls) {
    const n = info.inferredWalls.length;
    rows.push(n === 0
      ? { label: 'Inferred walls', value: `none: all ${info.walls} walls were measured` }
      : { label: 'Inferred walls', value: `${n === 1 ? 'wall' : 'walls'} ${list(info.inferredWalls)} of ${info.walls} ${n === 1 ? 'was' : 'were'} drawn without measurements behind ${n === 1 ? 'it' : 'them'}: check ${n === 1 ? 'it' : 'them'} on site`, warn: true });
  } else if (info.walls) rows.push({ label: 'Walls', value: `${info.walls}, from the corners as captured` });
  if (info.squared !== undefined) rows.push({ label: 'Corners', value: info.squared ? 'squared to right angles at review' : 'as measured' });
  rows.push(info.calibration
    ? { label: 'Calibration', value: `rescaled ×${info.calibration.scale.toFixed(3)} from one tape measurement (${info.calibration.measuredM.toFixed(2)} m on the plan, ${info.calibration.trueM.toFixed(2)} m true)` }
    : { label: 'Calibration', value: info.sensor === 'typed' ? 'not needed: the sizes were typed' : 'none: the scale is as the sensor measured it', warn: info.sensor === 'orientation' || info.sensor === 'motion' });
  if (info.note) rows.push({ label: 'Note', value: info.note });
  return rows;
}
