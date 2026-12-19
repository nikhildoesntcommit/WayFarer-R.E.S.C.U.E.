/** What happens to the camera picture. Checked by `e2e/scanprivacy.spec.ts`, which scans and then inspects the network and all browser storage. */
export const CAMERA_PRIVACY = 'The camera picture never leaves this device and is never saved.';

export function CameraPrivacy() {
  return <p className="small muted" data-testid="camera-privacy">{CAMERA_PRIVACY}</p>;
}
