import SwiftUI
import Charts
import UniformTypeIdentifiers

/// Onglet Sessions : sauts enregistrés par la montre ou importés depuis Garmin.
struct SessionsScreen: View {
    @EnvironmentObject private var sessions: SessionStore
    @EnvironmentObject private var profiles: ProfileStore
    @EnvironmentObject private var spots: SpotStore

    @State private var importing = false
    @State private var importError: String?
    @State private var opened: RideSession?

    private var fitType: UTType { UTType(filenameExtension: "fit") ?? .data }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    summary
                    Button { importing = true } label: {
                        Label("Importer une activité Garmin (.FIT)", systemImage: "square.and.arrow.down")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)

                    if let importError {
                        Text(importError).font(.footnote).foregroundStyle(Theme.coral)
                    }

                    SectionTitle(text: "Sessions")
                    ForEach(sessions.sessions) { session in
                        Button { opened = session } label: { SessionRow(session: session) }
                            .buttonStyle(.plain)
                    }
                    if sessions.sessions.isEmpty {
                        Text("Aucune session. Lance un enregistrement sur ton Apple Watch ou importe un fichier Garmin.")
                            .font(.subheadline).foregroundStyle(Theme.muted)
                    }
                }
                .padding(16)
            }
            .background(Theme.page)
            .navigationTitle("Sessions")
            .inlineTitle()
            .navigationDestination(item: $opened) { SessionDetail(sessionId: $0.id) }
            .fileImporter(isPresented: $importing, allowedContentTypes: [fitType, .data]) { result in
                switch result {
                case .success(let url):
                    do {
                        opened = try sessions.importFIT(at: url, profile: profiles.profile, spots: spots.spots)
                        importError = nil
                    } catch {
                        importError = error.localizedDescription
                    }
                case .failure:
                    importError = "Le fichier n'a pas pu être ouvert."
                }
            }
        }
    }

    private var summary: some View {
        let real = sessions.realSessions
        let record = sessions.record
        return Card {
            VStack(alignment: .leading, spacing: 10) {
                SectionTitle(text: "Mon record")
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(record.map { Format.meters($0.height) } ?? "–")
                        .font(.system(size: 54, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(Theme.coral)
                    Text("m").font(.title3.weight(.semibold)).foregroundStyle(Theme.muted)
                }
                HStack(spacing: 6) {
                    ForEach(SessionStore.milestones, id: \.self) { step in
                        let reached = (record?.height ?? 0) >= step
                        Text("\(Int(step)) m")
                            .font(.caption.weight(.bold).monospacedDigit())
                            .frame(maxWidth: .infinity, minHeight: 26)
                            .foregroundStyle(reached ? Color.white : Theme.muted)
                            .background(reached ? Theme.coral : Theme.line.opacity(0.6), in: RoundedRectangle(cornerRadius: 7))
                            .accessibilityLabel("Palier \(Int(step)) mètres \(reached ? "atteint" : "à atteindre")")
                    }
                }
                if real.isEmpty {
                    Text("Ton record apparaîtra ici après ta première session. En attendant, la session d'exemple montre ce que l'app calcule.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                } else {
                    Text("\(real.count) session\(real.count > 1 ? "s" : "") · \(real.map(\.jumps.count).reduce(0, +)) sauts · meilleur temps de vol \(Format.seconds(real.map(\.bestAirtime).max() ?? 0))")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                }
            }
        }
    }
}

struct SessionRow: View {
    let session: RideSession

    var body: some View {
        Card {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(session.spotName ?? "Spot non renseigné").font(.body.weight(.semibold)).foregroundStyle(Theme.ink)
                        if session.source == .demo { Tag(text: "Exemple", color: Theme.warn) }
                    }
                    Text("\(Format.day(session.start)) · \(session.sport.label) · \(session.source.label)")
                        .font(.footnote).foregroundStyle(Theme.muted)
                    Text("\(session.jumps.count) sauts · \(Format.duration(session.duration))")
                        .font(.footnote).foregroundStyle(Theme.muted)
                }
                Spacer(minLength: 8)
                VStack(alignment: .trailing, spacing: 0) {
                    Text(Format.meters(session.maxHeight))
                        .font(.system(size: 28, weight: .bold, design: .rounded).monospacedDigit())
                        .foregroundStyle(Theme.ink)
                    Text("m max").font(.caption).foregroundStyle(Theme.muted)
                }
                Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
            }
        }
    }
}

struct StatTile: View {
    let value: String
    let unit: String
    let label: String
    var accent = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(value).font(.system(size: 26, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(accent ? Theme.coral : Theme.ink)
                Text(unit).font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted)
            }
            Text(label).font(.caption).foregroundStyle(Theme.muted)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Theme.line, lineWidth: 0.5))
    }
}

/// Hauteur de chaque saut au fil de la session.
struct JumpChart: View {
    let jumps: [Jump]

    var body: some View {
        let top = jumps.map(\.height).max() ?? 0
        Chart(jumps) { jump in
            BarMark(x: .value("Minute", jump.time / 60), y: .value("Hauteur", jump.height), width: .fixed(7))
                .foregroundStyle(jump.height == top ? Theme.coral : Theme.lagoon)
                .cornerRadius(3)
        }
        .chartXAxisLabel("Minutes depuis le départ")
        .chartYAxisLabel("Hauteur (m)")
        .chartYScale(domain: 0...(max(2, top) * 1.15))
        .frame(height: 190)
        .accessibilityLabel("Hauteur des \(jumps.count) sauts de la session")
    }
}

struct SessionDetail: View {
    let sessionId: UUID

    @EnvironmentObject private var sessions: SessionStore
    @EnvironmentObject private var spots: SpotStore
    @EnvironmentObject private var social: SocialStore
    @Environment(\.dismiss) private var dismiss

    @State private var sharing = false
    @State private var confirmDelete = false

    private var session: RideSession? { sessions.sessions.first { $0.id == sessionId } }

    var body: some View {
        ScrollView {
            if let session {
                VStack(alignment: .leading, spacing: 14) {
                    if session.source == .demo {
                        Label("Session d'exemple, générée pour montrer les mesures. Supprime-la quand tu as les tiennes.", systemImage: "info.circle")
                            .font(.footnote).foregroundStyle(Theme.warn)
                    }
                    LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                        StatTile(value: Format.meters(session.maxHeight), unit: "m", label: "Plus haut saut", accent: true)
                        StatTile(value: "\(session.jumps.count)", unit: "", label: "Sauts")
                        StatTile(value: Format.meters(session.bestAirtime), unit: "s", label: "Meilleur temps de vol")
                        StatTile(value: Format.meters(session.averageHeight), unit: "m", label: "Hauteur moyenne")
                        StatTile(value: Format.duration(session.duration), unit: "", label: "Durée")
                        if let speed = session.maxSpeedKn {
                            StatTile(value: "\(Int(speed.rounded()))", unit: "nds", label: "Vitesse max")
                        }
                        if let distance = session.distanceKm {
                            StatTile(value: Format.meters(distance), unit: "km", label: "Distance")
                        }
                    }
                    if !session.jumps.isEmpty {
                        Card {
                            VStack(alignment: .leading, spacing: 10) {
                                SectionTitle(text: "Tous les sauts")
                                JumpChart(jumps: session.jumps)
                            }
                        }
                        Card {
                            VStack(alignment: .leading, spacing: 8) {
                                SectionTitle(text: "Top 5")
                                ForEach(Array(session.jumps.sorted { $0.height > $1.height }.prefix(5).enumerated()), id: \.element.id) { index, jump in
                                    HStack {
                                        Text("\(index + 1)").font(.subheadline.weight(.bold).monospacedDigit()).foregroundStyle(Theme.muted).frame(width: 22, alignment: .leading)
                                        Text("\(Format.meters(jump.height)) m").font(.body.weight(.semibold).monospacedDigit()).foregroundStyle(Theme.ink)
                                        Spacer()
                                        Text("\(Format.seconds(jump.airtime)) en l'air\(jump.takeoffSpeedKn.map { " · élan \(Int($0.rounded())) nds" } ?? "")")
                                            .font(.footnote.monospacedDigit()).foregroundStyle(Theme.muted)
                                    }
                                }
                            }
                        }
                        if let insight = SpeedCoach.insight(for: session.jumps) {
                            Card {
                                VStack(alignment: .leading, spacing: 8) {
                                    SectionTitle(text: "Coaching vitesse")
                                    HStack(spacing: 10) {
                                        StatTile(value: "\(Int(insight.top.rounded()))", unit: "nds", label: "Élan de tes plus hauts sauts", accent: true)
                                        StatTile(value: "\(Int(insight.low.rounded()))", unit: "nds", label: "Élan de tes plus petits")
                                    }
                                    Text(insight.top - insight.low >= 1.5
                                         ? "La vitesse paie : vise au moins \(Int(insight.top.rounded())) nœuds avant d'envoyer l'aile."
                                         : "Sur cette session, la vitesse d'élan change peu la hauteur. Le gain est plutôt dans le timing de l'aile et l'appui.")
                                        .font(.subheadline).foregroundStyle(Theme.ink)
                                }
                            }
                        }
                    } else {
                        Card {
                            Text("Aucun saut détecté dans cette session. Si tu as sauté, vérifie que ta montre enregistre l'altitude barométrique, ou baisse la hauteur minimale dans ton profil.")
                                .font(.subheadline).foregroundStyle(Theme.muted)
                        }
                    }
                    Card {
                        VStack(alignment: .leading, spacing: 10) {
                            SectionTitle(text: "Détails")
                            Picker("Sport", selection: Binding(get: { session.sport }, set: { value in edit { $0.sport = value } })) {
                                ForEach(Sport.allCases) { Text($0.label).tag($0) }
                            }
                            .pickerStyle(.segmented)
                            Picker("Spot", selection: Binding(get: { session.spotId ?? "" }, set: { value in
                                edit { $0.spotId = value.isEmpty ? nil : value; $0.spotName = spots.spot(value)?.name }
                            })) {
                                Text("Non renseigné").tag("")
                                ForEach(spots.spots.sorted { $0.name < $1.name }) { Text($0.name).tag($0.id) }
                            }
                        }
                    }
                    if session.source != .demo {
                        Button { sharing = true } label: {
                            Label(social.hasShared(session) ? "Déjà partagée dans la communauté" : "Partager dans la communauté",
                                  systemImage: "paperplane.fill").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                        .disabled(social.hasShared(session))
                    }
                    Button(role: .destructive) { confirmDelete = true } label: {
                        Label("Supprimer la session", systemImage: "trash").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered).controlSize(.large)
                }
                .padding(16)
            }
        }
        .background(Theme.page)
        .navigationTitle(session?.spotName ?? "Session")
        .inlineTitle()
        .sheet(isPresented: $sharing) {
            if let session { ShareSheet(session: session) }
        }
        .confirmationDialog("Supprimer cette session ?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Supprimer", role: .destructive) {
                if let session { sessions.delete(session) }
                dismiss()
            }
        } message: {
            Text("Les sauts de cette session seront effacés du téléphone.")
        }
    }

    private func edit(_ change: (inout RideSession) -> Void) {
        guard var copy = session else { return }
        change(&copy)
        sessions.update(copy)
    }
}

/// Publication d'une session dans le fil.
struct ShareSheet: View {
    let session: RideSession

    @EnvironmentObject private var social: SocialStore
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var gear = ""
    @State private var wind = ""

    var body: some View {
        NavigationStack {
            Form {
                Section("Ta session") {
                    LabeledContent("Plus haut saut", value: "\(Format.meters(session.maxHeight)) m")
                    LabeledContent("Sauts", value: "\(session.jumps.count)")
                    LabeledContent("Spot", value: session.spotName ?? "Non renseigné")
                }
                Section("Ton message") {
                    TextField("Raconte la session", text: $text, axis: .vertical).lineLimit(3...6)
                    TextField("Matériel (ex. kite 9 m²)", text: $gear)
                    TextField("Vent moyen en nœuds", text: $wind).decimalKeyboard()
                }
            }
            .navigationTitle("Partager")
            .inlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Annuler") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Publier") {
                        social.share(session, text: text, windKn: Double(wind.replacingOccurrences(of: ",", with: ".")),
                                     gear: gear.isEmpty ? nil : gear)
                        dismiss()
                    }
                }
            }
        }
    }
}
