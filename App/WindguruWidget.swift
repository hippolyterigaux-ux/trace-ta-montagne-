import SwiftUI

#if os(iOS)
import WebKit

/// Affiche le widget officiel de Windguru pour un spot : leur tableau, leurs modèles, leur présentation.
/// C'est le moyen prévu par Windguru pour intégrer ses prévisions dans une autre app.
struct WindguruWidget: UIViewRepresentable {
    let spotId: Int

    func makeUIView(context: Context) -> WKWebView {
        let view = WKWebView()
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.bounces = false
        view.loadHTMLString(Self.html(spotId: spotId), baseURL: nil)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}

    static func html(spotId: Int) -> String {
        let uid = "wg_fwdg_\(spotId)_100_rafale"
        let arguments = ["s=\(spotId)", "m=100", "uid=\(uid)", "wj=knots", "tj=c", "waj=m", "tij=cm", "odh=0", "doh=24",
                         "fhours=240", "hrsm=2", "vt=forecasts", "lng=fr", "idbs=1",
                         "p=WINDSPD,GUST,SMER,TMPE,CDC,APCP1s,RATING"]
        return """
        <!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1">
        <style>body{margin:0;background:transparent}</style></head><body>
        <script id="\(uid)">
        (function (window, document) {
          var loader = function () {
            var script = document.createElement("script");
            var tag = document.getElementsByTagName("script")[0];
            script.src = "https://www.windguru.cz/js/widget.php?\(arguments.joined(separator: "&"))";
            tag.parentNode.insertBefore(script, tag);
          };
          window.addEventListener("load", loader, false);
        })(window, document);
        </script></body></html>
        """
    }
}
#else
struct WindguruWidget: View {
    let spotId: Int
    var body: some View { Text("Widget Windguru (iPhone uniquement)") }
}
#endif
