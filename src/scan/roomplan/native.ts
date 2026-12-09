/**
 * SCAN-23. The iPhone app's Space capture (ios/App/App/SpaceCapturePlugin.swift). Present only inside the native shell;
 * @capacitor/core is loaded only there, so the web app does not carry it.
 */
export interface SpaceCaptureResult { json?: string; cancelled?: boolean }
interface SpaceCapturePlugin {
  isAvailable(): Promise<{ available: boolean; reason?: string }>;
  capture(options?: { continues?: string }): Promise<SpaceCaptureResult>;
}

/** True inside the iOS (or Android) app shell. */
export function nativeShell(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

let plugin: Promise<SpaceCapturePlugin> | null = null;
async function spaceCapture(): Promise<SpaceCapturePlugin> {
  plugin ??= import('@capacitor/core').then(({ registerPlugin }) => registerPlugin<SpaceCapturePlugin>('SpaceCapture'));
  return plugin;
}

/** Whether Space capture can run here, and if not, why (in words). */
export async function spaceCaptureAvailable(): Promise<{ available: boolean; reason?: string }> {
  if (!nativeShell()) return { available: false, reason: 'Space capture runs in the WayFarer iPhone app, on an iPhone or iPad with LiDAR.' };
  try {
    return await (await spaceCapture()).isAvailable();
  } catch {
    return { available: false, reason: 'This version of the app has no Space capture.' };
  }
}

export async function runSpaceCapture(options?: { continues?: string }): Promise<SpaceCaptureResult> {
  return (await spaceCapture()).capture(options);
}
