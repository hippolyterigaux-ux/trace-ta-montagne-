import Foundation

#if os(iOS)
import WatchConnectivity

/// Reçoit sur l'iPhone les sessions enregistrées par l'app Apple Watch.
final class WatchLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var isPaired = false
    @Published private(set) var isWatchAppInstalled = false
    @Published private(set) var lastSync: Date?

    var onSession: ((RideSession) -> Void)?

    func start() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    /// Transmet à la montre le seuil de saut choisi dans le profil.
    func push(minJumpHeight: Double) {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated else { return }
        try? WCSession.default.updateApplicationContext(["minJumpHeight": minJumpHeight])
    }

    private func refresh(_ session: WCSession) {
        DispatchQueue.main.async {
            self.isPaired = session.isPaired
            self.isWatchAppInstalled = session.isWatchAppInstalled
        }
    }

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        refresh(session)
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        refresh(session)
    }

    func sessionDidBecomeInactive(_ session: WCSession) {}

    func sessionDidDeactivate(_ session: WCSession) {
        session.activate()
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        guard let data = userInfo["session"] as? Data, let ride = SessionCoding.decode(data) else { return }
        DispatchQueue.main.async {
            self.lastSync = Date()
            self.onSession?(ride)
        }
    }
}
#else
final class WatchLink: NSObject, ObservableObject {
    @Published private(set) var isPaired = false
    @Published private(set) var isWatchAppInstalled = false
    @Published private(set) var lastSync: Date?
    var onSession: ((RideSession) -> Void)?
    func start() {}
    func push(minJumpHeight: Double) {}
}
#endif
