import SwiftUI
import MapKit

/// Onglet Spots : carte du vent en direct et liste triée par conditions.
struct SpotsScreen: View {
    @EnvironmentObject private var store: SpotStore
    @EnvironmentObject private var profiles: ProfileStore

    @State private var showMap = true
    @State private var search = ""
    @State private var sport: Sport?
    @State private var selected: Spot?
    @State private var camera = MapCameraPosition.region(MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: 44, longitude: 4),
        span: MKCoordinateSpan(latitudeDelta: 24, longitudeDelta: 30)))

    private var activeSport: Sport { sport ?? profiles.profile.mainSport }

    private var visible: [Spot] {
        store.spots
            .filter { sport == nil || $0.supports(sport!) }
            .filter { search.isEmpty || "\($0.name) \($0.area) \($0.country)".localizedCaseInsensitiveContains(search) }
    }

    /// Favoris d'abord, puis les spots qui marchent le mieux maintenant.
    private var ranked: [Spot] {
        visible.sorted { a, b in
            let fa = store.favorites.contains(a.id), fb = store.favorites.contains(b.id)
            if fa != fb { return fa }
            let sa = stars(a), sb = stars(b)
            if sa != sb { return sa > sb }
            return a.name < b.name
        }
    }

    private func stars(_ spot: Spot) -> Int {
        guard let wind = store.live[spot.id] else { return -1 }
        return Advisor.stars(wind: wind.speed, gust: wind.gust, direction: wind.direction, spot: spot, sport: activeSport)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                HStack(spacing: 8) {
                    Picker("Affichage", selection: $showMap) {
                        Text("Carte").tag(true)
                        Text("Liste").tag(false)
                    }
                    .pickerStyle(.segmented)
                    Menu {
                        Button("Tous les sports") { sport = nil }
                        ForEach(Sport.allCases) { s in Button(s.label) { sport = s } }
                    } label: {
                        Label(sport?.label ?? "Tous", systemImage: "line.3.horizontal.decrease")
                            .font(.subheadline.weight(.medium))
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)

                if let error = store.liveError {
                    Text(error).font(.footnote).foregroundStyle(Theme.coral)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.bottom, 6)
                }

                if showMap { map } else { list }
            }
            .background(Theme.page)
            .navigationTitle("Spots")
            .inlineTitle()
            .searchable(text: $search, prompt: "Spot, région ou pays")
            .navigationDestination(item: $selected) { SpotDetail(spot: $0) }
            .task { await store.refreshLive() }
        }
    }

    private var map: some View {
        Map(position: $camera) {
            ForEach(visible) { spot in
                Annotation(spot.name, coordinate: spot.coordinate, anchor: .center) {
                    Button { selected = spot } label: {
                        WindPin(wind: store.live[spot.id], works: stars(spot) >= 2)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(spot.name), \(Int(store.live[spot.id]?.speed ?? 0)) nœuds")
                }
            }
        }
        .mapStyle(.standard(elevation: .flat, pointsOfInterest: .excludingAll))
    }

    private var list: some View {
        List(ranked) { spot in
            Button { selected = spot } label: {
                SpotRow(spot: spot, wind: store.live[spot.id], stars: stars(spot), favorite: store.favorites.contains(spot.id))
            }
            .buttonStyle(.plain)
            .listRowBackground(Theme.card)
        }
        .listStyle(.plain)
        .refreshable { await store.refreshLive() }
        .overlay {
            if ranked.isEmpty {
                ContentUnavailableView("Aucun spot", systemImage: "magnifyingglass",
                                       description: Text("Essaie un autre nom, ou retire le filtre de sport."))
            }
        }
    }
}

/// Pastille de carte : force du vent sur fond coloré et flèche de direction.
struct WindPin: View {
    let wind: LiveWind?
    let works: Bool

    var body: some View {
        HStack(spacing: 3) {
            if let wind {
                Text("\(Int(wind.speed.rounded()))").font(.system(size: 13, weight: .bold).monospacedDigit())
                WindArrow(from: wind.direction, size: 9)
            } else {
                Text("–").font(.system(size: 13, weight: .bold))
            }
        }
        .foregroundStyle(Theme.windInk(wind?.speed ?? 0))
        .padding(.horizontal, 7)
        .padding(.vertical, 4)
        .background(Theme.windColor(wind?.speed ?? 0), in: Capsule())
        .overlay(Capsule().stroke(works ? Theme.good : Color.white, lineWidth: works ? 2.5 : 1.5))
        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
    }
}

struct SpotRow: View {
    let spot: Spot
    let wind: LiveWind?
    let stars: Int
    let favorite: Bool

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 6) {
                    Text(spot.name).font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
                    if favorite { Image(systemName: "star.fill").font(.caption2).foregroundStyle(Theme.warn) }
                }
                Text("\(spot.flag) \(spot.area), \(spot.country)").font(.footnote).foregroundStyle(Theme.muted)
                if stars > 0 {
                    Text(String(repeating: "★", count: stars)).font(.caption2).foregroundStyle(Theme.lagoon)
                        .accessibilityLabel("\(stars) étoiles sur 3")
                }
            }
            Spacer(minLength: 8)
            if let wind {
                VStack(alignment: .trailing, spacing: 2) {
                    HStack(spacing: 4) {
                        WindArrow(from: wind.direction, size: 11).foregroundStyle(Theme.muted)
                        Text(Compass.name(wind.direction)).font(.caption).foregroundStyle(Theme.muted)
                    }
                    Text("raf. \(Int(wind.gust.rounded()))").font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                }
                Text("\(Int(wind.speed.rounded()))")
                    .font(.system(size: 19, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(Theme.windInk(wind.speed))
                    .frame(width: 46, height: 46)
                    .background(Theme.windColor(wind.speed), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            }
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
}

/// Rose des vents du spot : secteurs qui marchent en couleur, aiguille sur le vent actuel.
struct WindRose: View {
    let spot: Spot
    var current: Double?

    var body: some View {
        Canvas { context, size in
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let radius = min(size.width, size.height) / 2 - 12
            for point in ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] {
                let angle = Compass.degrees(point) - 90
                var sector = Path()
                sector.move(to: center)
                sector.addArc(center: center, radius: radius, startAngle: .degrees(angle - 21), endAngle: .degrees(angle + 21), clockwise: false)
                sector.closeSubpath()
                let good = spot.dirs.contains(point)
                context.fill(sector, with: .color(good ? Theme.lagoon.opacity(0.85) : Theme.line.opacity(0.7)))
            }
            for (label, angle) in [("N", -90.0), ("E", 0), ("S", 90), ("O", 180)] {
                let r = radius + 7
                let p = CGPoint(x: center.x + cos(angle * .pi / 180) * r, y: center.y + sin(angle * .pi / 180) * r)
                context.draw(Text(label).font(.system(size: 9, weight: .semibold)).foregroundStyle(Theme.muted), at: p)
            }
            context.fill(Path(ellipseIn: CGRect(x: center.x - radius * 0.3, y: center.y - radius * 0.3,
                                                width: radius * 0.6, height: radius * 0.6)), with: .color(Theme.card))
            if let current {
                // L'aiguille part du bord d'où vient le vent et pointe vers le centre.
                var needle = Path()
                needle.move(to: CGPoint(x: 0, y: -radius + 2))
                needle.addLine(to: CGPoint(x: 5.5, y: -radius * 0.2))
                needle.addLine(to: CGPoint(x: 0, y: -radius * 0.05))
                needle.addLine(to: CGPoint(x: -5.5, y: -radius * 0.2))
                needle.closeSubpath()
                let transform = CGAffineTransform(translationX: center.x, y: center.y).rotated(by: (current + 180) * .pi / 180)
                    .translatedBy(x: 0, y: radius * 0.72)
                context.fill(needle.applying(transform), with: .color(Theme.ink))
            }
        }
        .accessibilityLabel("Directions favorables : \(spot.dirs.joined(separator: ", "))")
    }
}

struct MonthStrip: View {
    let months: [Int]
    private let letters = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]

    var body: some View {
        HStack(spacing: 3) {
            ForEach(1...12, id: \.self) { month in
                let on = months.contains(month)
                Text(letters[month - 1])
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(on ? Color.white : Theme.muted)
                    .frame(maxWidth: .infinity, minHeight: 24)
                    .background(on ? Theme.lagoon : Theme.line.opacity(0.6), in: RoundedRectangle(cornerRadius: 5))
            }
        }
        .accessibilityLabel("Meilleure saison")
    }
}

struct SpotDetail: View {
    let spot: Spot

    @EnvironmentObject private var store: SpotStore
    @EnvironmentObject private var profiles: ProfileStore
    @EnvironmentObject private var social: SocialStore

    @State private var forecast: SpotForecast?
    @State private var failed = false
    @State private var sport = Sport.kite
    @State private var compare = false
    @State private var step = 2
    @State private var chosen: Set<String> = []
    @State private var showWindguru = false

    private var shownModels: [ModelForecast] {
        guard let forecast else { return [] }
        return compare ? forecast.models : forecast.models.filter { chosen.contains($0.id) }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                nowCard
                forecastCard
                windguruCard
                infoCard
                rankingCard
            }
            .padding(16)
        }
        .background(Theme.page)
        .navigationTitle(spot.name)
        .inlineTitle()
        .toolbar {
            ToolbarItem(placement: .primaryAction) {
                Button { store.toggleFavorite(spot) } label: {
                    Image(systemName: store.favorites.contains(spot.id) ? "star.fill" : "star")
                }
                .accessibilityLabel(store.favorites.contains(spot.id) ? "Retirer des favoris" : "Ajouter aux favoris")
            }
        }
        .task {
            sport = spot.supports(profiles.profile.mainSport) ? profiles.profile.mainSport : (spot.kite ? .kite : .wing)
            await load()
        }
    }

    private func load() async {
        failed = false
        do {
            let result = try await OpenMeteo.forecast(latitude: spot.lat, longitude: spot.lon)
            forecast = result
            if chosen.isEmpty { chosen = Set(result.models.prefix(3).map(\.id)) }
        } catch {
            failed = true
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(spot.flag) \(spot.area), \(spot.country)").font(.subheadline).foregroundStyle(Theme.muted)
            HStack(spacing: 6) {
                Tag(text: spot.waterLabel, color: Theme.lagoon)
                Tag(text: spot.levelLabel, color: spot.level == 3 ? Theme.coral : Theme.muted)
                if spot.kite { Tag(text: "Kite") }
                if spot.wing { Tag(text: "Wing") }
            }
        }
    }

    @ViewBuilder private var nowCard: some View {
        Card {
            if let forecast, let now = forecast.best(at: forecast.nowIndex), let wind = now.wind {
                let verdict = Advisor.verdict(wind: wind, direction: now.direction, spot: spot, sport: sport)
                HStack(alignment: .center, spacing: 14) {
                    VStack(alignment: .leading, spacing: 8) {
                        SectionTitle(text: "Maintenant")
                        HStack(alignment: .firstTextBaseline, spacing: 6) {
                            Text("\(Int(wind.rounded()))")
                                .font(.system(size: 54, weight: .bold, design: .rounded).monospacedDigit())
                                .foregroundStyle(Theme.ink)
                            VStack(alignment: .leading, spacing: 0) {
                                Text("nœuds").font(.subheadline).foregroundStyle(Theme.muted)
                                if let gust = now.gust {
                                    Text("rafales \(Int(gust.rounded()))").font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted)
                                }
                            }
                        }
                        if let direction = now.direction {
                            HStack(spacing: 6) {
                                WindArrow(from: direction, size: 13)
                                Text("Vent de \(Compass.name(direction))").font(.subheadline.weight(.medium))
                            }
                            .foregroundStyle(Theme.ink)
                        }
                        Tag(text: verdict.label, color: verdict.color)
                        if verdict == .good || verdict == .light || verdict == .strong {
                            Text(Advisor.sailAdvice(wind: wind, profile: profiles.profile, sport: sport))
                                .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.lagoon)
                        }
                    }
                    Spacer(minLength: 0)
                    WindRose(spot: spot, current: now.direction).frame(width: 128, height: 128)
                }
            } else if failed {
                VStack(alignment: .leading, spacing: 10) {
                    Text("Prévisions indisponibles").font(.headline).foregroundStyle(Theme.ink)
                    Text("Impossible de joindre le service météo. Vérifie ta connexion, puis réessaie.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                    Button("Réessayer") { Task { await load() } }.buttonStyle(.borderedProminent)
                }
            } else {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Chargement des prévisions…").font(.subheadline).foregroundStyle(Theme.muted)
                }
                .frame(maxWidth: .infinity, minHeight: 120)
            }
        }
    }

    @ViewBuilder private var forecastCard: some View {
        if let forecast {
            Card {
                VStack(alignment: .leading, spacing: 12) {
                    SectionTitle(text: "Prévisions par modèle")
                    HStack(spacing: 8) {
                        Picker("Sport", selection: $sport) {
                            ForEach(Sport.allCases.filter { spot.supports($0) }) { Text($0.label).tag($0) }
                        }
                        .pickerStyle(.segmented)
                        Picker("Pas", selection: $step) {
                            Text("1 h").tag(1)
                            Text("2 h").tag(2)
                            Text("3 h").tag(3)
                        }
                        .pickerStyle(.menu)
                    }
                    Picker("Vue", selection: $compare) {
                        Text("Détail").tag(false)
                        Text("Comparer les modèles").tag(true)
                    }
                    .pickerStyle(.segmented)

                    if !compare {
                        ScrollView(.horizontal) {
                            HStack(spacing: 6) {
                                ForEach(forecast.models) { model in
                                    let on = chosen.contains(model.id)
                                    Button {
                                        if on { if chosen.count > 1 { chosen.remove(model.id) } } else { chosen.insert(model.id) }
                                    } label: {
                                        Text("\(model.model.name) · \(model.model.grid)")
                                            .font(.caption.weight(.semibold))
                                            .padding(.horizontal, 10).padding(.vertical, 6)
                                            .foregroundStyle(on ? Color.white : Theme.ink)
                                            .background(on ? Theme.lagoon : Theme.line.opacity(0.6), in: Capsule())
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityAddTraits(on ? .isSelected : [])
                                }
                            }
                        }
                        .scrollIndicators(.hidden)
                    }

                    ForecastTable(forecast: forecast, spot: spot, sport: sport, models: shownModels, step: step, compact: compare)
                    WindScaleLegend()
                    Text("Heure locale du spot. Flèche verte : direction favorable. Les modèles fins (AROME, HARMONIE) voient mieux les effets de côte mais portent moins loin.")
                        .font(.caption).foregroundStyle(Theme.muted)
                    Text("Données Open-Meteo, issues de Météo-France, DWD, NOAA, ECMWF, KNMI, Met Office et Environnement Canada.")
                        .font(.caption2).foregroundStyle(Theme.muted)
                }
            }
        }
    }

    @ViewBuilder private var windguruCard: some View {
        if let id = spot.windguruId, let url = spot.windguruURL {
            Card {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(text: "Windguru")
                    Text("Le tableau Windguru de ce spot, avec ses propres modèles WRF.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                    HStack(spacing: 10) {
                        Button(showWindguru ? "Masquer le tableau" : "Afficher le tableau") { showWindguru.toggle() }
                            .buttonStyle(.borderedProminent)
                        Link("Ouvrir Windguru", destination: url).font(.subheadline.weight(.medium))
                    }
                    if showWindguru {
                        WindguruWidget(spotId: id).frame(height: 330)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                    }
                }
            }
        }
    }

    private var infoCard: some View {
        Card {
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "Le spot")
                Text(spot.desc).font(.body).foregroundStyle(Theme.ink)
                SectionTitle(text: "Meilleure saison")
                MonthStrip(months: spot.months)
                SectionTitle(text: "À surveiller")
                Label {
                    Text(spot.hazards).font(.subheadline).foregroundStyle(Theme.ink)
                } icon: {
                    Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Theme.warn)
                }
            }
        }
    }

    @ViewBuilder private var rankingCard: some View {
        let today = social.ranking(sport: sport, spotId: spot.id, since: RankingPeriod.day.start(), profile: profiles.profile)
        let ranking = social.ranking(sport: sport, spotId: spot.id, profile: profiles.profile)
        if !today.isEmpty {
            Card {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(text: "Sur l'eau ces dernières 24 h")
                    Text("\(today.count) rider\(today.count > 1 ? "s ont" : " a") publié une session ici. Le plus haut saut du jour mène le classement.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                    ForEach(Array(today.prefix(5).enumerated()), id: \.element.id) { index, entry in
                        RankingRow(rank: index + 1, entry: entry)
                    }
                }
            }
        }
        if !ranking.isEmpty {
            Card {
                VStack(alignment: .leading, spacing: 10) {
                    SectionTitle(text: "Record du spot en \(sport.label.lowercased())")
                    ForEach(Array(ranking.prefix(3).enumerated()), id: \.element.id) { index, entry in
                        RankingRow(rank: index + 1, entry: entry)
                    }
                }
            }
        }
    }
}
