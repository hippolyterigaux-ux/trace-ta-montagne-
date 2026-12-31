import SwiftUI

@main
struct RafaleApp: App {
    @StateObject private var spots = SpotStore()
    @StateObject private var sessions = SessionStore()
    @StateObject private var profiles = ProfileStore()
    @StateObject private var social = SocialStore()
    @StateObject private var watch = WatchLink()

    var body: some Scene {
        WindowGroup {
            TabView {
                SpotsScreen().tabItem { Label("Spots", systemImage: "map.fill") }
                CommunityScreen().tabItem { Label("Communauté", systemImage: "person.2.fill") }
                SessionsScreen().tabItem { Label("Sessions", systemImage: "arrow.up.forward.circle.fill") }
                ProfileScreen().tabItem { Label("Profil", systemImage: "person.crop.circle.fill") }
            }
            .tint(Theme.lagoon)
            .environmentObject(spots)
            .environmentObject(sessions)
            .environmentObject(profiles)
            .environmentObject(social)
            .environmentObject(watch)
            .onAppear {
                watch.onSession = { session in
                    Task { @MainActor in sessions.add(session) }
                }
                watch.start()
            }
            .onChange(of: profiles.profile.minJumpHeight) { _, value in
                watch.push(minJumpHeight: value)
            }
        }
    }
}
