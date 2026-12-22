/** What happens to the camera picture. Tested by scanning and then inspecting the network and all browser storage. */
export const CAMERA_PRIVACY = 'The camera picture never leaves this device and is never saved.';

export function CameraPrivacy() {
  return <p className="small muted" data-testid="camera-privacy">{CAMERA_PRIVACY}</p>;
}
