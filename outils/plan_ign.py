#!/usr/bin/env python3
"""Prépare la carte vectorielle de l'IGN (« Plan IGN ») pour l'appli.

L'IGN publie sa carte sous forme de données (tuiles vectorielles) et d'une
feuille de style qui dit comment les dessiner. Dessinée par le téléphone, la
carte reste nette à tous les zooms et les noms restent droits quand on la
tourne. Ce script range dans carte-ign/ tout ce qu'il faut pour la dessiner
sans réseau :

  plan.json      les couches du style, adaptées à la montagne
  pictos.*       les pictogrammes et motifs (refuges, glaciers, éboulis…)
  polices/       les caractères des trois polices utilisées

Usage : python3 outils/plan_ign.py
Source : Géoplateforme de l'IGN (data.geopf.fr), licence ouverte Etalab 2.0.
"""

import io
import json
import pathlib
import urllib.parse
import urllib.request

RESSOURCES = 'https://data.geopf.fr/annexes/ressources/vectorTiles'
STYLE = f'{RESSOURCES}/styles/PLAN.IGN/standard.json'
PICTOS = f'{RESSOURCES}/styles/PLAN.IGN/sprite/PlanIgn'
POLICES = f'{RESSOURCES}/fonts'

SORTIE = pathlib.Path(__file__).resolve().parent.parent / 'carte-ign'
SOURCE = 'ign-net'

# Niveau de tuiles le plus détaillé utilisé par l'appli. Au-delà, le téléphone
# agrandit ces tuiles (elles restent nettes : ce sont des tracés, pas des
# images). Sentiers, bâtiments, courbes de niveau et noms y sont tous présents,
# et la carte à garder dans le téléphone pèse quatre fois moins qu'au niveau 16.
NIVEAU_MAX = 15

# Polices du style d'origine -> dossier dans carte-ign/polices/.
POLICE = {
    'Source Sans Pro': 'regular',
    'Source Sans Pro Regular': 'regular',
    'Source Sans Pro Italic': 'italic',
    'Source Sans Pro Bold': 'bold',
    'Source Sans Pro Semibold': 'bold',
}
ORIGINE = {'regular': 'Source Sans Pro Regular', 'italic': 'Source Sans Pro Italic', 'bold': 'Source Sans Pro Bold'}
PLAGES = ['0-255', '256-511', '8192-8447']
# Dans la plage 256-511, seuls ces caractères servent aux noms de nos montagnes
# (français, italien) : le fichier passe de 70 Ko à quelques Ko.
GARDES_256 = set('ŒœŸŠšŽžĆćČčĐđŁłŃńŐőŘřŚśŞşŤťŮůŰűŹźŻżĀāĒēĪīŌōŪūĞğİıŇňĚě')

# Couches sans intérêt en montagne, ou dont les données n'existent qu'aux
# niveaux 17 et 18 (cadastre, numéros de rue, bornes).
INUTILES = ('parcellaire_', 'toponyme_parcellaire_', 'toponyme_routier_borne')

# Le style d'origine efface ces couches en zoomant fort : en montagne on les
# veut jusqu'au bout (courbes de niveau, altitudes, points cotés).
TOUJOURS = ('oro_courbe', 'oro_ponc', 'oro_lin')

# Au-delà de ce zoom, le style d'origine passe à un dessin de plan de ville
# (sentiers en larges bandes blanches…) : on garde le dessin du zoom 17.
ZOOM_FIGE = 17

# Couches du sol (teintes d'altitude, forêts, glaciers, lacs) : l'ombrage du
# relief se glisse juste au-dessus, sous les courbes, les chemins et les noms.
SOL = ('fond_opaque', 'oro_relief', 'ocs_', 'hydro_surf')

# Courbes de niveau : plus marquées que sur le plan d'origine, pour lire la
# pente d'un coup d'œil. (couleur d'origine -> couleur, épaisseur multipliée)
COURBES = {'#D9C8A9': '#C2A47A'}
EPAISSEUR_COURBES = 1.3


def lire(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'outil-carte/1.0'})
    with urllib.request.urlopen(req, timeout=60) as rep:
        return rep.read()


# --- Protobuf minimal, pour alléger un fichier de caractères ---------------

def varint(data, i):
    val = 0
    dec = 0
    while True:
        o = data[i]
        i += 1
        val |= (o & 0x7F) << dec
        if not o & 0x80:
            return val, i
        dec += 7


def ecrire_varint(val):
    out = bytearray()
    while True:
        o = val & 0x7F
        val >>= 7
        if val:
            out.append(o | 0x80)
        else:
            out.append(o)
            return bytes(out)


def champs(data):
    """Champs d'un message : (numéro, type, valeur brute, octets complets)."""
    i = 0
    while i < len(data):
        debut = i
        cle, i = varint(data, i)
        num, typ = cle >> 3, cle & 7
        if typ == 0:
            val, i = varint(data, i)
        elif typ == 2:
            n, i = varint(data, i)
            val = data[i:i + n]
            i += n
        elif typ == 5:
            val = data[i:i + 4]
            i += 4
        elif typ == 1:
            val = data[i:i + 8]
            i += 8
        else:
            raise ValueError(f'type protobuf inattendu : {typ}')
        yield num, typ, val, data[debut:i]


def alleger_police(data, gardes):
    """Ne garde, dans un fichier de caractères, que ceux de l'ensemble donné."""
    sortie = bytearray()
    for num, typ, val, brut in champs(data):
        if num != 1 or typ != 2:  # 1 = pile de polices
            sortie += brut
            continue
        pile = bytearray()
        for n2, t2, v2, b2 in champs(val):
            if n2 == 3 and t2 == 2:  # 3 = un caractère
                code = next(v for n3, _, v, _ in champs(v2) if n3 == 1)
                if chr(code) not in gardes:
                    continue
            pile += b2
        sortie += ecrire_varint((1 << 3) | 2) + ecrire_varint(len(pile)) + pile
    return bytes(sortie)


# --- Style ------------------------------------------------------------------

def police(valeur):
    """Remplace les noms de polices, y compris dans les fonctions par paliers."""
    if isinstance(valeur, list) and valeur and all(isinstance(v, str) for v in valeur):
        return [POLICE[valeur[0]]]
    if isinstance(valeur, dict) and 'stops' in valeur:
        return {**valeur, 'stops': [[z, police(v)] for z, v in valeur['stops']]}
    raise ValueError(f'police inattendue : {valeur!r}')


def figer(valeur):
    """Retire, dans les valeurs qui dépendent du zoom, les paliers au-delà de ZOOM_FIGE."""
    if isinstance(valeur, dict):
        if 'stops' in valeur and 'property' not in valeur:
            paliers = [p for p in valeur['stops'] if p[0] <= ZOOM_FIGE]
            if not paliers:
                return valeur['stops'][0][1]
            if len(paliers) == 1:
                return paliers[0][1]
            return {**valeur, 'stops': paliers}
        return {k: figer(v) for k, v in valeur.items()}
    return valeur


def epaissir(valeur, facteur):
    if isinstance(valeur, dict):
        return {**valeur, 'stops': [[z, round(v * facteur, 2)] for z, v in valeur['stops']]}
    return round(valeur * facteur, 2)


def adapter(style):
    couches = []
    for c in style['layers']:
        sl = c.get('source-layer', '')
        if sl.startswith(INUTILES):
            continue
        if c.get('minzoom', 0) > NIVEAU_MAX + 1:
            continue  # prévue pour des données plus fines que celles qu'on charge
        c = dict(c)
        c['source'] = SOURCE
        # Au-delà du niveau chargé, la carte agrandit les mêmes données : les
        # couches visibles à ce moment-là le restent jusqu'au zoom maximal.
        if sl.startswith(TOUJOURS) or c.get('maxzoom', 99) > NIVEAU_MAX + 1:
            c.pop('maxzoom', None)
        if 'text-font' in c.get('layout', {}):
            c['layout'] = {**c['layout'], 'text-font': police(c['layout']['text-font'])}
        for cle in ('paint', 'layout'):
            if cle in c:
                c[cle] = figer(c[cle])
        if sl == 'oro_courbe' and c['type'] == 'line':
            p = dict(c['paint'])
            p['line-color'] = COURBES.get(p['line-color'], p['line-color'])
            p['line-width'] = epaissir(p['line-width'], EPAISSEUR_COURBES)
            c['paint'] = p
        couches.append(c)
    # Noms courts : ceux d'origine sont longs et pourraient croiser ceux de l'appli.
    for i, c in enumerate(couches):
        c['id'] = f'n{i}'
    # Les couches du sol sont en tête du style : on compte combien.
    sol = 0
    while couches[sol].get('source-layer', '').startswith(SOL) and couches[sol]['type'] == 'fill':
        sol += 1
    return couches, sol


def main():
    SORTIE.mkdir(exist_ok=True)

    style = json.loads(lire(STYLE))
    couches, sol = adapter(style)
    plan = {'niveauMax': NIVEAU_MAX, 'sol': sol, 'couches': couches}
    (SORTIE / 'plan.json').write_text(json.dumps(plan, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f"plan.json : {len(couches)} couches sur {len(style['layers'])}, dont {sol} pour le sol")

    # Pictogrammes : la même planche sert à toutes les densités d'écran.
    (SORTIE / 'pictos.json').write_bytes(lire(f'{PICTOS}.json'))
    image = lire(f'{PICTOS}.png')
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(image)).convert('RGBA')
        tampon = io.BytesIO()
        im.quantize(colors=256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.NONE).save(tampon, 'PNG', optimize=True)
        if tampon.tell() < len(image):
            image = tampon.getvalue()
    except ImportError:
        pass  # sans Pillow, la planche est gardée telle quelle
    (SORTIE / 'pictos.png').write_bytes(image)
    print(f'pictos.png : {len(image) // 1024} Ko')

    total = 0
    for dossier, nom in ORIGINE.items():
        (SORTIE / 'polices' / dossier).mkdir(parents=True, exist_ok=True)
        for plage in PLAGES:
            data = lire(f'{POLICES}/{urllib.parse.quote(nom)}/{plage}.pbf')
            if plage == '256-511':
                data = alleger_police(data, GARDES_256)
            (SORTIE / 'polices' / dossier / f'{plage}.pbf').write_bytes(data)
            total += len(data)
    print(f'polices : {total // 1024} Ko')


if __name__ == '__main__':
    main()
