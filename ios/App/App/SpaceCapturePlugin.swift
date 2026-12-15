import ARKit
import Capacitor
import Foundation
import RoomPlan

/// SCAN-23. The web app's door to RoomPlan: `SpaceCapture.isAvailable()` and `SpaceCapture.capture()`
/// (src/scan/roomplan/native.ts). Capture resolves with `{ json }` (the capture file's text) or `{ cancelled: true }`.
@objc(SpaceCapturePlugin)
public class SpaceCapturePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SpaceCapturePlugin"
    public let jsName = "SpaceCapture"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capture", returnType: CAPPluginReturnPromise),
    ]

    @objc func isAvailable(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *) else {
            call.resolve(["available": false, "reason": "Scanning needs iOS 17 or later."])
            return
        }
        // with LiDAR, RoomPlan measures the rooms; without it, ARKit's camera tracking and the corners the person marks
        if RoomCaptureSession.isSupported || ARWorldTrackingConfiguration.isSupported {
            call.resolve(["available": true, "lidar": RoomCaptureSession.isSupported])
        } else {
            call.resolve(["available": false, "reason": "This device does not support AR."])
        }
    }

    @objc func capture(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *), ARWorldTrackingConfiguration.isSupported else {
            call.reject("Scanning needs an iPhone or iPad with AR on iOS 17 or later.")
            return
        }
        DispatchQueue.main.async {
            let vc = SpaceCaptureController()
            vc.continues = call.getString("continues")
            vc.modalPresentationStyle = .fullScreen
            vc.onFinish = { [weak vc] result in
                vc?.dismiss(animated: true)
                switch result {
                case .none: call.resolve(["cancelled": true])
                case .some(.success(let json)): call.resolve(["json": json])
                case .some(.failure(let error)): call.reject("The scan could not be made into a plan: \(error.localizedDescription)")
                }
            }
            self.bridge?.viewController?.present(vc, animated: true)
        }
    }
}
