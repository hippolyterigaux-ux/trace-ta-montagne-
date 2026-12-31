import Foundation

@MainActor
final class SessionStore: ObservableObject {
    @Published private(set) var sessions: [RideSession] = []

    init() {
        if let saved = Disk.load([RideSession].self, from: "sessions.json") {
            sessions = saved
        } else {
            sessions = [DemoData.session()]
        }
    }

    var record: Jump? {
        sessions.filter { $0.source != .demo }.flatMap(\.jumps).max { $0.height < $1.height }
    }

    var realSessions: [RideSession] { sessions.filter { $0.source != .demo } }

    /// Paliers de hauteur à franchir, du premier vrai saut au club des 20 m.
    static let milestones: [Double] = [3, 5, 8, 10, 15, 20]

    func add(_ session: RideSession) {
        guard !sessions.contains(where: { $0.id == session.id }) else { return }
        sessions.append(session)
        sessions.sort { $0.start > $1.start }
        save()
    }

    func update(_ session: RideSession) {
        guard let index = sessions.firstIndex(where: { $0.id == session.id }) else { return }
        sessions[index] = session
        save()
    }

    func delete(_ session: RideSession) {
        sessions.removeAll { $0.id == session.id }
        save()
    }

    /// Importe une activité exportée de Garmin Connect et la rattache au spot le plus proche.
    func importFIT(at url: URL, profile: Profile, spots: [Spot]) throws -> RideSession {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let activity = try FITParser.parse(try Data(contentsOf: url))
        var session = RideSession(fit: activity, fallbackSport: profile.mainSport, minJumpHeight: profile.minJumpHeight)
        if let first = session.track.first {
            let nearest = spots.min { a, b in
                RideSession.haversine(a.lat, a.lon, first.lat, first.lon) < RideSession.haversine(b.lat, b.lon, first.lat, first.lon)
            }
            if let nearest, RideSession.haversine(nearest.lat, nearest.lon, first.lat, first.lon) < 15_000 {
                session.spotId = nearest.id
                session.spotName = nearest.name
            }
        }
        add(session)
        return session
    }

    private func save() { Disk.save(sessions, to: "sessions.json") }
}

/// Données d'exemple, clairement étiquetées dans l'interface.
enum DemoData {
    /// Profil d'altitude d'un saut de kite : montée rapide, plané, descente plus lente.
    static func jumpProfile(height: Double, airtime: Double, at t: Double) -> Double {
        let x = t / airtime
        guard x > 0, x < 1 else { return 0 }
        let rise = 0.38
        return x < rise ? height * sin(x / rise * .pi / 2) : height * pow(cos((x - rise) / (1 - rise) * .pi / 2), 1.3)
    }

    /// Fabrique une altitude simulée à 10 Hz, puis la passe dans le vrai détecteur de sauts.
    static func session() -> RideSession {
        var random = SeededRandom(seed: 2026)
        let duration = 72.0 * 60
        let rate = 10.0
        var planned: [(start: Double, height: Double, airtime: Double)] = []
        var t = 240.0
        while t < duration - 120 {
            let height = Double.random(in: 1.6...9.4, using: &random)
            planned.append((t, height, 1.6 + height * 0.42 + Double.random(in: -0.3...0.4, using: &random)))
            t += Double.random(in: 110...330, using: &random)
        }
        var times: [Double] = []
        var altitudes: [Double] = []
        for i in 0..<Int(duration * rate) {
            let now = Double(i) / rate
            var altitude = 0.12 * sin(now * 1.9) + 0.08 * sin(now * 0.31) + Double.random(in: -0.07...0.07, using: &random)
            if let jump = planned.first(where: { now >= $0.start && now < $0.start + $0.airtime }) {
                altitude += jumpProfile(height: jump.height, airtime: jump.airtime, at: now - jump.start)
            }
            times.append(now)
            altitudes.append(altitude)
        }
        var jumps = JumpDetector.detect(times: times, altitudes: altitudes)
        for j in jumps.indices {
            jumps[j].takeoffSpeedKn = 15 + jumps[j].height * 1.05 + Double.random(in: -2...2, using: &random)
        }
        let start = Calendar.current.date(byAdding: .day, value: -2, to: Date()) ?? Date()
        return RideSession(start: start, duration: duration, sport: .kite, source: .demo,
                           spotId: "la-franqui", spotName: "La Franqui", jumps: jumps,
                           maxSpeedKn: 27.4, distanceKm: 31.6)
    }
}
