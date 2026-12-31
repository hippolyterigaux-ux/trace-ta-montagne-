import Foundation

struct Profile: Codable, Equatable {
    var name = "Moi"
    var weight = 75.0
    var mainSport = Sport.kite
    var homeSpotId: String?
    var kiteSizes: [Double] = [9, 12]
    var wingSizes: [Double] = [5]
    /// Hauteur à partir de laquelle un saut est compté (m).
    var minJumpHeight = 1.0
}

/// Lecture et écriture de petits fichiers JSON dans le dossier de l'app.
enum Disk {
    private static var folder: URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let url = base.appendingPathComponent("Rafale", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    static func load<T: Decodable>(_ type: T.Type, from name: String) -> T? {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(name)) else { return nil }
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try? decoder.decode(type, from: data)
    }

    static func save<T: Encodable>(_ value: T, to name: String) {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        guard let data = try? encoder.encode(value) else { return }
        try? data.write(to: folder.appendingPathComponent(name), options: .atomic)
    }
}

@MainActor
final class ProfileStore: ObservableObject {
    @Published var profile: Profile {
        didSet { Disk.save(profile, to: "profile.json") }
    }

    init() {
        profile = Disk.load(Profile.self, from: "profile.json") ?? Profile()
    }
}

/// Générateur pseudo-aléatoire à graine fixe : les données d'exemple sont identiques à chaque lancement.
struct SeededRandom: RandomNumberGenerator {
    private var state: UInt64

    init(seed: UInt64) { state = seed }

    mutating func next() -> UInt64 {
        state &+= 0x9E3779B97F4A7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9
        z = (z ^ (z >> 27)) &* 0x94D049BB133111EB
        return z ^ (z >> 31)
    }
}
