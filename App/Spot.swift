import Foundation
import CoreLocation
import SwiftUI

struct Spot: Codable, Identifiable, Hashable {
    let id: String
    let name: String
    let area: String
    let country: String
    let cc: String
    let lat: Double
    let lon: Double
    /// Directions de vent qui fonctionnent (N, NE, E, SE, S, SW, W, NW).
    let dirs: [String]
    /// flat, chop, waves ou mixed.
    let water: String
    /// 1 = accessible aux débutants, 2 = intermédiaire, 3 = experts.
    let level: Int
    let months: [Int]
    let kite: Bool
    let wing: Bool
    let desc: String
    let hazards: String
    let windguruId: Int?

    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lon) }

    var flag: String {
        cc.unicodeScalars.compactMap { UnicodeScalar(127397 + $0.value) }.map(String.init).joined()
    }

    var waterLabel: String {
        switch water {
        case "flat": return "Eau plate"
        case "chop": return "Clapot"
        case "waves": return "Vagues"
        default: return "Plat et vagues"
        }
    }

    var levelLabel: String {
        switch level {
        case 1: return "Tous niveaux"
        case 2: return "Intermédiaire"
        default: return "Experts"
        }
    }

    var windguruURL: URL? {
        windguruId.flatMap { URL(string: "https://www.windguru.cz/\($0)") }
    }

    func supports(_ sport: Sport) -> Bool { sport == .kite ? kite : wing }

    /// Vrai si le vent vient d'une direction qui marche sur ce spot (tolérance d'un demi-secteur).
    func works(direction: Double) -> Bool {
        dirs.contains { Compass.gap(Compass.degrees($0), direction) <= 33 }
    }

    func distanceKm(to other: CLLocationCoordinate2D) -> Double {
        CLLocation(latitude: lat, longitude: lon)
            .distance(from: CLLocation(latitude: other.latitude, longitude: other.longitude)) / 1000
    }
}

/// Vent mesuré par le modèle à l'instant présent, pour les pastilles de la carte.
struct LiveWind: Hashable {
    var speed: Double
    var gust: Double
    var direction: Double
}

@MainActor
final class SpotStore: ObservableObject {
    @Published private(set) var spots: [Spot] = []
    @Published private(set) var live: [String: LiveWind] = [:]
    @Published var favorites: Set<String> {
        didSet { UserDefaults.standard.set(Array(favorites), forKey: "favoriteSpots") }
    }
    @Published private(set) var liveError: String?

    init() {
        favorites = Set(UserDefaults.standard.stringArray(forKey: "favoriteSpots") ?? [])
        if let url = Bundle.main.url(forResource: "spots", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let decoded = try? JSONDecoder().decode([Spot].self, from: data) {
            spots = decoded
        }
    }

    func spot(_ id: String?) -> Spot? {
        guard let id else { return nil }
        return spots.first { $0.id == id }
    }

    func toggleFavorite(_ spot: Spot) {
        if favorites.contains(spot.id) { favorites.remove(spot.id) } else { favorites.insert(spot.id) }
    }

    /// Charge le vent actuel de tous les spots en une seule requête.
    func refreshLive() async {
        guard !spots.isEmpty else { return }
        do {
            let winds = try await OpenMeteo.currentWind(for: spots.map { ($0.lat, $0.lon) })
            var result: [String: LiveWind] = [:]
            for (spot, wind) in zip(spots, winds) { result[spot.id] = wind }
            live = result
            liveError = nil
        } catch {
            liveError = "Vent en direct indisponible. Vérifie ta connexion."
        }
    }
}
