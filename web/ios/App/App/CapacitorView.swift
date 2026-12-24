import SwiftUI
import Capacitor

/// Pont Capacitor avec les modules propres à l'app (ceux des paquets npm s'enregistrent seuls).
class BridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(MobileNetworkPlugin())
    }
}

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        BridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
