import Capacitor
import UIKit

/// The web app's container, with the app's own native plug-ins registered (SCAN-23: Space capture).
class BridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SpaceCapturePlugin())
    }
}
