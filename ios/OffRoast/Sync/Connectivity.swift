import Network
import Observation

/// Whether the device has a usable network path, so the app can sync as soon as it comes back.
@Observable
final class Connectivity {
    private(set) var isConnected = true

    func monitor() async {
        for await path in NWPathMonitor() {
            isConnected = path.status == .satisfied
        }
    }
}
