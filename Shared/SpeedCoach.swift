import Foundation

/// Coaching de vitesse : suit la vitesse du bord en cours et dit si l'élan suffit pour sauter haut.
struct SpeedCoach {
    /// Rouge, orange, vert : trop lent, presque, prêt à envoyer.
    enum Level: String {
        case slow, close, ready
    }

    struct Tack: Equatable {
        var max: Double
        var average: Double
    }

    /// Vitesse d'élan visée, en nœuds.
    var target: Double
    /// Bord précédent : vitesse maximale et moyenne.
    private(set) var lastTack: Tack?
    private(set) var currentSpeed = 0.0

    private var history: [(time: Double, speed: Double)] = []
    private var tackHeading: Double?
    private var tackMax = 0.0
    private var tackSum = 0.0
    private var tackCount = 0
    private var turning = 0

    init(target: Double) {
        self.target = target
    }

    /// Ajoute un point GPS : temps (s), vitesse (nœuds), cap (degrés, nil si inconnu).
    mutating func add(time: Double, speedKn: Double, course: Double?) {
        currentSpeed = speedKn
        history.append((time, speedKn))
        if history.count > 120 { history.removeFirst(history.count - 120) }

        guard speedKn > 5, let course else { return }
        guard let heading = tackHeading else {
            tackHeading = course
            return
        }
        var gap = abs(course - heading).truncatingRemainder(dividingBy: 360)
        if gap > 180 { gap = 360 - gap }
        if gap > 90 {
            // Demi-tour confirmé sur trois points : le bord est terminé.
            turning += 1
            if turning >= 3 {
                if tackCount >= 5 { lastTack = Tack(max: tackMax, average: tackSum / Double(tackCount)) }
                tackHeading = course
                tackMax = 0
                tackSum = 0
                tackCount = 0
                turning = 0
            }
            return
        }
        turning = 0
        tackMax = max(tackMax, speedKn)
        tackSum += speedKn
        tackCount += 1
    }

    /// Vitesse moyenne sur les 3 dernières secondes : l'élan disponible maintenant.
    var approachSpeed: Double {
        guard let last = history.last else { return 0 }
        let recent = history.filter { $0.time > last.time - 3 }
        return recent.map(\.speed).reduce(0, +) / Double(recent.count)
    }

    var level: Level {
        let speed = approachSpeed
        if speed >= target { return .ready }
        return speed >= target * 0.8 ? .close : .slow
    }

    /// Vitesse au moment indiqué (le point GPS le plus proche, à 4 s près).
    func speed(at time: Double) -> Double? {
        guard let nearest = history.min(by: { abs($0.time - time) < abs($1.time - time) }),
              abs(nearest.time - time) <= 4 else { return nil }
        return nearest.speed
    }

    /// Vitesse d'élan à viser : celle des meilleurs sauts déjà faits, sinon une valeur de départ par sport.
    static func target(from jumps: [Jump], sport: Sport) -> Double {
        let timed = jumps.filter { $0.takeoffSpeedKn != nil }.sorted { $0.height > $1.height }
        guard timed.count >= 3 else { return sport == .kite ? 18 : 14 }
        let best = timed.prefix(max(1, timed.count / 3)).compactMap(\.takeoffSpeedKn)
        return best.reduce(0, +) / Double(best.count)
    }

    /// Ce que la vitesse d'élan a changé sur une session : vitesse des plus hauts sauts contre celle des plus petits.
    static func insight(for jumps: [Jump]) -> (top: Double, low: Double)? {
        let timed = jumps.filter { $0.takeoffSpeedKn != nil }.sorted { $0.height > $1.height }
        guard timed.count >= 6 else { return nil }
        let third = timed.count / 3
        let top = timed.prefix(third).compactMap(\.takeoffSpeedKn)
        let low = timed.suffix(third).compactMap(\.takeoffSpeedKn)
        return (top.reduce(0, +) / Double(top.count), low.reduce(0, +) / Double(low.count))
    }
}
