import Foundation

struct Rider: Identifiable, Hashable {
    let id: String
    let name: String
    let homeSpotId: String
    let sports: [Sport]
    /// Teinte de l'avatar, de 0 à 1.
    let hue: Double

    var initials: String {
        name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().uppercased()
    }
}

struct Post: Codable, Identifiable, Hashable {
    var id: UUID
    var riderId: String
    var date: Date
    var spotId: String?
    var spotName: String
    var sport: Sport
    var maxHeight: Double
    var jumpCount: Int
    var bestAirtime: Double
    var windKn: Double?
    var gear: String?
    var text: String
    var likes: Int
}

struct Ranking: Identifiable, Hashable {
    let rider: Rider
    let height: Double
    let spotName: String
    var id: String { rider.id }
}

/// Couche communauté. Cette version garde tout sur le téléphone : les riders et leurs sessions
/// sont des exemples, seules tes propres publications sont réelles. L'interface de ce store
/// (fil, abonnements, likes, classement) est celle qu'un serveur devra fournir.
@MainActor
final class SocialStore: ObservableObject {
    static let me = "me"

    private struct Saved: Codable {
        var posts: [Post] = []
        var liked: Set<UUID> = []
        var following: Set<String> = ["maelle", "tom", "ines"]
    }

    let riders: [Rider] = [
        Rider(id: "maelle", name: "Maëlle Riou", homeSpotId: "la-franqui", sports: [.kite], hue: 0.52),
        Rider(id: "tom", name: "Tom Garrec", homeSpotId: "la-torche", sports: [.kite, .wing], hue: 0.08),
        Rider(id: "ines", name: "Inès Barbier", homeSpotId: "lalmanarre", sports: [.wing], hue: 0.78),
        Rider(id: "lukas", name: "Lukas Brandt", homeSpotId: "blouberg-kite-beach", sports: [.kite], hue: 0.62),
        Rider(id: "sofia", name: "Sofia Marín", homeSpotId: "tarifa-los-lances", sports: [.kite, .wing], hue: 0.95),
        Rider(id: "yanis", name: "Yanis Kaddour", homeSpotId: "lagune-de-dakhla", sports: [.kite], hue: 0.33),
        Rider(id: "clara", name: "Clara Wijnen", homeSpotId: "brouwersdam", sports: [.kite], hue: 0.15),
        Rider(id: "noah", name: "Noah Peters", homeSpotId: "hood-river", sports: [.wing], hue: 0.44),
        Rider(id: "jade", name: "Jade Lefort", homeSpotId: "lac-de-monteynard", sports: [.wing], hue: 0.70),
    ]

    @Published private var saved: Saved {
        didSet { Disk.save(saved, to: "social.json") }
    }
    private let examples: [Post]

    init() {
        saved = Disk.load(Saved.self, from: "social.json") ?? Saved()
        let now = Date()
        // (rider, heures écoulées, spot, nom du spot, sport, hauteur, sauts, temps de vol, vent, matériel, texte, likes)
        let rows: [(String, Double, String, String, Sport, Double, Int, Double, Double, String, String, Int)] = [
            ("lukas", 3, "blouberg-kite-beach", "Blouberg, Kite Beach", .kite, 21.4, 34, 9.8, 36, "Kite 8 m²", "Cape Doctor à 36 nœuds, kickers parfaits devant Dolphin. Nouveau record perso.", 212),
            ("maelle", 5, "la-franqui", "La Franqui", .kite, 12.7, 41, 6.9, 31, "Kite 7 m²", "Tramontane bien établie tout l'après-midi, plan d'eau lisse au bord.", 64),
            ("ines", 9, "lalmanarre", "L'Almanarre", .wing, 2.6, 18, 2.4, 22, "Wing 4 m², foil 850", "Premiers vrais sauts en wing, les réceptions commencent à tenir.", 38),
            ("sofia", 20, "tarifa-los-lances", "Tarifa, Los Lances", .kite, 15.2, 27, 7.6, 33, "Kite 7 m²", "Levante fort et rafaleux, fallait choisir ses moments.", 97),
            ("tom", 26, "la-torche", "La Torche", .wing, 3.4, 22, 2.9, 27, "Wing 3,5 m²", "Houle de 2 m et vent side. Du saut sur les rampes, du surf au retour.", 45),
            ("noah", 31, "hood-river", "Hood River", .wing, 4.1, 30, 3.3, 28, "Wing 3 m²", "Thermique d'ouest contre le courant, des rampes partout sur le fleuve.", 71),
            ("yanis", 44, "lagune-de-dakhla", "Lagune de Dakhla", .kite, 13.9, 52, 7.1, 28, "Kite 9 m²", "Speed spot à marée basse, miroir total. 52 sauts dans la session.", 83),
            ("clara", 50, "brouwersdam", "Brouwersdam", .kite, 16.8, 29, 8.2, 38, "Kite 7 m²", "Tempête de sud-ouest sur la digue. Froid mais énorme.", 120),
            ("jade", 70, "lac-de-monteynard", "Lac de Monteynard", .wing, 2.2, 14, 2.1, 19, "Wing 5 m²", "Thermique de nord réglé à 14 h comme toujours.", 29),
            ("maelle", 96, "gruissan-plage-des-chalets", "Gruissan, plage des Chalets", .kite, 10.3, 36, 5.8, 26, "Kite 9 m²", "Session du matin avant que ça monte trop.", 41),
            ("tom", 120, "wissant", "Wissant", .kite, 9.1, 19, 5.2, 24, "Kite 10 m²", "Sud-ouest propre entre les deux caps.", 33),
        ]
        examples = rows.enumerated().map { index, row in
            Post(id: UUID(uuidString: String(format: "00000000-0000-4000-8000-%012d", index + 1)) ?? UUID(),
                 riderId: row.0, date: now.addingTimeInterval(-row.1 * 3600), spotId: row.2, spotName: row.3,
                 sport: row.4, maxHeight: row.5, jumpCount: row.6, bestAirtime: row.7, windKn: row.8,
                 gear: row.9, text: row.10, likes: row.11)
        }
    }

    var following: Set<String> { saved.following }

    func rider(_ id: String, profile: Profile) -> Rider {
        if id == Self.me {
            return Rider(id: Self.me, name: profile.name, homeSpotId: profile.homeSpotId ?? "", sports: [profile.mainSport], hue: 0.5)
        }
        return riders.first { $0.id == id } ?? Rider(id: id, name: "Rider", homeSpotId: "", sports: [], hue: 0.5)
    }

    func isExample(_ post: Post) -> Bool { post.riderId != Self.me }

    func feed(followingOnly: Bool, sport: Sport?) -> [Post] {
        (saved.posts + examples)
            .filter { !followingOnly || $0.riderId == Self.me || saved.following.contains($0.riderId) }
            .filter { sport == nil || $0.sport == sport }
            .sorted { $0.date > $1.date }
    }

    func isLiked(_ post: Post) -> Bool { saved.liked.contains(post.id) }

    func likeCount(_ post: Post) -> Int { post.likes + (isLiked(post) ? 1 : 0) }

    func toggleLike(_ post: Post) {
        if saved.liked.contains(post.id) { saved.liked.remove(post.id) } else { saved.liked.insert(post.id) }
    }

    func toggleFollow(_ riderId: String) {
        if saved.following.contains(riderId) { saved.following.remove(riderId) } else { saved.following.insert(riderId) }
    }

    func hasShared(_ session: RideSession) -> Bool { saved.posts.contains { $0.id == session.id } }

    func share(_ session: RideSession, text: String, windKn: Double?, gear: String?) {
        guard !hasShared(session) else { return }
        saved.posts.append(Post(id: session.id, riderId: Self.me, date: session.start, spotId: session.spotId,
                                spotName: session.spotName ?? "Spot non renseigné", sport: session.sport,
                                maxHeight: session.maxHeight, jumpCount: session.jumps.count,
                                bestAirtime: session.bestAirtime, windKn: windKn, gear: gear, text: text, likes: 0))
    }

    func delete(_ post: Post) {
        saved.posts.removeAll { $0.id == post.id }
    }

    /// Meilleur saut de chaque rider, du plus haut au plus bas.
    /// `since` limite à une période, `followingOnly` à tes abonnements (et toi).
    func ranking(sport: Sport, spotId: String?, since: Date? = nil, followingOnly: Bool = false, profile: Profile) -> [Ranking] {
        var best: [String: Post] = [:]
        for post in saved.posts + examples where post.sport == sport && (spotId == nil || post.spotId == spotId) {
            if let since, post.date < since { continue }
            if followingOnly, post.riderId != Self.me, !saved.following.contains(post.riderId) { continue }
            if post.maxHeight > (best[post.riderId]?.maxHeight ?? 0) { best[post.riderId] = post }
        }
        return best.values
            .map { Ranking(rider: rider($0.riderId, profile: profile), height: $0.maxHeight, spotName: $0.spotName) }
            .sorted { $0.height > $1.height }
    }
}

/// Période d'un classement.
enum RankingPeriod: String, CaseIterable, Identifiable {
    case day, week, month, all

    var id: String { rawValue }

    var label: String {
        switch self {
        case .day: return "24 h"
        case .week: return "7 jours"
        case .month: return "30 jours"
        case .all: return "Toujours"
        }
    }

    func start(from now: Date = Date()) -> Date? {
        switch self {
        case .day: return now.addingTimeInterval(-86_400)
        case .week: return now.addingTimeInterval(-7 * 86_400)
        case .month: return now.addingTimeInterval(-30 * 86_400)
        case .all: return nil
        }
    }
}
