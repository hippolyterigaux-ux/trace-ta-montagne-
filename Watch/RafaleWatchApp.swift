import SwiftUI

@main
struct RafaleWatchApp: App {
    @StateObject private var recorder = Recorder()

    var body: some Scene {
        WindowGroup {
            RecorderView().environmentObject(recorder)
        }
    }
}

private func meters(_ value: Double) -> String {
    String(format: "%.1f", value).replacingOccurrences(of: ".", with: ",")
}

private let coral = Color(red: 1.0, green: 0.50, blue: 0.42)
private let lagoon = Color(red: 0.25, green: 0.80, blue: 0.80)

struct RecorderView: View {
    @EnvironmentObject private var recorder: Recorder

    var body: some View {
        NavigationStack {
            if recorder.isRecording { live } else { idle }
        }
    }

    private var idle: some View {
        ScrollView {
            VStack(spacing: 10) {
                Picker("Sport", selection: $recorder.sport) {
                    ForEach(Sport.allCases) { Text($0.label).tag($0) }
                }
                .pickerStyle(.navigationLink)

                Button { recorder.start() } label: {
                    Label("Démarrer", systemImage: "play.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .tint(lagoon)

                if let message = recorder.message {
                    Text(message).font(.footnote).foregroundStyle(coral)
                }
                if let last = recorder.lastSession {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Dernière session").font(.caption2).foregroundStyle(.secondary)
                        Text("\(last.jumps.count) sauts · max \(meters(last.maxHeight)) m").font(.footnote.weight(.semibold))
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .padding(.horizontal, 4)
        }
        .navigationTitle("Rafale")
    }

    /// Trois pages qu'on fait défiler à la couronne : sauts, vitesse, commandes.
    private var live: some View {
        TabView {
            jumpsPage
            speedPage
            controlsPage
        }
        .tabViewStyle(.verticalPage)
    }

    private var jumpsPage: some View {
        let last = recorder.jumps.last
        let best = recorder.jumps.map(\.height).max() ?? 0
        return VStack(spacing: 4) {
            Text(last == nil ? "EN ATTENTE D'UN SAUT" : "DERNIER SAUT")
                .font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(last.map { meters($0.height) } ?? "–")
                    .font(.system(size: 58, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(last != nil && last?.height == best ? coral : .white)
                    .minimumScaleFactor(0.6)
                Text("m").font(.title3.weight(.semibold)).foregroundStyle(.secondary)
            }
            if let last {
                Text("\(meters(last.airtime)) s en l'air\(last.takeoffSpeedKn.map { " · élan \(Int($0.rounded())) nds" } ?? "")")
                    .font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
            }
            HStack {
                Text("Max \(meters(best)) m")
                Spacer()
                Text("\(recorder.jumps.count) sauts")
            }
            .font(.footnote.weight(.semibold).monospacedDigit())
        }
        .padding(.horizontal, 4)
    }

    private var speedPage: some View {
        let color: Color = recorder.level == .ready ? .green : (recorder.level == .close ? .orange : coral)
        let advice = recorder.level == .ready ? "Envoie" : (recorder.level == .close ? "Presque" : "Prends de la vitesse")
        return VStack(spacing: 4) {
            Text("ÉLAN").font(.system(size: 11, weight: .semibold)).foregroundStyle(.secondary)
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text("\(Int(recorder.speedKn.rounded()))")
                    .font(.system(size: 58, weight: .bold, design: .rounded).monospacedDigit())
                    .foregroundStyle(color)
                Text("nds").font(.title3.weight(.semibold)).foregroundStyle(.secondary)
            }
            Text(advice).font(.footnote.weight(.semibold)).foregroundStyle(color)
            Text("Objectif \(Int(recorder.targetKn.rounded())) nds").font(.footnote.monospacedDigit()).foregroundStyle(.secondary)
            if let tack = recorder.lastTack {
                Text("Dernier bord : max \(Int(tack.max.rounded())) · moy \(Int(tack.average.rounded()))")
                    .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
            }
        }
        .padding(.horizontal, 4)
    }

    private var controlsPage: some View {
        VStack(spacing: 8) {
            if let start = recorder.startDate {
                Text(start, style: .timer).font(.title3.monospacedDigit()).foregroundStyle(lagoon)
            }
            Button { recorder.lockScreen() } label: {
                Label("Verrou eau", systemImage: "drop.fill").frame(maxWidth: .infinity)
            }
            Button(role: .destructive) { recorder.stop() } label: {
                Label("Terminer", systemImage: "stop.fill").frame(maxWidth: .infinity)
            }
        }
        .padding(.horizontal, 4)
    }
}
