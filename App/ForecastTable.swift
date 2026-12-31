import SwiftUI

/// Tableau de prévision : un bloc par modèle météo, empilés sur un axe horaire commun
/// pour comparer les modèles d'un coup d'œil. Cases colorées selon la force du vent.
struct ForecastTable: View {
    enum Row: Hashable {
        case wind, gust, direction, temperature, cloud, rain, stars

        var label: String {
            switch self {
            case .wind: return "Vent"
            case .gust: return "Rafales"
            case .direction: return "Direction"
            case .temperature: return "Temp. °C"
            case .cloud: return "Nuages %"
            case .rain: return "Pluie mm"
            case .stars: return "Note"
            }
        }
    }

    let forecast: SpotForecast
    let spot: Spot
    let sport: Sport
    let models: [ModelForecast]
    /// Pas entre deux colonnes, en heures.
    var step = 2
    /// Vue comparaison : uniquement le vent, pour empiler beaucoup de modèles.
    var compact = false

    private let cellWidth: CGFloat = 34
    private let rowHeight: CGFloat = 26
    private let headerHeight: CGFloat = 38
    private let labelWidth: CGFloat = 72
    private let blockGap: CGFloat = 12

    /// Lignes affichées pour un modèle : celles qu'il ne fournit pas (nuages sur AROME, par exemple) sont retirées.
    private func rows(for model: ModelForecast) -> [Row] {
        if compact { return [.wind, .gust, .direction] }
        var rows: [Row] = [.wind, .gust, .direction]
        if model.points.contains(where: { $0.temperature != nil }) { rows.append(.temperature) }
        if model.points.contains(where: { $0.cloud != nil }) { rows.append(.cloud) }
        if model.points.contains(where: { $0.rain != nil }) { rows.append(.rain) }
        return rows + [.stars]
    }

    private var columns: [Int] {
        Array(stride(from: forecast.nowIndex, to: forecast.times.count, by: max(1, step)))
    }

    private var hasWaves: Bool { columns.contains { forecast.waves[$0] != nil } }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            VStack(alignment: .leading, spacing: blockGap) {
                ForEach(models) { model in labels(for: model) }
                if hasWaves { waveLabels }
            }
            .frame(width: labelWidth, alignment: .leading)

            ScrollView(.horizontal) {
                VStack(alignment: .leading, spacing: blockGap) {
                    ForEach(models) { model in block(for: model) }
                    if hasWaves { waveBlock }
                }
            }
            .scrollIndicators(.hidden)
        }
    }

    // MARK: Colonne des libellés

    private func labels(for model: ModelForecast) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 0) {
                Text(model.model.name).font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.ink)
                    .lineLimit(1).minimumScaleFactor(0.7)
                Text(model.model.grid).font(.system(size: 10)).foregroundStyle(Theme.muted)
            }
            .frame(height: headerHeight, alignment: .leading)
            ForEach(rows(for: model), id: \.self) { row in
                Text(row.label)
                    .font(.system(size: 11))
                    .foregroundStyle(Theme.muted)
                    .frame(height: rowHeight, alignment: .leading)
            }
        }
    }

    private var waveLabels: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("Houle").font(.system(size: 13, weight: .bold)).foregroundStyle(Theme.ink)
                .frame(height: headerHeight, alignment: .leading)
            Text("Hauteur m").font(.system(size: 11)).foregroundStyle(Theme.muted)
                .frame(height: rowHeight, alignment: .leading)
        }
    }

    // MARK: Blocs dessinés

    private func block(for model: ModelForecast) -> some View {
        let columns = columns
        let rows = rows(for: model)
        return Canvas { context, _ in
            drawHeader(&context, columns: columns)
            for (c, index) in columns.enumerated() {
                let point = model.points[index]
                for (r, row) in rows.enumerated() {
                    let rect = CGRect(x: CGFloat(c) * cellWidth, y: headerHeight + CGFloat(r) * rowHeight,
                                      width: cellWidth, height: rowHeight).insetBy(dx: 0.5, dy: 0.5)
                    draw(row, point: point, in: rect, context: &context)
                }
            }
            shadeNights(&context, columns: columns, rowCount: rows.count)
        }
        .frame(width: CGFloat(columns.count) * cellWidth, height: headerHeight + CGFloat(rows.count) * rowHeight)
        .accessibilityLabel("Prévisions du modèle \(model.model.name)")
    }

    private var waveBlock: some View {
        let columns = columns
        return Canvas { context, _ in
            drawHeader(&context, columns: columns)
            for (c, index) in columns.enumerated() {
                guard let wave = forecast.waves[index] else { continue }
                let rect = CGRect(x: CGFloat(c) * cellWidth, y: headerHeight, width: cellWidth, height: rowHeight)
                    .insetBy(dx: 0.5, dy: 0.5)
                context.fill(Path(rect), with: .color(Color(red: 0.20, green: 0.50, blue: 0.85).opacity(min(0.75, wave / 4))))
                number(String(format: "%.1f", wave), in: rect, color: Theme.ink, context: &context)
            }
            shadeNights(&context, columns: columns, rowCount: 1)
        }
        .frame(width: CGFloat(columns.count) * cellWidth, height: headerHeight + rowHeight)
        .accessibilityLabel("Hauteur de houle")
    }

    private func drawHeader(_ context: inout GraphicsContext, columns: [Int]) {
        let calendar = forecast.calendar
        let dayFormat = DateFormatter()
        dayFormat.calendar = calendar
        dayFormat.timeZone = calendar.timeZone
        dayFormat.locale = Locale(identifier: "fr_FR")
        dayFormat.dateFormat = "EEE d"
        var previousDay = -1
        for (c, index) in columns.enumerated() {
            let date = forecast.times[index]
            let x = CGFloat(c) * cellWidth
            let day = calendar.component(.day, from: date)
            if day != previousDay {
                previousDay = day
                if c > 0 {
                    context.fill(Path(CGRect(x: x - 0.5, y: 0, width: 1, height: headerHeight)), with: .color(Theme.line))
                }
                context.draw(Text(dayFormat.string(from: date).capitalized)
                    .font(.system(size: 11, weight: .semibold)).foregroundStyle(Theme.ink),
                             at: CGPoint(x: x + 4, y: 9), anchor: .leading)
            }
            context.draw(Text("\(calendar.component(.hour, from: date)) h")
                .font(.system(size: 10)).foregroundStyle(Theme.muted),
                         at: CGPoint(x: x + cellWidth / 2, y: headerHeight - 10), anchor: .center)
        }
    }

    private func shadeNights(_ context: inout GraphicsContext, columns: [Int], rowCount: Int) {
        for (c, index) in columns.enumerated() where !forecast.isDay[index] {
            let rect = CGRect(x: CGFloat(c) * cellWidth, y: headerHeight,
                              width: cellWidth, height: CGFloat(rowCount) * rowHeight)
            context.fill(Path(rect), with: .color(Color.black.opacity(0.08)))
        }
    }

    private func number(_ text: String, in rect: CGRect, color: Color, weight: Font.Weight = .semibold,
                        context: inout GraphicsContext) {
        context.draw(Text(text).font(.system(size: 12, weight: weight).monospacedDigit()).foregroundStyle(color),
                     at: CGPoint(x: rect.midX, y: rect.midY), anchor: .center)
    }

    private func draw(_ row: Row, point: HourPoint, in rect: CGRect, context: inout GraphicsContext) {
        switch row {
        case .wind, .gust:
            guard let value = row == .wind ? point.wind : point.gust else { return }
            context.fill(Path(roundedRect: rect, cornerRadius: 3), with: .color(Theme.windColor(value)))
            number("\(Int(value.rounded()))", in: rect, color: Theme.windInk(value), context: &context)
        case .direction:
            guard let direction = point.direction, point.wind != nil else { return }
            let works = spot.works(direction: direction)
            var arrow = Path()
            arrow.move(to: CGPoint(x: 0, y: -7))
            arrow.addLine(to: CGPoint(x: 4.6, y: 6))
            arrow.addLine(to: CGPoint(x: 0, y: 3))
            arrow.addLine(to: CGPoint(x: -4.6, y: 6))
            arrow.closeSubpath()
            let transform = CGAffineTransform(translationX: rect.midX, y: rect.midY)
                .rotated(by: (direction + 180) * .pi / 180)
            context.fill(arrow.applying(transform), with: .color(works ? Theme.good : Theme.muted.opacity(0.7)))
        case .temperature:
            guard let t = point.temperature else { return }
            number("\(Int(t.rounded()))", in: rect, color: Theme.ink, weight: .regular, context: &context)
        case .cloud:
            guard let cloud = point.cloud else { return }
            context.fill(Path(rect), with: .color(Theme.muted.opacity(cloud / 100 * 0.45)))
            if cloud >= 5 {
                number("\(Int(cloud.rounded()))", in: rect, color: Theme.ink.opacity(0.75), weight: .regular, context: &context)
            }
        case .rain:
            guard let rain = point.rain, rain >= 0.05 else { return }
            context.fill(Path(rect), with: .color(Color(red: 0.25, green: 0.55, blue: 0.95).opacity(min(0.8, 0.25 + rain / 6))))
            number(String(format: "%.1f", rain), in: rect, color: Theme.ink, weight: .regular, context: &context)
        case .stars:
            let stars = Advisor.stars(wind: point.wind, gust: point.gust, direction: point.direction, spot: spot, sport: sport)
            guard stars > 0 else { return }
            context.draw(Text(String(repeating: "★", count: stars)).font(.system(size: 9)).foregroundStyle(Theme.lagoon),
                         at: CGPoint(x: rect.midX, y: rect.midY), anchor: .center)
        }
    }
}

/// Légende de l'échelle de vent, sous le tableau.
struct WindScaleLegend: View {
    private let stops: [Double] = [5, 10, 15, 20, 25, 30, 35, 40, 45]

    var body: some View {
        HStack(spacing: 2) {
            ForEach(stops, id: \.self) { knots in
                Text("\(Int(knots))")
                    .font(.system(size: 10, weight: .semibold).monospacedDigit())
                    .foregroundStyle(Theme.windInk(knots))
                    .frame(maxWidth: .infinity, minHeight: 18)
                    .background(Theme.windColor(knots), in: RoundedRectangle(cornerRadius: 3))
            }
            Text("nœuds").font(.system(size: 10)).foregroundStyle(Theme.muted).fixedSize().padding(.leading, 4)
        }
        .accessibilityLabel("Échelle de couleurs du vent, de 5 à 45 nœuds")
    }
}
