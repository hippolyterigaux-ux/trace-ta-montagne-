import Foundation

/// Un modèle météo, présenté comme sur les sites de prévision : un nom, une maille, une portée.
struct WeatherModel: Identifiable, Hashable {
    let id: String
    let name: String
    let grid: String
    let provider: String

    /// Du plus fin au plus large : c'est aussi l'ordre d'affichage.
    static let all: [WeatherModel] = [
        WeatherModel(id: "meteofrance_arome_france_hd", name: "AROME", grid: "1,3 km", provider: "Météo-France"),
        WeatherModel(id: "knmi_seamless", name: "HARMONIE", grid: "2 km", provider: "KNMI"),
        WeatherModel(id: "icon_seamless", name: "ICON", grid: "2 à 13 km", provider: "DWD"),
        WeatherModel(id: "ukmo_seamless", name: "UKMO", grid: "2 à 10 km", provider: "Met Office"),
        WeatherModel(id: "meteofrance_arpege_europe", name: "ARPEGE", grid: "11 km", provider: "Météo-France"),
        WeatherModel(id: "gfs_seamless", name: "GFS", grid: "13 km", provider: "NOAA"),
        WeatherModel(id: "gem_seamless", name: "GEM", grid: "15 km", provider: "Canada"),
        WeatherModel(id: "ecmwf_ifs025", name: "IFS", grid: "25 km", provider: "ECMWF"),
    ]
}

struct HourPoint: Hashable {
    var wind: Double?
    var gust: Double?
    var direction: Double?
    var temperature: Double?
    var cloud: Double?
    var rain: Double?
}

struct ModelForecast: Identifiable, Hashable {
    let model: WeatherModel
    let points: [HourPoint]
    var id: String { model.id }

    /// Nombre d'heures couvertes (les modèles fins s'arrêtent à 2 ou 3 jours).
    var horizonHours: Int { (points.lastIndex { $0.wind != nil } ?? -1) + 1 }
}

/// Prévision d'un spot : une grille horaire commune et une série par modèle.
struct SpotForecast {
    /// Heures en heure locale du spot.
    let times: [Date]
    let utcOffset: Int
    let isDay: [Bool]
    let waves: [Double?]
    let models: [ModelForecast]
    let fetchedAt: Date

    /// Calendrier réglé sur le fuseau du spot, pour afficher l'heure locale.
    var calendar: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: utcOffset) ?? .gmt
        c.locale = Locale(identifier: "fr_FR")
        return c
    }

    /// Index de l'heure en cours.
    var nowIndex: Int {
        let now = Date()
        return max(0, (times.lastIndex { $0 <= now } ?? 0))
    }

    /// Meilleure estimation à une heure donnée : le modèle le plus fin qui couvre cette heure.
    func best(at index: Int) -> HourPoint? {
        models.lazy.compactMap { $0.points.indices.contains(index) ? $0.points[index] : nil }.first { $0.wind != nil }
    }
}

enum OpenMeteoError: Error {
    case badResponse
}

/// Accès aux prévisions via Open-Meteo, qui redistribue en données ouvertes les sorties
/// des services météo nationaux (les mêmes modèles publics que ceux affichés par Windguru).
enum OpenMeteo {
    private static let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        return URLSession(configuration: config)
    }()

    private static func json(_ url: URL) async throws -> Any {
        let (data, response) = try await session.data(from: url)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw OpenMeteoError.badResponse }
        return try JSONSerialization.jsonObject(with: data)
    }

    private static func coordinate(_ value: Double) -> String { String(format: "%.4f", value) }

    private static func numbers(_ any: Any?) -> [Double?] {
        (any as? [Any])?.map { ($0 as? NSNumber)?.doubleValue } ?? []
    }

    static func currentWind(for coordinates: [(Double, Double)]) async throws -> [LiveWind] {
        var c = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        c.queryItems = [
            URLQueryItem(name: "latitude", value: coordinates.map { coordinate($0.0) }.joined(separator: ",")),
            URLQueryItem(name: "longitude", value: coordinates.map { coordinate($0.1) }.joined(separator: ",")),
            URLQueryItem(name: "current", value: "wind_speed_10m,wind_gusts_10m,wind_direction_10m"),
            URLQueryItem(name: "wind_speed_unit", value: "kn"),
        ]
        let root = try await json(c.url!)
        let items: [[String: Any]] = (root as? [[String: Any]]) ?? [(root as? [String: Any]) ?? [:]]
        guard items.count == coordinates.count else { throw OpenMeteoError.badResponse }
        return items.map { item in
            let current = item["current"] as? [String: Any] ?? [:]
            return LiveWind(speed: (current["wind_speed_10m"] as? NSNumber)?.doubleValue ?? 0,
                            gust: (current["wind_gusts_10m"] as? NSNumber)?.doubleValue ?? 0,
                            direction: (current["wind_direction_10m"] as? NSNumber)?.doubleValue ?? 0)
        }
    }

    static func forecast(latitude: Double, longitude: Double) async throws -> SpotForecast {
        var c = URLComponents(string: "https://api.open-meteo.com/v1/forecast")!
        c.queryItems = [
            URLQueryItem(name: "latitude", value: coordinate(latitude)),
            URLQueryItem(name: "longitude", value: coordinate(longitude)),
            URLQueryItem(name: "hourly", value: "wind_speed_10m,wind_gusts_10m,wind_direction_10m,temperature_2m,cloud_cover,precipitation,is_day"),
            URLQueryItem(name: "models", value: WeatherModel.all.map(\.id).joined(separator: ",")),
            URLQueryItem(name: "wind_speed_unit", value: "kn"),
            URLQueryItem(name: "timezone", value: "auto"),
            URLQueryItem(name: "forecast_days", value: "7"),
        ]
        guard let root = try await json(c.url!) as? [String: Any],
              let hourly = root["hourly"] as? [String: Any],
              let timeStrings = hourly["time"] as? [String] else { throw OpenMeteoError.badResponse }

        let offset = (root["utc_offset_seconds"] as? NSNumber)?.intValue ?? 0
        let parser = DateFormatter()
        parser.locale = Locale(identifier: "en_US_POSIX")
        parser.timeZone = TimeZone(secondsFromGMT: offset)
        parser.dateFormat = "yyyy-MM-dd'T'HH:mm"
        let times = timeStrings.compactMap { parser.date(from: $0) }
        guard times.count == timeStrings.count, !times.isEmpty else { throw OpenMeteoError.badResponse }
        let count = times.count

        func series(_ variable: String, _ model: String) -> [Double?] {
            let values = numbers(hourly["\(variable)_\(model)"])
            return values.count == count ? values : Array(repeating: nil, count: count)
        }

        var forecasts: [ModelForecast] = []
        for model in WeatherModel.all {
            let wind = series("wind_speed_10m", model.id)
            guard wind.contains(where: { $0 != nil }) else { continue }
            let gust = series("wind_gusts_10m", model.id)
            let direction = series("wind_direction_10m", model.id)
            let temperature = series("temperature_2m", model.id)
            let cloud = series("cloud_cover", model.id)
            let rain = series("precipitation", model.id)
            let points = (0..<count).map {
                HourPoint(wind: wind[$0], gust: gust[$0], direction: direction[$0],
                          temperature: temperature[$0], cloud: cloud[$0], rain: rain[$0])
            }
            forecasts.append(ModelForecast(model: model, points: points))
        }
        guard !forecasts.isEmpty else { throw OpenMeteoError.badResponse }

        // Jour ou nuit : on prend la première série disponible, sinon une règle simple sur l'heure.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: offset) ?? .gmt
        var isDay = times.map { (7...20).contains(calendar.component(.hour, from: $0)) }
        if let key = hourly.keys.sorted().first(where: { $0.hasPrefix("is_day") }) {
            let values = numbers(hourly[key])
            if values.count == count, values.contains(where: { $0 != nil }) {
                isDay = zip(values, isDay).map { $0.0.map { $0 > 0.5 } ?? $0.1 }
            }
        }

        let waves = (try? await waveHeights(latitude: latitude, longitude: longitude, count: count))
            ?? Array(repeating: nil, count: count)
        return SpotForecast(times: times, utcOffset: offset, isDay: isDay, waves: waves,
                            models: forecasts, fetchedAt: Date())
    }

    /// Hauteur de houle (m). Absente sur les lacs et les lagunes fermées.
    private static func waveHeights(latitude: Double, longitude: Double, count: Int) async throws -> [Double?] {
        var c = URLComponents(string: "https://marine-api.open-meteo.com/v1/marine")!
        c.queryItems = [
            URLQueryItem(name: "latitude", value: coordinate(latitude)),
            URLQueryItem(name: "longitude", value: coordinate(longitude)),
            URLQueryItem(name: "hourly", value: "wave_height"),
            URLQueryItem(name: "timezone", value: "auto"),
            URLQueryItem(name: "forecast_days", value: "7"),
        ]
        guard let root = try await json(c.url!) as? [String: Any],
              let hourly = root["hourly"] as? [String: Any] else { throw OpenMeteoError.badResponse }
        let values = numbers(hourly["wave_height"])
        guard values.count == count else { throw OpenMeteoError.badResponse }
        return values
    }
}
