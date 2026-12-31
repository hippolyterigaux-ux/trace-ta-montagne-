import SwiftUI

#if canImport(UIKit)
import UIKit
private typealias PlatformColor = UIColor
#else
import AppKit
private typealias PlatformColor = NSColor
#endif

/// Palette « instrument de bord » : encre marine, turquoise lagon, corail pour les records.
/// Les couleurs de vent sont à part : elles codent une valeur, pas une identité.
enum Theme {
    static let ink = Color(light: (0.05, 0.13, 0.20), dark: (0.93, 0.96, 0.98))
    static let muted = Color(light: (0.36, 0.44, 0.50), dark: (0.62, 0.70, 0.76))
    static let page = Color(light: (0.95, 0.97, 0.98), dark: (0.03, 0.07, 0.11))
    static let card = Color(light: (1.00, 1.00, 1.00), dark: (0.07, 0.13, 0.19))
    static let line = Color(light: (0.87, 0.91, 0.93), dark: (0.15, 0.22, 0.29))
    static let lagoon = Color(light: (0.00, 0.52, 0.56), dark: (0.25, 0.80, 0.80))
    static let coral = Color(light: (0.93, 0.33, 0.25), dark: (1.00, 0.50, 0.42))
    static let good = Color(light: (0.13, 0.58, 0.33), dark: (0.36, 0.82, 0.52))
    static let warn = Color(light: (0.80, 0.50, 0.05), dark: (0.98, 0.74, 0.30))

    /// Échelle de couleurs du vent en nœuds, du calme (pâle) à la tempête (violet).
    private static let windStops: [(Double, (Double, Double, Double))] = [
        (0, (0.94, 0.96, 0.98)), (6, (0.76, 0.90, 0.98)), (10, (0.55, 0.88, 0.82)),
        (14, (0.47, 0.85, 0.48)), (18, (0.78, 0.90, 0.32)), (22, (1.00, 0.85, 0.27)),
        (26, (1.00, 0.63, 0.22)), (30, (0.95, 0.37, 0.27)), (35, (0.86, 0.27, 0.56)),
        (42, (0.60, 0.31, 0.80)), (50, (0.36, 0.30, 0.74)),
    ]

    static func windColor(_ knots: Double) -> Color {
        let k = min(max(knots, 0), 50)
        guard let upper = windStops.firstIndex(where: { $0.0 >= k }), upper > 0 else {
            let c = windStops[0].1
            return Color(red: c.0, green: c.1, blue: c.2)
        }
        let a = windStops[upper - 1], b = windStops[upper]
        let f = (k - a.0) / (b.0 - a.0)
        return Color(red: a.1.0 + (b.1.0 - a.1.0) * f,
                     green: a.1.1 + (b.1.1 - a.1.1) * f,
                     blue: a.1.2 + (b.1.2 - a.1.2) * f)
    }

    /// Couleur du texte posé sur une case de vent.
    static func windInk(_ knots: Double) -> Color {
        knots >= 33 ? .white : Color(red: 0.05, green: 0.13, blue: 0.20)
    }
}

extension Color {
    init(light: (Double, Double, Double), dark: (Double, Double, Double)) {
        #if canImport(UIKit)
        self.init(uiColor: UIColor { traits in
            let c = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: c.0, green: c.1, blue: c.2, alpha: 1)
        })
        #else
        self.init(nsColor: NSColor(name: nil) { appearance in
            let isDark = appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            let c = isDark ? dark : light
            return NSColor(red: c.0, green: c.1, blue: c.2, alpha: 1)
        })
        #endif
    }
}

enum Compass {
    static let points = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"]

    /// Nom français de la direction d'où vient le vent.
    static func name(_ degrees: Double) -> String {
        let i = Int((degrees.truncatingRemainder(dividingBy: 360) + 360 + 11.25) / 22.5) % 16
        return points[i]
    }

    /// Angle d'un point cardinal écrit à l'anglaise dans la base de spots (N, NE, SW…).
    static func degrees(_ point: String) -> Double {
        switch point {
        case "N": return 0
        case "NE": return 45
        case "E": return 90
        case "SE": return 135
        case "S": return 180
        case "SW": return 225
        case "W": return 270
        case "NW": return 315
        default: return 0
        }
    }

    /// Écart angulaire entre deux directions, de 0 à 180°.
    static func gap(_ a: Double, _ b: Double) -> Double {
        let d = abs(a - b).truncatingRemainder(dividingBy: 360)
        return d > 180 ? 360 - d : d
    }
}

struct Card<Content: View>: View {
    @ViewBuilder var content: Content

    var body: some View {
        content
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Theme.line, lineWidth: 0.5))
    }
}

struct SectionTitle: View {
    let text: String

    var body: some View {
        Text(text.uppercased())
            .font(.caption.weight(.semibold))
            .tracking(0.8)
            .foregroundStyle(Theme.muted)
    }
}

struct Tag: View {
    let text: String
    var color: Color = Theme.muted

    var body: some View {
        Text(text)
            .font(.caption.weight(.medium))
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .foregroundStyle(color)
            .background(color.opacity(0.13), in: Capsule())
    }
}

/// Flèche qui pointe dans le sens où va le vent (convention des tableaux de prévision).
struct WindArrow: View {
    let from: Double
    var size: CGFloat = 16

    var body: some View {
        Image(systemName: "location.north.fill")
            .font(.system(size: size))
            .rotationEffect(.degrees(from + 180))
            .accessibilityLabel("Vent de \(Compass.name(from))")
    }
}

extension View {
    /// Titre compact sur iPhone ; sans effet sur les autres plateformes.
    func inlineTitle() -> some View {
        #if os(iOS)
        return navigationBarTitleDisplayMode(.inline)
        #else
        return self
        #endif
    }

    func decimalKeyboard() -> some View {
        #if os(iOS)
        return keyboardType(.decimalPad)
        #else
        return self
        #endif
    }
}

enum Format {
    static func meters(_ value: Double) -> String {
        String(format: "%.1f", value).replacingOccurrences(of: ".", with: ",")
    }

    static func seconds(_ value: Double) -> String {
        String(format: "%.1f s", value).replacingOccurrences(of: ".", with: ",")
    }

    static func duration(_ t: TimeInterval) -> String {
        let minutes = Int(t / 60)
        return minutes >= 60 ? "\(minutes / 60) h \(String(format: "%02d", minutes % 60))" : "\(minutes) min"
    }

    static func ago(_ date: Date, now: Date = Date()) -> String {
        let s = now.timeIntervalSince(date)
        if s < 3600 { return "il y a \(max(1, Int(s / 60))) min" }
        if s < 86400 { return "il y a \(Int(s / 3600)) h" }
        let days = Int(s / 86400)
        return days == 1 ? "hier" : "il y a \(days) j"
    }

    static func day(_ date: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "fr_FR")
        f.dateFormat = "EEEE d MMMM"
        return f.string(from: date).capitalized(with: Locale(identifier: "fr_FR"))
    }
}
