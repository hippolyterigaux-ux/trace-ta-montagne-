import SwiftUI

/// Onglet Profil : réglages du rider et connexion des montres.
struct ProfileScreen: View {
    @EnvironmentObject private var profiles: ProfileStore
    @EnvironmentObject private var spots: SpotStore
    @EnvironmentObject private var watch: WatchLink

    private let kiteSizes: [Double] = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17]
    private let wingSizes: [Double] = [2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 7]

    var body: some View {
        NavigationStack {
            Form {
                Section("Rider") {
                    TextField("Pseudo", text: $profiles.profile.name)
                    Stepper("Poids : \(Int(profiles.profile.weight)) kg", value: $profiles.profile.weight, in: 40...130, step: 1)
                    Picker("Sport principal", selection: $profiles.profile.mainSport) {
                        ForEach(Sport.allCases) { Text($0.label).tag($0) }
                    }
                    Picker("Spot maison", selection: Binding(get: { profiles.profile.homeSpotId ?? "" },
                                                             set: { profiles.profile.homeSpotId = $0.isEmpty ? nil : $0 })) {
                        Text("Aucun").tag("")
                        ForEach(spots.spots.sorted { $0.name < $1.name }) { Text($0.name).tag($0.id) }
                    }
                }
                Section {
                    SizeChips(title: "Kites (m²)", sizes: kiteSizes, selection: $profiles.profile.kiteSizes)
                    SizeChips(title: "Wings (m²)", sizes: wingSizes, selection: $profiles.profile.wingSizes)
                } header: {
                    Text("Mon matériel")
                } footer: {
                    Text("Sert à te conseiller une aile de ton quiver sur chaque spot.")
                }
                Section {
                    Stepper("Compter les sauts dès \(Format.meters(profiles.profile.minJumpHeight)) m",
                            value: $profiles.profile.minJumpHeight, in: 0.5...3, step: 0.5)
                } header: {
                    Text("Mesure des sauts")
                } footer: {
                    Text("En dessous, le clapot et les mouvements du bras sont trop proches d'un petit saut.")
                }
                Section {
                    LabeledContent("Montre jumelée", value: watch.isPaired ? "Oui" : "Non")
                    LabeledContent("App Rafale sur la montre", value: watch.isWatchAppInstalled ? "Installée" : "Non installée")
                    if let sync = watch.lastSync {
                        LabeledContent("Dernière session reçue", value: Format.ago(sync))
                    }
                } header: {
                    Text("Apple Watch")
                } footer: {
                    Text("Ouvre Rafale sur la montre, choisis Kite ou Wing, puis Démarrer. La montre mesure chaque saut avec son accéléromètre et son baromètre, et envoie la session ici à la fin.")
                }
                Section {
                    Text("1. Enregistre ta session avec le profil Kiteboard de ta montre.")
                    Text("2. Sur connect.garmin.com, ouvre l'activité, puis ⚙︎ › Exporter le fichier d'origine.")
                    Text("3. Dans l'onglet Sessions, touche Importer une activité Garmin et choisis le fichier .FIT.")
                } header: {
                    Text("Garmin")
                } footer: {
                    Text("Rafale lit l'altitude barométrique enregistrée chaque seconde et y détecte les sauts. La synchronisation automatique demande un accès partenaire à l'API Garmin.")
                }
                Section("Sources") {
                    Link("Prévisions : Open-Meteo", destination: URL(string: "https://open-meteo.com")!)
                    Link("Tableaux par spot : Windguru", destination: URL(string: "https://www.windguru.cz")!)
                }
            }
            .navigationTitle("Profil")
            .inlineTitle()
        }
    }
}

/// Sélection des tailles d'ailes possédées.
struct SizeChips: View {
    let title: String
    let sizes: [Double]
    @Binding var selection: [Double]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.subheadline)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 46), spacing: 6)], spacing: 6) {
                ForEach(sizes, id: \.self) { size in
                    let on = selection.contains(size)
                    Button {
                        if on { selection.removeAll { $0 == size } } else { selection = (selection + [size]).sorted() }
                    } label: {
                        Text(size == size.rounded() ? "\(Int(size))" : String(format: "%.1f", size).replacingOccurrences(of: ".", with: ","))
                            .font(.subheadline.weight(.semibold).monospacedDigit())
                            .frame(maxWidth: .infinity, minHeight: 32)
                            .foregroundStyle(on ? Color.white : Theme.ink)
                            .background(on ? Theme.lagoon : Theme.line.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
        .padding(.vertical, 4)
    }
}
