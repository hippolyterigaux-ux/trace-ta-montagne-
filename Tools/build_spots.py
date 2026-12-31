#!/usr/bin/env python3
"""Construit App/spots.json : base de spots + identifiants Windguru (recherche publique du site)."""
import json, math, os, subprocess, sys, time, urllib.parse

# nom, zone, pays, code pays, lat, lon, directions qui marchent, plan d'eau, niveau (1 débutant → 3 expert),
# meilleurs mois, kite, wing, description, dangers, recherche Windguru
S = [
("La Franqui", "Leucate, Aude", "France", "FR", 42.936, 3.037, ["NW","N","SE"], "flat", 1, [3,4,5,6,9,10,11], True, True,
 "Le spot du Mondial du Vent. La Tramontane souffle side-off et lisse le plan d'eau : idéal pour progresser et envoyer des sauts. Le marin (SE) amène du clapot et des vagues.",
 "Tramontane très rafaleuse et offshore au large : ne pas s'éloigner sans sécu. Kite surtoilé vite puni.", "La Franqui"),
("Gruissan, plage des Chalets", "Aude", "France", "FR", 43.095, 3.112, ["NW","N","SE"], "flat", 2, [3,4,5,6,9,10,11], True, True,
 "Plage immense, Tramontane offshore qui donne un plan d'eau miroir au bord. Spot de vitesse et de freestyle (Défi Kite).",
 "Vent de terre : dérive vers le large en cas de pépin. Rafales fortes, prévoir une aile plus petite.", "Gruissan"),
("Beauduc", "Camargue", "France", "FR", 43.385, 4.575, ["NW","N","SE","S"], "flat", 1, [3,4,5,6,7,8,9,10], True, False,
 "Lagune sauvage au bout d'une piste. Eau plate et peu profonde sur des centaines de mètres, parfait par Mistral comme par vent de mer.",
 "Piste d'accès longue et défoncée, aucun secours à proximité. Très peu de fond : foil déconseillé.", "Beauduc"),
("L'Almanarre", "Hyères, Var", "France", "FR", 43.057, 6.128, ["W","NW","E"], "chop", 2, [3,4,5,6,9,10,11], True, True,
 "Spot historique de la Méditerranée. Mistral side-on bien établi, clapot au large, zone plus plate près du bord. Très fréquenté en wing.",
 "Beaucoup de monde, zones kite et windsurf séparées à respecter. Mistral irrégulier près de la plage.", "Almanarre"),
("Wissant", "Côte d'Opale", "France", "FR", 50.888, 1.658, ["SW","W","NE","N"], "waves", 2, [3,4,5,9,10,11], True, True,
 "Grande baie entre les deux caps. Vagues propres par sud-ouest, grandes plages à marée basse.",
 "Fort marnage et courants entre les caps. Eau froide : combinaison intégrale presque toute l'année.", "Wissant"),
("La Torche", "Finistère", "France", "FR", 47.838, -4.353, ["W","NW","SW","S"], "waves", 3, [3,4,5,9,10,11], True, True,
 "Le spot de vagues breton. Houle régulière de l'Atlantique, vent side à side-on, étape de coupe du monde.",
 "Courant le long de la pointe, shorebreak puissant. Réservé aux riders qui tiennent leur cap dans les vagues.", "La Torche"),
("Pont-Mahé", "Loire-Atlantique", "France", "FR", 47.445, -2.455, ["W","NW","SW","N"], "flat", 1, [4,5,6,7,8,9,10], True, True,
 "Baie abritée, eau plate et pied à marée haute. Le spot école de la côte atlantique.",
 "Ne marche qu'autour de la marée haute. Parcs à huîtres et pieux à marée descendante.", "Pont Mahé"),
("Lacanau", "Gironde", "France", "FR", 45.002, -1.203, ["NW","W","N"], "waves", 2, [5,6,7,8,9], True, True,
 "Plage océane avec thermique de nord-ouest les après-midi d'été. Vagues et longues plages de sable.",
 "Baïnes et courants forts. Zones de baignade surveillées interdites en saison.", "Lacanau"),
("Piantarella", "Bonifacio, Corse", "France", "FR", 41.374, 9.222, ["W","E","NE"], "flat", 1, [5,6,7,8,9,10], True, False,
 "Lagon turquoise face aux îles Lavezzi. Le vent accélère dans les Bouches de Bonifacio, eau plate et peu profonde.",
 "Peu de fond et rochers affleurants. Navigation réglementée en été, se renseigner sur place.", "Piantarella"),
("Lac de Monteynard", "Isère", "France", "FR", 44.893, 5.693, ["N","S"], "flat", 3, [5,6,7,8,9], True, True,
 "Lac de montagne avec thermique de nord très régulier l'après-midi. Décor de falaises, excellent en wing foil.",
 "Mise à l'eau étroite, falaises sous le vent, pas de plage pour se poser. Kite réservé aux confirmés.", "Monteynard"),
("Tarifa, Los Lances", "Andalousie", "Espagne", "ES", 36.030, -5.632, ["E","W","SW"], "chop", 2, [4,5,6,7,8,9,10], True, True,
 "La capitale européenne du vent. Levante (est) fort et rafaleux, Poniente (ouest) plus régulier et side-on. Plus de 300 jours ventés par an.",
 "Levante offshore et souvent à plus de 35 nœuds. Zones de baignade balisées en été, plage bondée.", "Tarifa"),
("Valdevaqueros", "Tarifa, Andalousie", "Espagne", "ES", 36.068, -5.684, ["E","W","SW"], "chop", 2, [4,5,6,7,8,9,10], True, True,
 "La baie à l'ouest de Tarifa, sous la dune. Le Levante y est un peu plus side qu'à Los Lances, le Poniente rentre bien l'après-midi.",
 "Très dense en été, windsurfs et kites mélangés. Rafales sous la dune par Levante.", "Valdevaqueros"),
("Sotavento", "Fuerteventura, Canaries", "Espagne", "ES", 28.130, -14.243, ["NE","N","NW"], "flat", 2, [5,6,7,8,9], True, False,
 "Lagune géante qui se remplit à marée haute, vent accéléré par les montagnes. Site de la coupe du monde de freestyle en juillet.",
 "Vent offshore côté océan, très fort en été (30 nœuds et plus). La lagune disparaît à marée basse.", "Sotavento"),
("Flag Beach", "Corralejo, Fuerteventura", "Espagne", "ES", 28.716, -13.842, ["N","NE","NW"], "mixed", 2, [4,5,6,7,8,9], True, True,
 "Plage des dunes de Corralejo, alizé side-on. Clapot et petites vagues, vue sur Lobos et Lanzarote.",
 "Platier rocheux à marée basse. Courant vers le sud.", "Flag Beach"),
("Famara", "Lanzarote, Canaries", "Espagne", "ES", 29.117, -13.560, ["N","NE","NW"], "waves", 3, [4,5,6,7,8,9,10], True, True,
 "Longue plage sous la falaise du Risco. Vagues toute l'année, alizé side à side-on.",
 "Shorebreak et courants puissants. Vent perturbé près de la falaise.", "Famara"),
("El Trabucador", "Delta de l'Èbre, Catalogne", "Espagne", "ES", 40.632, 0.745, ["SE","S","NW","E"], "flat", 1, [4,5,6,7,8,9], True, False,
 "Langue de sable entre mer et baie : eau plate et pied sur des kilomètres côté baie. Thermique de sud-est l'après-midi.",
 "Très peu de fond côté baie. Le Mestral (NW) descend de la vallée de l'Èbre par rafales violentes.", "Trabucador"),
("Sant Pere Pescador", "Golfe de Roses, Catalogne", "Espagne", "ES", 42.182, 3.110, ["SE","S","N","E"], "chop", 1, [4,5,6,7,8,9], True, True,
 "Grande plage du golfe de Roses, thermique de sud-est réglé comme une horloge en été. Tramontane forte hors saison.",
 "Tramontane side-off et très forte. Zones kite et windsurf balisées en été.", "Sant Pere Pescador"),
("Praia do Guincho", "Cascais", "Portugal", "PT", 38.732, -9.473, ["N","NW"], "waves", 3, [5,6,7,8,9], True, True,
 "La Nortada accélère au pied de la Serra de Sintra : vent fort et vagues puissantes. Un spot mythique pour le wave et le big air.",
 "Shorebreak violent, courants, rochers des deux côtés. Experts uniquement.", "Guincho"),
("Lagoa de Óbidos", "Foz do Arelho", "Portugal", "PT", 39.425, -9.215, ["N","NW","W"], "flat", 1, [5,6,7,8,9], True, True,
 "Grande lagune abritée de la houle, eau plate et bancs de sable. La Nortada y rentre proprement en été.",
 "Courant fort dans le chenal à l'embouchure. Bancs de sable changeants.", "Obidos"),
("Cabedelo", "Viana do Castelo", "Portugal", "PT", 41.680, -8.835, ["N","NW"], "mixed", 2, [5,6,7,8,9], True, True,
 "Le spot du nord du Portugal. Nortada thermique très régulière l'après-midi, plat près de la digue et vagues plus au sud.",
 "Eau froide même en été. Digue sous le vent du chenal.", "Viana do Castelo"),
("Lo Stagnone", "Marsala, Sicile", "Italie", "IT", 37.870, 12.462, ["N","NW","S","SE"], "flat", 1, [4,5,6,7,8,9,10], True, False,
 "Immense lagune fermée, de l'eau jusqu'à la taille partout. L'un des meilleurs spots au monde pour apprendre et pour le freestyle.",
 "Très peu de fond : chutes à plat douloureuses, foil impossible sur la majeure partie.", "Stagnone"),
("Porto Pollo", "Sardaigne", "Italie", "IT", 41.190, 9.322, ["W","NW","E"], "chop", 2, [4,5,6,7,8,9,10], True, True,
 "Isthme avec deux baies face à la Corse. L'effet venturi des Bouches de Bonifacio renforce le Mistral.",
 "Baie kite étroite et chargée en été. Vent rafaleux près du bord.", "Porto Pollo"),
("Punta Trettu", "Sud Sardaigne", "Italie", "IT", 39.112, 8.440, ["NW","W","SE"], "flat", 1, [4,5,6,7,8,9,10], True, False,
 "Lagune ultra plate et peu profonde face à l'île de Sant'Antioco. Le Maestrale y est laminaire.",
 "Fond très faible, herbiers. Mise à l'eau étroite, réguler le nombre d'ailes en l'air.", "Punta Trettu"),
("Campione del Garda", "Lac de Garde", "Italie", "IT", 45.757, 10.749, ["N","S"], "chop", 3, [4,5,6,7,8,9], True, True,
 "Le Pelèr (nord) souffle fort le matin, l'Ora (sud) prend le relais l'après-midi. Décor de falaises, haut lieu du wing foil.",
 "Plage minuscule, décollage délicat, falaises. Kite réservé aux riders autonomes.", "Campione"),
("Lac de Silvaplana", "Engadine", "Suisse", "CH", 46.452, 9.793, ["SW","W"], "chop", 2, [6,7,8,9], True, True,
 "À 1 800 m d'altitude, le vent de la Maloja se lève chaque après-midi d'été par beau temps. Berceau du kite en Suisse.",
 "Eau à 12 °C, air moins dense (prendre une aile plus grande). Zone de décollage réglementée.", "Silvaplana"),
("Pounda", "Paros, Cyclades", "Grèce", "GR", 37.040, 25.103, ["N","NW","NE"], "flat", 1, [6,7,8,9], True, True,
 "Chenal entre Paros et Antiparos : le Meltem y accélère et l'eau reste plate. Étape historique du tour mondial.",
 "Ferries dans le chenal. Meltem souvent au-dessus de 30 nœuds en juillet-août.", "Pounda"),
("Mikri Vigla", "Naxos, Cyclades", "Grèce", "GR", 37.022, 25.368, ["N","NW","NE"], "chop", 2, [6,7,8,9], True, True,
 "Le Meltem souffle side-on presque tous les jours d'été. Zone plate derrière le récif, clapot au large.",
 "Récif affleurant sous le vent de la baie. Rafales fortes.", "Mikri Vigla"),
("Prasonisi", "Rhodes", "Grèce", "GR", 35.888, 27.762, ["NW","W","N"], "mixed", 2, [6,7,8,9], True, True,
 "Un isthme de sable sépare deux mers : plat d'un côté, vagues de l'autre. Meltem accéléré par la pointe.",
 "Vent offshore côté plat, sécurité bateau conseillée.", "Prasonisi"),
("Brouwersdam", "Zélande", "Pays-Bas", "NL", 51.760, 3.853, ["SW","W","NW","N"], "mixed", 2, [4,5,6,7,8,9,10], True, True,
 "La digue la plus ridée d'Europe du Nord : mer du Nord et vagues d'un côté, lac de Grevelingen tout plat de l'autre.",
 "Courants de marée côté mer. Beaucoup de monde le week-end.", "Brouwersdam"),
("Workum", "Frise, IJsselmeer", "Pays-Bas", "NL", 52.968, 5.412, ["SW","W","NW","S"], "flat", 1, [4,5,6,7,8,9,10], True, True,
 "Bord de l'IJsselmeer, eau douce et peu profonde très loin du bord. Parfait pour apprendre et pour le freestyle.",
 "Clapot court quand le vent monte. Zone kite balisée.", "Workum"),
("Sankt Peter-Ording", "Schleswig-Holstein", "Allemagne", "DE", 54.305, 8.597, ["W","SW","NW","N"], "mixed", 2, [5,6,7,8,9], True, True,
 "Plage de 12 km de long et 2 km de large. Mer du Nord, bancs de sable et lagunes plates à marée basse.",
 "Marnage important, courants. Zones kite strictement délimitées.", "Sankt Peter-Ording"),
("Klitmøller", "Cold Hawaii, Jutland", "Danemark", "DK", 57.042, 8.478, ["W","SW","NW"], "waves", 3, [4,5,8,9,10], True, True,
 "Le Cold Hawaii : les meilleures vagues de la mer du Nord, vent side-on fréquent au passage des dépressions.",
 "Récif de silex, courant, eau froide. Spot de vagues exigeant.", "Klitmøller"),
("Lagune de Dakhla", "Sahara occidental", "Maroc", "MA", 23.905, -15.790, ["N","NE","NW"], "flat", 1, [3,4,5,6,7,8,9,10], True, True,
 "45 km de lagune, alizé de nord quasi quotidien. Eau plate au bord, speed spot à marée basse, vagues côté océan.",
 "Vent side-off par endroits, grands espaces : naviguer à plusieurs. Bancs de sable à marée basse.", "Dakhla"),
("Essaouira", "Côte atlantique", "Maroc", "MA", 31.498, -9.768, ["N","NE","NW"], "chop", 2, [4,5,6,7,8,9], True, True,
 "La cité des alizés. Baie protégée par l'île de Mogador, vent fort de nord tout l'été.",
 "Vent très rafaleux près des remparts. Clapot haché, eau fraîche.", "Essaouira"),
("El Gouna", "Mer Rouge", "Égypte", "EG", 27.405, 33.683, ["N","NW"], "flat", 1, [4,5,6,7,8,9,10], True, True,
 "Lagons turquoise et vent de nord régulier. Eau chaude et plate, parfait pour progresser en saut.",
 "Récif coralien à marée basse : chaussons conseillés. Zones réservées aux centres.", "El Gouna"),
("Lagune de Dahab", "Sinaï", "Égypte", "EG", 28.478, 34.497, ["N","NE"], "flat", 2, [4,5,6,7,8,9,10], True, True,
 "Le vent est canalisé par le golfe d'Aqaba. Lagune plate derrière le banc de sable, speed spot et vagues au large.",
 "Espace kite réduit dans la lagune. Récif corallien sous le vent.", "Dahab"),
("Kite Beach, Santa Maria", "Île de Sal", "Cap-Vert", "CV", 16.622, -22.893, ["NE","E","N"], "mixed", 2, [11,12,1,2,3,4,5], True, True,
 "Alizé de nord-est tout l'hiver. Clapot et petites vagues à Kite Beach, vague de classe mondiale à Ponta Preta.",
 "Vent side-off par endroits, shorebreak. Rochers à l'extrémité sud.", "Kite Beach Sal"),
("Blouberg, Kite Beach", "Le Cap", "Afrique du Sud", "ZA", -33.823, 18.474, ["SE","S"], "waves", 3, [11,12,1,2,3], True, True,
 "La capitale mondiale du big air, théâtre du King of the Air. Le Cape Doctor souffle à 25-40 nœuds avec des kickers parfaits.",
 "Vent très fort, eau à 13 °C, shorebreak. Les sauts à plus de 20 m se paient cher à la réception.", "Bloubergstrand"),
("Langebaan", "Côte ouest", "Afrique du Sud", "ZA", -33.090, 18.033, ["S","SE","SW"], "flat", 1, [11,12,1,2,3], True, True,
 "Lagon protégé à 1 h 30 du Cap. Eau plate, plus chaude que l'océan, vent de sud régulier l'après-midi.",
 "Courant de marée dans le chenal. Zones protégées du parc national.", "Langebaan"),
("Paje", "Zanzibar", "Tanzanie", "TZ", -6.270, 39.540, ["NE","E","SE","S"], "flat", 1, [12,1,2,6,7,8,9], True, True,
 "Lagon protégé par la barrière de corail. Kaskazi (NE) de décembre à mars, Kusi (SE) de juin à septembre.",
 "Oursins et coraux à marée basse. Cultures d'algues sur pieux dans le lagon.", "Paje"),
("Le Morne", "Sud-ouest", "Maurice", "MU", -20.470, 57.312, ["SE","E","S"], "mixed", 2, [5,6,7,8,9,10], True, True,
 "Lagon plat au pied de la montagne et, sur la barrière, la gauche de One Eye. Alizé de sud-est tout l'hiver austral.",
 "Courant sortant fort dans la passe. One Eye : récif à fleur d'eau, experts seulement.", "Le Morne"),
("Cumbuco", "Ceará", "Brésil", "BR", -3.625, -38.730, ["E","SE","NE"], "mixed", 1, [7,8,9,10,11,12], True, True,
 "Le camp de base du kite au Brésil. Alizé garanti de juillet à décembre, lagunes plates de Cauípe et Tabuba à côté.",
 "Shorebreak à marée haute. Barques de pêcheurs (jangadas) sur la plage.", "Cumbuco"),
("Praia do Preá", "Jericoacoara, Ceará", "Brésil", "BR", -2.812, -40.415, ["E","SE","NE"], "chop", 2, [7,8,9,10,11,12], True, True,
 "Le vent le plus fort du Ceará : 25 à 35 nœuds tous les jours en saison. Départ classique des downwinds.",
 "Vent fort et constant, clapot serré. Pêcheurs et filets près du bord.", "Prea"),
("Cabarete", "Côte nord", "République dominicaine", "DO", 19.757, -70.415, ["E","NE"], "mixed", 2, [1,2,3,6,7,8], True, True,
 "Thermique d'est qui se lève en fin de matinée. Plat à l'intérieur du récif, vagues sur le récif.",
 "Récif à 500 m du bord. Kite Beach très chargée l'après-midi.", "Cabarete"),
("Atlantis Beach", "Bonaire", "Caraïbes néerlandaises", "BQ", 12.080, -68.283, ["E","NE","SE"], "flat", 1, [1,2,3,4,5,6,7,8], True, True,
 "Alizé d'est offshore et régulier, eau plate et transparente. Sécurité bateau assurée par les écoles.",
 "Vent offshore : sécu bateau indispensable. Fond corallien près du bord.", "Atlantis Bonaire"),
("Hood River", "Columbia River Gorge, Oregon", "États-Unis", "US", 45.718, -121.520, ["W","SW"], "chop", 2, [6,7,8,9], True, True,
 "La gorge de la Columbia canalise un thermique d'ouest puissant face au courant du fleuve. La Mecque américaine du wing foil.",
 "Courant fort, barges commerciales, eau froide. Vent rafaleux près du banc de sable.", "Hood River"),
("Cape Hatteras", "Outer Banks, Caroline du Nord", "États-Unis", "US", 35.310, -75.520, ["SW","NE","S","N"], "flat", 1, [4,5,6,9,10,11], True, True,
 "Le Pamlico Sound : des kilomètres d'eau plate où l'on a pied. Vagues côté océan pour les jours de houle.",
 "Tempêtes soudaines en été. Fonds très faibles par endroits.", "Cape Hatteras"),
("Kanaha, Kite Beach", "Maui, Hawaï", "États-Unis", "US", 20.900, -156.450, ["NE","E"], "mixed", 2, [5,6,7,8,9], True, True,
 "Alizés renforcés par le venturi entre les volcans. Le berceau du wing foil et du kite moderne.",
 "Récif extérieur, zones et horaires réglementés (pas de kite avant 11 h).", "Kanaha"),
("La Ventana", "Basse-Californie du Sud", "Mexique", "MX", 24.050, -109.990, ["N","NE"], "chop", 1, [11,12,1,2,3], True, True,
 "El Norte souffle tout l'hiver, renforcé par le thermique du désert. Grande baie en arc qui ramène toujours au bord.",
 "Clapot formé l'après-midi. Raies dans le sable : traîner les pieds.", "La Ventana"),
("Mũi Né", "Bình Thuận", "Vietnam", "VN", 10.948, 108.270, ["NE","E"], "chop", 2, [11,12,1,2,3], True, True,
 "Mousson de nord-est de novembre à mars, plus de 20 nœuds presque chaque après-midi.",
 "Shorebreak marqué et clapot. Plage étroite à marée haute.", "Mui Ne"),
("Lagon de Kalpitiya", "Nord-ouest", "Sri Lanka", "LK", 8.230, 79.760, ["SW","W","NE"], "flat", 1, [5,6,7,8,9,12,1,2], True, True,
 "Lagon plat séparé de l'océan par une langue de sable. Mousson de sud-ouest de mai à octobre, 18 à 25 nœuds.",
 "Peu de fond à marée basse. Services médicaux éloignés.", "Kalpitiya"),
("Bulabog Beach", "Boracay", "Philippines", "PH", 11.962, 121.933, ["NE","E"], "flat", 1, [11,12,1,2,3], True, True,
 "Lagon protégé par le récif, mousson Amihan de novembre à mars. Eau chaude et plate.",
 "Lagon étroit et très fréquenté. Oursins à marée basse.", "Bulabog"),
("Safety Bay", "Perth, Australie-Occidentale", "Australie", "AU", -32.305, 115.712, ["SW","S","W"], "flat", 1, [11,12,1,2,3], True, True,
 "Le Fremantle Doctor arrive chaque après-midi d'été. Le Pond est un bassin plat derrière un banc de sable.",
 "Faible profondeur dans le Pond. Zone naturelle protégée à proximité.", "Safety Bay"),
]

def hav(a, b, c, d):
    p = math.pi / 180
    x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742 * math.asin(math.sqrt(x))

def lookup(q):
    url = ("https://www.windguru.cz/int/iapi.php?q=autocomplete_ss&type_info=true&all=0&latlon=1&country=1"
           "&favourite=1&custom=1&stations=0&geonames=0&spots=1&priority_sort=1&query=" + urllib.parse.quote(q))
    raw = subprocess.run(["curl", "-s", "-m", "20", "-H", "Referer: https://www.windguru.cz/", "-A", "Mozilla/5.0", url],
                         capture_output=True, text=True).stdout
    return json.loads(raw).get("suggestions", [])

cache_path = os.path.join(os.path.dirname(__file__), "windguru_ids.json")
cache = json.load(open(cache_path)) if os.path.exists(cache_path) else {}
out = []
for (name, area, country, cc, lat, lon, dirs, water, level, months, kite, wing, desc, haz, q) in S:
    sid = "".join(ch for ch in name.lower().replace(" ", "-") if ch.isalnum() or ch == "-")
    if name not in cache:
        best = None
        try:
            for s in lookup(q):
                if s.get("s") or "lat" not in s: continue
                d = hav(lat, lon, float(s["lat"]), float(s["lon"]))
                if d < 30 and (best is None or d < best[0]):
                    best = (round(d, 1), int(s["data"]), s["value"])
        except Exception as e:
            print("ERR", name, e, file=sys.stderr)
        cache[name] = best
        time.sleep(0.4)
    b = cache[name]
    print(f"{name:32s} -> {b}")
    out.append(dict(id=sid, name=name, area=area, country=country, cc=cc, lat=lat, lon=lon, dirs=dirs, water=water,
                    level=level, months=months, kite=kite, wing=wing, desc=desc, hazards=haz,
                    windguruId=(b[1] if b else None)))
json.dump(cache, open(cache_path, "w"), ensure_ascii=False, indent=1)
json.dump(out, open(os.path.join(os.path.dirname(__file__), "..", "App", "spots.json"), "w"), ensure_ascii=False, indent=1)
print(len(out), "spots,", sum(1 for o in out if o["windguruId"]), "avec identifiant Windguru")
