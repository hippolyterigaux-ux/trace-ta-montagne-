import Foundation

/// Sport pratiqué. Tout ce qui dépend du sport (plages de vent, taille d'aile) passe par ce type.
enum Sport: String, Codable, CaseIterable, Identifiable {
    case kite, wing

    var id: String { rawValue }
    var label: String { self == .kite ? "Kite" : "Wing" }
    var symbol: String { self == .kite ? "wind" : "leaf.fill" }
}

/// Un saut détecté : hauteur au-dessus de l'eau et temps de vol.
struct Jump: Codable, Identifiable, Hashable {
    var id = UUID()
    /// Secondes depuis le début de la session.
    var time: TimeInterval
    /// Hauteur en mètres.
    var height: Double
    /// Temps passé en l'air, en secondes.
    var airtime: Double
    var latitude: Double?
    var longitude: Double?
    /// Vitesse juste avant le décollage, en nœuds (si la montre a le GPS).
    var takeoffSpeedKn: Double?
}

enum SessionSource: String, Codable {
    case appleWatch, garmin, demo

    var label: String {
        switch self {
        case .appleWatch: return "Apple Watch"
        case .garmin: return "Garmin"
        case .demo: return "Exemple"
        }
    }
}

struct TrackPoint: Codable, Hashable {
    var lat: Double
    var lon: Double
}

/// Une session sur l'eau, quelle que soit la montre qui l'a enregistrée.
struct RideSession: Codable, Identifiable, Hashable {
    var id = UUID()
    var start: Date
    var duration: TimeInterval
    var sport: Sport
    var source: SessionSource
    var spotId: String?
    var spotName: String?
    var jumps: [Jump]
    var maxSpeedKn: Double?
    var distanceKm: Double?
    var track: [TrackPoint] = []

    var maxHeight: Double { jumps.map(\.height).max() ?? 0 }
    var bestAirtime: Double { jumps.map(\.airtime).max() ?? 0 }
    var averageHeight: Double { jumps.isEmpty ? 0 : jumps.map(\.height).reduce(0, +) / Double(jumps.count) }
}

/// Format d'échange entre la montre et le téléphone.
enum SessionCoding {
    static func encode(_ session: RideSession) -> Data? {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        return try? encoder.encode(session)
    }

    static func decode(_ data: Data) -> RideSession? {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(RideSession.self, from: data)
    }
}
