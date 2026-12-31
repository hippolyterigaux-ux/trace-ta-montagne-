import Foundation

/// Détecte les sauts dans une série d'altitudes (baromètre d'une montre ou altitude fusionnée).
///
/// Principe : on suit le niveau de l'eau (ligne de base lente). Quand l'altitude décolle
/// nettement de cette ligne, un vol commence ; il se termine au retour près de l'eau.
/// La hauteur du saut est le sommet atteint au-dessus de la ligne de base au décollage.
struct JumpDetector {
    struct Config {
        /// Écart au-dessus de l'eau qui déclenche un vol (m).
        var takeoff = 0.8
        /// Écart en dessous duquel on considère que le rider a reposé (m).
        var landing = 0.35
        /// Hauteur minimale pour compter un saut (m).
        var minHeight = 1.0
        /// Temps de vol minimal et maximal (s).
        var minAirtime = 0.8
        var maxAirtime = 14.0
        /// Constante de temps du suivi du niveau de l'eau (s).
        var baselineTau = 8.0
        /// Une chute brutale sous la ligne de base (capteur immergé à la réception) est ignorée (m).
        var submergedDrop = 1.5
    }

    private struct Flight {
        var start: Double
        var base: Double
        var peak: Double
    }

    var config = Config()
    private var baseline: Double?
    private var lastTime: Double?
    private var flight: Flight?

    init(config: Config = Config()) {
        self.config = config
    }

    /// Vrai entre le décollage et la réception.
    var isAirborne: Bool { flight != nil }

    /// Ajoute un échantillon. Renvoie un saut au moment où la réception est détectée.
    mutating func add(time t: Double, altitude h: Double) -> Jump? {
        guard let base = baseline, let previous = lastTime else {
            baseline = h
            lastTime = t
            return nil
        }
        let dt = max(0, t - previous)
        lastTime = t

        if var f = flight {
            f.peak = max(f.peak, h)
            flight = f
            if h - f.base < config.landing {
                flight = nil
                let height = f.peak - f.base
                let airtime = t - f.start
                if height >= config.minHeight && airtime >= config.minAirtime {
                    return Jump(time: f.start, height: height, airtime: airtime)
                }
                return nil
            }
            if t - f.start > config.maxAirtime {
                // Trop long pour un saut : le niveau de référence a changé (marche sur la plage, météo).
                flight = nil
                baseline = h
            }
            return nil
        }

        if h - base > config.takeoff {
            flight = Flight(start: previous, base: base, peak: h)
            return nil
        }
        if h > base - config.submergedDrop {
            baseline = base + (h - base) * min(1, dt / config.baselineTau)
        }
        return nil
    }

    /// Analyse une série complète (import de fichier).
    static func detect(times: [Double], altitudes: [Double], config: Config = Config()) -> [Jump] {
        var detector = JumpDetector(config: config)
        var jumps: [Jump] = []
        for (t, h) in zip(times, altitudes) {
            if let jump = detector.add(time: t, altitude: h) { jumps.append(jump) }
        }
        return jumps
    }
}
