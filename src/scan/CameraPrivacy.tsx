/**
 * SCAN-22. What happens to the camera picture, said before any camera is opened. The statement is checked by
 * `e2e/scanprivacy.spec.ts`, which scans with a camera and then inspects the network and every kind of browser storage.
 */
export const CAMERA_PRIVACY =
  'The camera picture never leaves this device and is never saved. Each frame is measured in memory and thrown away; ' +
  'only the measured positions of the walls, corners, doorways and floor are kept, as part of the plan.';

export function CameraPrivacy() {
  return (
    <p className="callout small" data-testid="camera-privacy" role="note">
      <strong>Camera privacy.</strong> {CAMERA_PRIVACY}
    </p>
  );
}
