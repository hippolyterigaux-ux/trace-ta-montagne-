import Foundation

/// Fusionne l'accéléromètre (rapide, mais qui dérive) et le baromètre (lent, mais stable)
/// pour suivre l'altitude du poignet à haute fréquence.
struct AltitudeFusion {
    private(set) var altitude = 0.0
    private(set) var verticalSpeed = 0.0
    /// Erreur constante estimée de l'accéléromètre (m/s²), à ajouter à la mesure.
    private(set) var accelBias = 0.0
    private var ready = false

    /// Nouvelle altitude barométrique relative (m), environ une fois par seconde.
    /// Chaque mesure recale l'altitude, la vitesse et le biais de l'accéléromètre.
    mutating func setBarometer(_ z: Double) {
        guard ready else {
            altitude = z
            ready = true
            return
        }
        let error = z - altitude
        altitude += 0.6 * error
        verticalSpeed += 0.4 * error
        accelBias += 0.08 * error
    }

    /// Accélération verticale hors gravité, positive vers le haut (m/s²), et pas de temps (s).
    mutating func addAcceleration(up a: Double, dt: Double) {
        guard ready, dt > 0, dt < 0.5 else { return }
        verticalSpeed += (a + accelBias) * dt
        altitude += verticalSpeed * dt
    }
}

/// Chaîne complète côté montre : capteurs → altitude fusionnée → sauts.
///
/// L'altitude fusionnée sert à repérer le décollage et la réception. La hauteur est ensuite
/// recalculée en intégrant deux fois l'accéléromètre sur la durée du vol, en imposant que le
/// rider reparte de l'eau et y revienne : cette contrainte annule l'erreur de vitesse initiale,
/// principale source de dérive.
struct JumpTracker {
    private var fusion = AltitudeFusion()
    private var detector: JumpDetector
    private var samples: [(time: Double, up: Double)] = []
    private var lastTime: Double?
    private var counter = 0
    /// Biais de l'accéléromètre lissé pendant que le rider est sur l'eau (figé pendant les vols).
    private var ridingBias = 0.0

    init(minHeight: Double = 1.0) {
        var config = JumpDetector.Config()
        config.minHeight = minHeight * 0.7 // marge : la hauteur finale est recalculée plus bas
        detector = JumpDetector(config: config)
        self.minHeight = minHeight
    }

    private let minHeight: Double

    var altitude: Double { fusion.altitude }
    var isAirborne: Bool { detector.isAirborne }

    mutating func barometer(_ z: Double) {
        fusion.setBarometer(z)
    }

    /// Ajoute une mesure d'accélération verticale (m/s², positive vers le haut).
    /// Renvoie un saut à la réception.
    mutating func motion(time t: Double, up a: Double) -> Jump? {
        defer { lastTime = t }
        guard let previous = lastTime else { return nil }
        fusion.addAcceleration(up: a, dt: t - previous)
        samples.append((t, a))
        if let first = samples.first, t - first.time > 24 {
            samples.removeFirst(samples.count / 4)
        }
        counter += 1
        if !detector.isAirborne { ridingBias += (fusion.accelBias - ridingBias) * 0.01 }
        guard counter % 5 == 0, var jump = detector.add(time: t, altitude: fusion.altitude) else { return nil }
        if let refined = inertialFlight(from: jump.time - 0.6, to: t),
           refined.height > jump.height * 0.6, refined.height < jump.height * 1.8 {
            jump.height = refined.height
            jump.airtime = refined.airtime
        }
        return jump.height >= minHeight ? jump : nil
    }

    /// Double intégration de l'accélération entre deux instants où le rider est sur l'eau.
    private func inertialFlight(from start: Double, to end: Double) -> (height: Double, airtime: Double)? {
        let window = samples.filter { $0.time >= start && $0.time <= end }
        guard window.count > 10, let first = window.first, let last = window.last else { return nil }
        var speed = 0.0
        var height = 0.0
        var heights: [(Double, Double)] = []
        var previous = first.time
        for sample in window.dropFirst() {
            let dt = sample.time - previous
            previous = sample.time
            speed += (sample.up + ridingBias) * dt
            height += speed * dt
            heights.append((sample.time, height))
        }
        // Le vol finit au même niveau qu'il a commencé : on retire l'erreur qui croît linéairement.
        let span = last.time - first.time
        let corrected = heights.map { ($0.0, $0.1 - height * ($0.0 - first.time) / span) }
        guard let top = corrected.map(\.1).max() else { return nil }
        // Temps de vol : durée passée nettement au-dessus de l'eau.
        let airborne = corrected.filter { $0.1 > 0.3 }
        let airtime = (airborne.last?.0 ?? 0) - (airborne.first?.0 ?? 0)
        return (top, airtime)
    }
}
