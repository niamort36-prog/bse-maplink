import Capacitor
import CoreTelephony
import Network

/// Réseau en cours (D136) : « wifi », « none », ou la génération (« EDGE », « 4G », « 5G »…). Aucune permission ;
/// ni numéro, ni opérateur, ni antenne.
@objc(MobileNetworkPlugin)
public class MobileNetworkPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MobileNetworkPlugin"
    public let jsName = "MobileNetwork"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "get", returnType: CAPPluginReturnPromise)
    ]
    private let monitor = NWPathMonitor()
    private let telephony = CTTelephonyNetworkInfo()

    override public func load() {
        monitor.start(queue: DispatchQueue(label: "fr.bravosierraevents.maplink.network"))
    }

    deinit {
        monitor.cancel()
    }

    @objc func get(_ call: CAPPluginCall) {
        call.resolve(["network": current()])
    }

    private func current() -> String {
        let path = monitor.currentPath
        if path.status != .satisfied { return "none" }
        if path.usesInterfaceType(.wifi) { return "wifi" }
        if !path.usesInterfaceType(.cellular) { return "other" }
        guard let radios = telephony.serviceCurrentRadioAccessTechnology,
              let radio = telephony.dataServiceIdentifier.flatMap({ radios[$0] }) ?? radios.values.first
        else { return "cellular" }
        switch radio {
        case CTRadioAccessTechnologyNR, CTRadioAccessTechnologyNRNSA: return "5G"
        case CTRadioAccessTechnologyLTE: return "4G"
        case CTRadioAccessTechnologyHSDPA, CTRadioAccessTechnologyHSUPA: return "H"
        case CTRadioAccessTechnologyEdge: return "EDGE"
        case CTRadioAccessTechnologyGPRS: return "GPRS"
        case CTRadioAccessTechnologyCDMA1x: return "2G"
        case CTRadioAccessTechnologyWCDMA, CTRadioAccessTechnologyCDMAEVDORev0, CTRadioAccessTechnologyCDMAEVDORevA,
             CTRadioAccessTechnologyCDMAEVDORevB, CTRadioAccessTechnologyeHRPD: return "3G"
        default: return "cellular"
        }
    }
}
