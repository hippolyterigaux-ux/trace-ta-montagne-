import SwiftUI

struct Avatar: View {
    let rider: Rider
    var size: CGFloat = 40

    var body: some View {
        Text(rider.initials.isEmpty ? "?" : rider.initials)
            .font(.system(size: size * 0.38, weight: .bold, design: .rounded))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(Color(hue: rider.hue, saturation: 0.55, brightness: 0.62), in: Circle())
            .accessibilityHidden(true)
    }
}

struct RankingRow: View {
    let rank: Int
    let entry: Ranking

    var body: some View {
        HStack(spacing: 10) {
            Text("\(rank)").font(.subheadline.weight(.bold).monospacedDigit())
                .foregroundStyle(rank == 1 ? Theme.coral : Theme.muted).frame(width: 22, alignment: .leading)
            Avatar(rider: entry.rider, size: 32)
            VStack(alignment: .leading, spacing: 1) {
                Text(entry.rider.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                Text(entry.spotName).font(.caption).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 8)
            Text("\(Format.meters(entry.height)) m").font(.body.weight(.bold).monospacedDigit()).foregroundStyle(Theme.ink)
        }
    }
}

/// Onglet Communauté : fil des sessions et classement des plus hauts sauts.
struct CommunityScreen: View {
    @EnvironmentObject private var social: SocialStore
    @EnvironmentObject private var profiles: ProfileStore

    @State private var showRanking = false
    @State private var followingOnly = false
    @State private var sport: Sport?
    @State private var rankingSport = Sport.kite
    @State private var period = RankingPeriod.week
    /// 0 : monde, 1 : mon spot maison, 2 : mes abonnements.
    @State private var circle = 0

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Picker("Vue", selection: $showRanking) {
                        Text("Fil").tag(false)
                        Text("Classement").tag(true)
                    }
                    .pickerStyle(.segmented)

                    Label("Aperçu de la communauté : les riders affichés sont des exemples. Tes publications restent sur ce téléphone tant que le serveur n'est pas branché.",
                          systemImage: "info.circle")
                        .font(.footnote).foregroundStyle(Theme.warn)

                    if showRanking { ranking } else { feed }
                }
                .padding(16)
            }
            .background(Theme.page)
            .navigationTitle("Communauté")
            .inlineTitle()
        }
    }

    @ViewBuilder private var feed: some View {
        HStack(spacing: 8) {
            Picker("Riders", selection: $followingOnly) {
                Text("Tout le monde").tag(false)
                Text("Abonnements").tag(true)
            }
            .pickerStyle(.segmented)
            Menu {
                Button("Kite et wing") { sport = nil }
                ForEach(Sport.allCases) { s in Button(s.label) { sport = s } }
            } label: {
                Label(sport?.label ?? "Tous", systemImage: "line.3.horizontal.decrease").font(.subheadline.weight(.medium))
            }
        }
        let posts = social.feed(followingOnly: followingOnly, sport: sport)
        ForEach(posts) { post in PostCard(post: post) }
        if posts.isEmpty {
            Text("Rien à afficher avec ces filtres. Abonne-toi à des riders depuis le fil complet.")
                .font(.subheadline).foregroundStyle(Theme.muted)
        }
    }

    @ViewBuilder private var ranking: some View {
        Picker("Sport", selection: $rankingSport) {
            ForEach(Sport.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        Picker("Période", selection: $period) {
            ForEach(RankingPeriod.allCases) { Text($0.label).tag($0) }
        }
        .pickerStyle(.segmented)
        Picker("Cercle", selection: $circle) {
            Text("Monde").tag(0)
            Text("Mon spot").tag(1)
            Text("Abonnements").tag(2)
        }
        .pickerStyle(.segmented)

        let home = profiles.profile.homeSpotId
        Card {
            VStack(alignment: .leading, spacing: 12) {
                SectionTitle(text: "Plus hauts sauts en \(rankingSport.label.lowercased()) · \(period.label)")
                if circle == 1 && home == nil {
                    Text("Choisis ton spot maison dans l'onglet Profil pour voir son classement.")
                        .font(.subheadline).foregroundStyle(Theme.muted)
                } else {
                    let entries = social.ranking(sport: rankingSport, spotId: circle == 1 ? home : nil,
                                                 since: period.start(), followingOnly: circle == 2, profile: profiles.profile)
                    ForEach(Array(entries.enumerated()), id: \.element.id) { index, entry in
                        RankingRow(rank: index + 1, entry: entry)
                    }
                    if entries.isEmpty {
                        Text("Aucun saut publié sur cette période. Élargis la période ou le cercle.")
                            .font(.subheadline).foregroundStyle(Theme.muted)
                    }
                }
            }
        }
    }
}

struct PostCard: View {
    let post: Post

    @EnvironmentObject private var social: SocialStore
    @EnvironmentObject private var profiles: ProfileStore

    var body: some View {
        let rider = social.rider(post.riderId, profile: profiles.profile)
        let mine = post.riderId == SocialStore.me
        Card {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 10) {
                    Avatar(rider: rider)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(rider.name).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                        Text("\(post.spotName) · \(Format.ago(post.date))").font(.caption).foregroundStyle(Theme.muted)
                    }
                    Spacer(minLength: 8)
                    if mine {
                        Button("Retirer", role: .destructive) { social.delete(post) }.font(.caption.weight(.semibold))
                    } else {
                        let following = social.following.contains(post.riderId)
                        Button(following ? "Abonné" : "Suivre") { social.toggleFollow(post.riderId) }
                            .font(.caption.weight(.semibold))
                            .buttonStyle(.bordered)
                            .tint(following ? Theme.muted : Theme.lagoon)
                    }
                }
                HStack(alignment: .firstTextBaseline, spacing: 14) {
                    HStack(alignment: .firstTextBaseline, spacing: 3) {
                        Text(Format.meters(post.maxHeight))
                            .font(.system(size: 38, weight: .bold, design: .rounded).monospacedDigit())
                            .foregroundStyle(Theme.ink)
                        Text("m").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted)
                    }
                    VStack(alignment: .leading, spacing: 1) {
                        Text("\(post.jumpCount) sauts · \(Format.seconds(post.bestAirtime)) en l'air")
                        if let wind = post.windKn { Text("\(Int(wind.rounded())) nœuds\(post.gear.map { " · \($0)" } ?? "")") }
                    }
                    .font(.caption.monospacedDigit()).foregroundStyle(Theme.muted)
                }
                if !post.text.isEmpty {
                    Text(post.text).font(.subheadline).foregroundStyle(Theme.ink)
                }
                HStack(spacing: 10) {
                    Tag(text: post.sport.label, color: Theme.lagoon)
                    Spacer()
                    Button { social.toggleLike(post) } label: {
                        Label("\(social.likeCount(post))", systemImage: social.isLiked(post) ? "heart.fill" : "heart")
                            .font(.subheadline.weight(.medium).monospacedDigit())
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(social.isLiked(post) ? Theme.coral : Theme.muted)
                    .accessibilityLabel(social.isLiked(post) ? "Retirer le j'aime" : "J'aime")
                }
            }
        }
    }
}
