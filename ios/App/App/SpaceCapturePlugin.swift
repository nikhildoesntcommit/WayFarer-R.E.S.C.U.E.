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
        if #available(iOS 17.0, *) {
            if RoomCaptureSession.isSupported {
                call.resolve(["available": true])
            } else {
                call.resolve(["available": false, "reason": "This iPhone or iPad has no LiDAR scanner, which Space capture needs."])
            }
        } else {
            call.resolve(["available": false, "reason": "Space capture needs iOS 17 or later."])
        }
    }

    @objc func capture(_ call: CAPPluginCall) {
        guard #available(iOS 17.0, *), RoomCaptureSession.isSupported else {
            call.reject("Space capture needs an iPhone or iPad with LiDAR on iOS 17 or later.")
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
                case .some(.failure(let error)): call.reject("The rooms could not be joined: \(error.localizedDescription)")
                }
            }
            self.bridge?.viewController?.present(vc, animated: true)
        }
    }
}
