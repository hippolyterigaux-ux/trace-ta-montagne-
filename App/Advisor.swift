import SwiftUI

/// Traduit une prévision en décision : est-ce que ça navigue, et avec quelle aile.
enum Advisor {
    enum Verdict {
        case tooLight, light, good, strong, tooStrong, wrongDirection

        var label: String {
            switch self {
            case .tooLight: return "Pas assez de vent"
            case .light: return "Vent léger"
            case .good: return "Ça navigue"
            case .strong: return "Vent fort"
            case .tooStrong: return "Trop fort"
            case .wrongDirection: return "Mauvaise orientation"
            }
        }

        var color: Color {
            switch self {
            case .good: return Theme.good
            case .light, .strong: return Theme.warn
            case .tooStrong, .wrongDirection: return Theme.coral
            case .tooLight: return Theme.muted
            }
        }
    }

    /// Plage utilisable en nœuds : (minimum en grande aile, début du confort, début du vent fort, limite).
    static func range(_ sport: Sport) -> (min: Double, comfort: Double, strong: Double, max: Double) {
        sport == .kite ? (10, 13, 30, 38) : (9, 12, 28, 35)
    }

    static func verdict(wind: Double, direction: Double?, spot: Spot, sport: Sport) -> Verdict {
        let r = range(sport)
        if wind < r.min { return .tooLight }
        if wind > r.max { return .tooStrong }
        if let direction, !spot.works(direction: direction) { return .wrongDirection }
        if wind < r.comfort { return .light }
        if wind >= r.strong { return .strong }
        return .good
    }

    /// Note de 0 à 3 étoiles pour une case du tableau de prévision.
    static func stars(wind: Double?, gust: Double?, direction: Double?, spot: Spot, sport: Sport) -> Int {
        guard let wind else { return 0 }
        switch verdict(wind: wind, direction: direction, spot: spot, sport: sport) {
        case .tooLight, .tooStrong: return 0
        case .wrongDirection, .light: return 1
        case .strong: return 2
        case .good:
            // Un vent très rafaleux coûte une étoile.
            if let gust, gust > wind * 1.6, gust - wind > 10 { return 2 }
            return 3
        }
    }

    /// Surface conseillée en m² pour un twin-tip (kite) ou un foil (wing).
    static func sailSize(wind: Double, weight: Double, sport: Sport) -> Double {
        guard wind > 0 else { return 0 }
        switch sport {
        case .kite: return min(17, max(5, (weight * 2.3 / wind).rounded()))
        case .wing: return min(7, max(2.5, (weight * 1.1 / wind * 2).rounded() / 2))
        }
    }

    /// Conseil d'aile : la plus proche dans le quiver du rider s'il en a un, sinon la surface théorique.
    static func sailAdvice(wind: Double, profile: Profile, sport: Sport) -> String {
        let ideal = sailSize(wind: wind, weight: profile.weight, sport: sport)
        let quiver = sport == .kite ? profile.kiteSizes : profile.wingSizes
        func text(_ size: Double) -> String {
            size == size.rounded() ? "\(Int(size)) m²" : String(format: "%.1f m²", size).replacingOccurrences(of: ".", with: ",")
        }
        if let owned = quiver.min(by: { abs($0 - ideal) < abs($1 - ideal) }) {
            return abs(owned - ideal) <= (sport == .kite ? 1.5 : 0.75)
                ? "Sors ta \(text(owned))"
                : "Idéal \(text(ideal)), ta plus proche est la \(text(owned))"
        }
        return "Aile de \(text(ideal))"
    }
}
