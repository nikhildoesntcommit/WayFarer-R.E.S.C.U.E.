/**
 * SCAN-23. The iPhone app's Space capture (ios/App/App/SpaceCapturePlugin.swift). Present only inside the native shell;
 * @capacitor/core is loaded only there, so the web app does not carry it.
 */
export interface SpaceCaptureResult { json?: string; cancelled?: boolean }
/** `lidar`: RoomPlan measures the rooms; otherwise ARKit's camera tracking and the corners the person marks */
export interface SpaceCaptureSupport { available: boolean; lidar?: boolean; reason?: string }
interface SpaceCapturePlugin {
  isAvailable(): Promise<SpaceCaptureSupport>;
  capture(options?: { continues?: string }): Promise<SpaceCaptureResult>;
}

/** True inside the iOS (or Android) app shell. */
export function nativeShell(): boolean {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}

/**
 * The plug-in, in a wrapper: Capacitor's plug-in is a proxy that answers to every name, `then` too, so a promise of the bare
 * plug-in is taken for a promise itself and never settles.
 */
let plugin: Promise<{ api: SpaceCapturePlugin }> | null = null;
async function spaceCapture(): Promise<{ api: SpaceCapturePlugin }> {
  plugin ??= import('@capacitor/core').then(({ registerPlugin }) => ({ api: registerPlugin<SpaceCapturePlugin>('SpaceCapture') }));
  return plugin;
}

/** Whether Space capture can run here, and if not, why (in words). */
export async function spaceCaptureAvailable(): Promise<SpaceCaptureSupport> {
  if (!nativeShell()) return { available: false, reason: 'The full scan runs in the WayFarer iPhone app.' };
  try {
    return await (await spaceCapture()).api.isAvailable();
  } catch {
    return { available: false, reason: 'This version of the app has no Space capture.' };
  }
}

export async function runSpaceCapture(options?: { continues?: string }): Promise<SpaceCaptureResult> {
  return (await spaceCapture()).api.capture(options);
}
