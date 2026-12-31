import Foundation

/// Contenu utile d'un fichier d'activité Garmin (.FIT).
struct FITActivity {
    struct Record {
        var time: Date
        var latitude: Double?
        var longitude: Double?
        /// Altitude en mètres (barométrique sur les montres équipées).
        var altitude: Double?
        /// Vitesse en m/s.
        var speed: Double?
    }

    /// Saut déjà calculé par la montre, quand le fichier en contient.
    struct NativeJump {
        var time: Date
        var height: Double
        var hangTime: Double
        var latitude: Double?
        var longitude: Double?
    }

    var records: [Record] = []
    var jumps: [NativeJump] = []
    var sport: UInt8?
    var startTime: Date?
    var totalDistance: Double?
}

enum FITError: LocalizedError {
    case notFIT, truncated, empty

    var errorDescription: String? {
        switch self {
        case .notFIT: return "Ce fichier n'est pas une activité Garmin (.FIT)."
        case .truncated: return "Le fichier est incomplet. Exporte-le de nouveau depuis Garmin Connect."
        case .empty: return "Le fichier ne contient aucun point d'enregistrement."
        }
    }
}

/// Lecteur du format binaire FIT : en-tête, messages de définition, messages de données.
enum FITParser {
    private struct Field {
        let number: UInt8
        let size: Int
        let baseType: UInt8
    }

    private struct Definition {
        let global: UInt16
        let bigEndian: Bool
        let fields: [Field]
        let developerBytes: Int
    }

    /// Les dates FIT comptent les secondes depuis le 31 décembre 1989.
    private static let epoch: TimeInterval = 631_065_600
    private static let semicircle = 180.0 / 2_147_483_648.0

    static func parse(_ data: Data) throws -> FITActivity {
        let bytes = [UInt8](data)
        guard bytes.count >= 14, bytes[0] >= 12, bytes[8...11].elementsEqual(Array(".FIT".utf8)) else { throw FITError.notFIT }
        let headerSize = Int(bytes[0])
        let dataSize = Int(bytes[4]) | Int(bytes[5]) << 8 | Int(bytes[6]) << 16 | Int(bytes[7]) << 24
        let end = min(bytes.count, headerSize + dataSize)

        var activity = FITActivity()
        var definitions: [UInt8: Definition] = [:]
        var lastTimestamp: UInt32 = 0
        var i = headerSize

        func need(_ n: Int) throws { if i + n > end { throw FITError.truncated } }

        while i < end {
            let header = bytes[i]
            i += 1
            var compressedOffset: UInt32?
            let local: UInt8

            if header & 0x80 != 0 {
                local = (header >> 5) & 0x03
                compressedOffset = UInt32(header & 0x1F)
            } else if header & 0x40 != 0 {
                // Message de définition : décrit la forme des messages de données qui suivent.
                try need(5)
                let bigEndian = bytes[i + 1] == 1
                let global = bigEndian ? UInt16(bytes[i + 2]) << 8 | UInt16(bytes[i + 3])
                                       : UInt16(bytes[i + 3]) << 8 | UInt16(bytes[i + 2])
                let count = Int(bytes[i + 4])
                i += 5
                try need(count * 3)
                var fields: [Field] = []
                for f in 0..<count {
                    fields.append(Field(number: bytes[i + f * 3], size: Int(bytes[i + f * 3 + 1]), baseType: bytes[i + f * 3 + 2]))
                }
                i += count * 3
                var developerBytes = 0
                if header & 0x20 != 0 {
                    try need(1)
                    let developerCount = Int(bytes[i])
                    i += 1
                    try need(developerCount * 3)
                    for f in 0..<developerCount { developerBytes += Int(bytes[i + f * 3 + 1]) }
                    i += developerCount * 3
                }
                definitions[header & 0x0F] = Definition(global: global, bigEndian: bigEndian, fields: fields, developerBytes: developerBytes)
                continue
            } else {
                local = header & 0x0F
            }

            guard let definition = definitions[local] else { throw FITError.truncated }
            var raw: [UInt8: UInt64] = [:]
            var floats: [UInt8: Double] = [:]
            for field in definition.fields {
                try need(field.size)
                if [1, 2, 4].contains(field.size) {
                    var value: UInt64 = 0
                    for b in 0..<field.size {
                        let byte = UInt64(bytes[i + (definition.bigEndian ? b : field.size - 1 - b)])
                        value = value << 8 | byte
                    }
                    if field.baseType == 0x88 {
                        let f = Float(bitPattern: UInt32(value))
                        if f.isFinite { floats[field.number] = Double(f) }
                    } else if !isInvalid(value, field: field) {
                        raw[field.number] = value
                    }
                }
                i += field.size
            }
            try need(definition.developerBytes)
            i += definition.developerBytes

            if let stamp = raw[253] {
                lastTimestamp = UInt32(stamp)
            } else if let offset = compressedOffset {
                var stamp = (lastTimestamp & ~0x1F) | offset
                if offset < lastTimestamp & 0x1F { stamp += 0x20 }
                lastTimestamp = stamp
            }
            let time = Date(timeIntervalSince1970: epoch + TimeInterval(lastTimestamp))

            switch definition.global {
            case 20: // record
                var record = FITActivity.Record(time: time)
                if let lat = raw[0], let lon = raw[1] {
                    record.latitude = Double(Int32(truncatingIfNeeded: lat)) * semicircle
                    record.longitude = Double(Int32(truncatingIfNeeded: lon)) * semicircle
                }
                if let altitude = raw[78] ?? raw[2] { record.altitude = Double(altitude) / 5 - 500 }
                if let speed = raw[73] ?? raw[6] { record.speed = Double(speed) / 1000 }
                activity.records.append(record)
            case 18: // session
                if let sport = raw[5] { activity.sport = UInt8(truncatingIfNeeded: sport) }
                if let start = raw[2] { activity.startTime = Date(timeIntervalSince1970: epoch + TimeInterval(start)) }
                if let distance = raw[9] { activity.totalDistance = Double(distance) / 100 }
            case 285: // jump
                if let height = floats[1], height > 0 {
                    var jump = FITActivity.NativeJump(time: time, height: height, hangTime: floats[3] ?? 0)
                    if let lat = raw[5], let lon = raw[6] {
                        jump.latitude = Double(Int32(truncatingIfNeeded: lat)) * semicircle
                        jump.longitude = Double(Int32(truncatingIfNeeded: lon)) * semicircle
                    }
                    activity.jumps.append(jump)
                }
            default:
                break
            }
        }
        guard !activity.records.isEmpty else { throw FITError.empty }
        return activity
    }

    /// Les valeurs « tout à 1 » (ou 0x7F… pour les entiers signés) signifient « absent ».
    private static func isInvalid(_ value: UInt64, field: Field) -> Bool {
        let signed = [0x01, 0x83, 0x85].contains(field.baseType)
        switch field.size {
        case 1: return value == (signed ? 0x7F : 0xFF)
        case 2: return value == (signed ? 0x7FFF : 0xFFFF)
        default: return value == (signed ? 0x7FFF_FFFF : 0xFFFF_FFFF)
        }
    }
}

extension RideSession {
    /// Construit une session à partir d'une activité Garmin. Utilise les sauts calculés par la montre
    /// s'il y en a, sinon les détecte dans l'altitude barométrique enregistrée.
    init(fit: FITActivity, fallbackSport: Sport, minJumpHeight: Double) {
        let start = fit.startTime ?? fit.records[0].time
        let end = fit.records[fit.records.count - 1].time

        var jumps: [Jump]
        if !fit.jumps.isEmpty {
            jumps = fit.jumps.map {
                Jump(time: $0.time.timeIntervalSince(start), height: $0.height, airtime: $0.hangTime,
                     latitude: $0.latitude, longitude: $0.longitude)
            }
        } else {
            let samples = fit.records.filter { $0.altitude != nil }
            var config = JumpDetector.Config()
            config.minHeight = minJumpHeight
            jumps = JumpDetector.detect(times: samples.map { $0.time.timeIntervalSince(start) },
                                        altitudes: samples.map { $0.altitude ?? 0 }, config: config)
            // Rattache chaque saut à la position GPS la plus proche dans le temps.
            for j in jumps.indices {
                if let near = fit.records.first(where: { $0.time.timeIntervalSince(start) >= jumps[j].time && $0.latitude != nil }) {
                    jumps[j].latitude = near.latitude
                    jumps[j].longitude = near.longitude
                }
            }
        }

        // Vitesse une seconde avant le décollage.
        for j in jumps.indices {
            let takeoff = jumps[j].time - 1
            if let record = fit.records.last(where: { $0.time.timeIntervalSince(start) <= takeoff && $0.speed != nil }) {
                jumps[j].takeoffSpeedKn = (record.speed ?? 0) * 1.943844
            }
        }

        let located = fit.records.filter { $0.latitude != nil }
        var distance = fit.totalDistance ?? 0
        if distance == 0, located.count > 1 {
            for k in 1..<located.count {
                distance += Self.haversine(located[k - 1].latitude!, located[k - 1].longitude!, located[k].latitude!, located[k].longitude!)
            }
        }
        let stride = max(1, located.count / 400)
        let track = located.enumerated().filter { $0.offset % stride == 0 }
            .map { TrackPoint(lat: $0.element.latitude!, lon: $0.element.longitude!) }
        let maxSpeed = fit.records.compactMap(\.speed).max()

        self.init(start: start, duration: end.timeIntervalSince(start),
                  sport: fit.sport == 44 ? .kite : fallbackSport, source: .garmin,
                  jumps: jumps, maxSpeedKn: maxSpeed.map { $0 * 1.943844 },
                  distanceKm: distance > 0 ? distance / 1000 : nil, track: track)
    }

    /// Distance en mètres entre deux points GPS.
    static func haversine(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let p = Double.pi / 180
        let a = pow(sin((lat2 - lat1) * p / 2), 2) + cos(lat1 * p) * cos(lat2 * p) * pow(sin((lon2 - lon1) * p / 2), 2)
        return 12_742_000 * asin(sqrt(a))
    }
}
