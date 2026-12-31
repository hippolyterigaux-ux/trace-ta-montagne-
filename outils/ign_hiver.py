#!/usr/bin/env python3
"""Récupère les traces de randonnée hivernale (ski, raquettes) diffusées par
l'IGN pour un massif et les écrit dans donnees/<massif>-hiver.json.

Usage : python3 outils/ign_hiver.py queyras

Ces traces ont été numérisées par la Fondation Petzl avec Skitourenguru pour
limiter l'exposition aux avalanches et aux glissades ; l'IGN les diffuse sous
Licence Ouverte (Etalab). Elles sont livrées en tronçons : chaque tronçon porte
le nom de la trace à laquelle il appartient et dit s'il s'agit d'un « passage
délicat » (risque de glissade dangereuse). Ce programme :

- rassemble les tronçons de chaque trace, y compris ceux qui sortent du massif ;
- retrouve le départ et l'arrivée en situant leurs noms avec la recherche de
  lieux de l'IGN, puis les variantes quand le tracé se dédouble ;
- ajoute les altitudes (le service n'en donne pas), lues dans le relief, après
  avoir resserré les points des longues lignes droites.

Dépendances : Python 3 et Pillow, comme outils/camptocamp.py.
"""
import json
import math
import os
import re
import sys
import tempfile
import time
import urllib.parse
import zlib
from collections import Counter, defaultdict
from datetime import date

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from camptocamp import MASSIFS, dist, elevation, encode_polyline, get  # noqa: E402

WFS = 'https://data.geopf.fr/wfs/ows'
COUCHE = 'TRACES.RANDO.HIVERNALE:traces_rando_hivernale'
LIEUX = 'https://data.geopf.fr/geocodage/search'
PAGE = 5000
MAX_VARIANTES = 6
PAS = 50  # m : écart maximal entre deux points d'un tronçon


def wfs(**params):
    q = {
        'SERVICE': 'WFS', 'VERSION': '2.0.0', 'REQUEST': 'GetFeature', 'TYPENAMES': COUCHE,
        'OUTPUTFORMAT': 'application/json', 'SRSNAME': 'EPSG:4326',
    }
    q.update(params)
    return get(WFS + '?' + urllib.parse.urlencode(q, quote_via=urllib.parse.quote))


def edition():
    """Date d'édition annoncée par le service (« édition : 2026-11-12 »)."""
    try:
        xml = get(WFS + '?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetCapabilities', raw=True).decode('utf-8', 'replace')
        i = xml.index(COUCHE)
        m = re.search(r'dition\s*:?\s*(\d{4}-\d{2}-\d{2})', xml[i:i + 2000])
        return m.group(1) if m else None
    except Exception:
        return None


def dans_emprise(w, s, e, n):
    out, start = [], 0
    while True:
        d = wfs(BBOX=f'{s},{w},{n},{e},urn:ogc:def:crs:EPSG::4326', COUNT=PAGE, STARTINDEX=start)
        out += d['features']
        if len(d['features']) < PAGE:
            break
        start += PAGE
    ids = {f['id'] for f in out}
    if len(ids) != len(out) or ('numberMatched' in d and d['numberMatched'] != len(out)):
        raise SystemExit(f'Pagination incohérente : {len(out)} tronçons lus, {len(ids)} distincts, {d.get("numberMatched")} annoncés')
    return out


def traces_entieres(noms):
    """Tous les tronçons des traces nommées, où qu'ils soient."""
    out = []
    noms = sorted(noms)
    for i in range(0, len(noms), 15):
        lot = noms[i:i + 15]
        filtre = 'nom_de_la_trace IN (' + ','.join("'" + n.replace("'", "''") + "'" for n in lot) + ')'
        start = 0
        while True:
            d = wfs(CQL_FILTER=filtre, COUNT=PAGE, STARTINDEX=start)
            out += d['features']
            if len(d['features']) < PAGE:
                break
            start += PAGE
        print(f'  traces {min(i + 15, len(noms))}/{len(noms)}', end='\r', flush=True)
    print()
    return out


def situer(noms, centre):
    """Positions possibles de chaque nom de lieu : {nom: [(lon, lat), ...]}.
    Les réponses sont gardées quelques jours sur disque pour les relances."""
    cache_path = os.path.join(tempfile.gettempdir(), 'ign-hiver-lieux.json')
    cache = {}
    if os.path.exists(cache_path) and time.time() - os.path.getmtime(cache_path) < 7 * 86400:
        with open(cache_path, encoding='utf-8') as f:
            cache = json.load(f)
    out = {}
    for i, nom in enumerate(sorted(noms)):
        if nom not in cache:
            q = urllib.parse.urlencode({'q': nom, 'index': 'poi', 'limit': 8, 'lon': centre[0], 'lat': centre[1]})
            try:
                d = get(LIEUX + '?' + q)
                cache[nom] = [[f['geometry']['coordinates'], f['properties'].get('score', 0)] for f in d.get('features', [])]
            except Exception:
                cache[nom] = None  # nom que la recherche refuse : on fera sans
            if i % 50 == 0:
                with open(cache_path, 'w', encoding='utf-8') as f:
                    json.dump(cache, f)
                print(f'  lieux {i}/{len(noms)}', end='\r', flush=True)
        out[nom] = [tuple(c) for c, score in (cache[nom] or []) if score >= 0.6]
    with open(cache_path, 'w', encoding='utf-8') as f:
        json.dump(cache, f)
    print()
    return out


def resserre(pts):
    """Ajoute des points sur les lignes droites de plus de PAS mètres."""
    out = [pts[0]]
    for a, b in zip(pts, pts[1:]):
        n = math.ceil(dist(a, b) / PAS)
        for k in range(1, n):
            c = (round(a[0] + (b[0] - a[0]) * k / n, 5), round(a[1] + (b[1] - a[1]) * k / n, 5))
            if c != out[-1] and c != b:
                out.append(c)
        out.append(b)
    return out


def arrondi(c):
    return (round(c[0], 5), round(c[1], 5))


def longueur(pts):
    return sum(dist(a, b) for a, b in zip(pts, pts[1:]))


def encode_suite(vals):
    """Suite d'entiers en écarts successifs, même codage que les « polylines »."""
    out, prev = [], 0
    for v in vals:
        d = v - prev
        prev = v
        d = ~(d << 1) if d < 0 else d << 1
        while d >= 0x20:
            out.append(chr((0x20 | (d & 0x1F)) + 63))
            d >>= 5
        out.append(chr(d + 63))
    return ''.join(out)


def denivele(eles, seuil=5):  # même seuil que js/nav.js
    """Montée et descente cumulées, en ignorant les ondulations sous le seuil."""
    up = down = 0
    ref = eles[0]
    for e in eles[1:]:
        if e - ref >= seuil:
            up += e - ref
            ref = e
        elif ref - e >= seuil:
            down += ref - e
            ref = e
    return round(up), round(down)


class Trace:
    """Les tronçons d'une trace, vus comme un petit réseau."""

    def __init__(self, nom, depart, arrivee, segs):
        self.nom, self.depart, self.arrivee = nom, depart, arrivee
        self.segs = segs  # liste d'index dans la table des tronçons
        self.dep = []  # nœuds de départ
        self.arr = []  # arrivées : ('noeud', nœud) ou ('coupe', index tronçon, index point)
        self.variantes = []


def composantes(arcs):
    """arcs : [(a, b, clé)] -> liste de listes de clés, par morceau connexe."""
    voisins = defaultdict(list)
    for a, b, k in arcs:
        voisins[a].append((b, k))
        voisins[b].append((a, k))
    vus, out = set(), []
    for depart in voisins:
        if depart in vus:
            continue
        pile, cles = [depart], set()
        while pile:
            u = pile.pop()
            if u in vus:
                continue
            vus.add(u)
            for v, k in voisins[u]:
                cles.add(k)
                if v not in vus:
                    pile.append(v)
        out.append(sorted(cles))
    return out


def chemins(arcs, dep, est_arrivee, limite=400):
    """Chemins sans repasser par un même nœud, de dep à un nœud d'arrivée.
    arcs : [(a, b, ref_aller, ref_retour, longueur)]. Retourne [(longueur, [refs])]."""
    voisins = defaultdict(list)
    for a, b, aller, retour, lg in arcs:
        voisins[a].append((b, aller, lg))
        voisins[b].append((a, retour, lg))
    out = []

    def avance(u, vus, refs, lg):
        if len(out) >= limite:
            return
        if est_arrivee(u) and refs:
            out.append((lg, list(refs)))
            return
        for v, ref, l in voisins[u]:
            if v in vus:
                continue
            vus.add(v)
            refs.append(ref)
            avance(v, vus, refs, lg + l)
            refs.pop()
            vus.discard(v)

    avance(dep, {dep}, [], 0)
    return sorted(out, key=lambda c: c[0])


def main():
    cle = sys.argv[1] if len(sys.argv) > 1 else 'queyras'
    nom_massif, (w, s, e, n) = MASSIFS[cle]

    print('Tronçons dans le massif…')
    noms = {f['properties']['nom_de_la_trace'] for f in dans_emprise(w, s, e, n) if f['properties'].get('nom_de_la_trace')}
    print(f'{len(noms)} traces touchent le massif ; lecture des traces entières…')
    feats = traces_entieres(noms)

    # Table des tronçons (le service répète certains enregistrements).
    table, index = [], {}
    par_trace = defaultdict(dict)
    for f in feats:
        p = f['properties']
        g = f['geometry']
        if not g or g['type'] != 'LineString' or len(g['coordinates']) < 2:
            continue
        pts = []
        for c in g['coordinates']:
            c = arrondi(c)
            if not pts or c != pts[-1]:
                pts.append(c)
        if len(pts) < 2:
            continue
        pts = resserre(pts)
        k = p['cleabs']
        if k not in index:
            index[k] = len(table)
            table.append({'pts': pts, 'd': bool(p.get('passage_delicat'))})
        else:
            t = table[index[k]]
            if t['pts'] != pts:
                raise SystemExit(f'Tronçon {k} : deux géométries différentes')
            t['d'] = t['d'] or bool(p.get('passage_delicat'))
        par_trace[p['nom_de_la_trace']][index[k]] = (p.get('toponyme_de_depart') or '', p.get('toponyme_d_arrivee') or '')

    print(f'{len(table)} tronçons distincts ; lecture des altitudes…')
    sans = 0
    for i, t in enumerate(table):
        t['z'] = []
        for c in t['pts']:
            z = elevation(c[0], c[1])
            if z is None:
                sans += 1
                z = t['z'][-1] if t['z'] else 0
            t['z'].append(round(z))
        t['lg'] = longueur(t['pts'])
        if i % 200 == 0:
            print(f'  {i}/{len(table)}', end='\r', flush=True)
    print()
    if sans:
        print(f'ATTENTION : {sans} points sans altitude')

    dedans = lambda c: w <= c[0] <= e and s <= c[1] <= n  # noqa: E731
    alt_noeud = {}
    for t in table:
        alt_noeud[t['pts'][0]] = t['z'][0]
        alt_noeud[t['pts'][-1]] = t['z'][-1]

    # Une trace par morceau connexe (un même nom peut exister dans deux massifs).
    traces = []
    for nom, segs in par_trace.items():
        arcs = [(table[i]['pts'][0], table[i]['pts'][-1], i) for i in segs]
        for morceau in composantes(arcs):
            if not any(dedans(c) for i in morceau for c in table[i]['pts']):
                continue
            dep, arr = Counter(segs[i] for i in morceau).most_common(1)[0][0]
            traces.append(Trace(nom, dep, arr, morceau))
    morceaux = Counter(t.nom for t in traces)
    print(f'{len(traces)} traces ; noms en plusieurs morceaux : {sum(1 for v in morceaux.values() if v > 1)}')

    # ----- Départ et arrivées
    # Les tronçons ne disent pas dans quel sens va la trace. On situe donc les
    # noms de départ et d'arrivée avec la recherche de lieux de l'IGN, et on
    # recoupe : les traces d'un même lieu de départ partent du même endroit.
    print("Recherche des lieux de départ et d'arrivée…")
    lieux = situer({x for tr in traces for x in (tr.depart, tr.arrivee) if x}, ((w + e) / 2, (s + n) / 2))

    for tr in traces:
        deg = Counter()
        for i in tr.segs:
            deg[table[i]['pts'][0]] += 1
            deg[table[i]['pts'][-1]] += 1
        tr.deg = deg
        tr.libres = [k for k, v in deg.items() if v == 1]
        tr.zmax = max(z for i in tr.segs for z in table[i]['z'])
        tr.coupe = None
        tr.arr_source = 'lieu'
        # Arrivée : le nœud du réseau le plus proche du lieu d'arrivée.
        proche = min(((dist(k, c), k) for k in deg for c in lieux.get(tr.arrivee, [])), default=(1e9, None))
        if proche[0] <= 250:
            a = proche[1]
            tr.arr = {a} | {k for k in tr.libres if dist(k, a) <= 400 and abs(alt_noeud[k] - alt_noeud[a]) <= 150}
        else:
            tr.arr = None  # décidé plus bas, une fois le départ connu

    # Départs sûrs : la trace n'a qu'un bout libre en dehors de l'arrivée.
    connus = defaultdict(set)
    for tr in traces:
        if tr.arr:
            reste = [k for k in tr.libres if k not in tr.arr]
            if len(reste) == 1:
                connus[tr.depart].add(reste[0])

    stats = Counter()
    doutes = []  # traces décidées par le relief seul, à relire en cas de doute
    for tr in traces:
        candidats = [k for k in tr.libres if not tr.arr or k not in tr.arr]
        sus = connus.get(tr.depart, set())
        pres = lambda k: any(dist(k, c) <= 150 for c in sus)  # noqa: E731
        if tr.arr and len(candidats) == 1:
            tr.dep = candidats
            stats['départ : seul bout libre'] += 1
        elif any(pres(k) for k in candidats):
            tr.dep = [k for k in candidats if pres(k)]
            stats['départ : bout libre connu par une autre trace'] += 1
        elif any(pres(k) for k in tr.deg if not tr.arr or k not in tr.arr):
            tr.dep = [min((k for k in tr.deg if pres(k) and (not tr.arr or k not in tr.arr)), key=lambda k: min(dist(k, c) for c in sus))]
            stats['départ : nœud connu par une autre trace'] += 1
        else:
            # Rien de connu : le point bas, parmi les bouts libres s'il y en a.
            bas = [k for k in candidats if alt_noeud[k] < (min(alt_noeud[k] for k in tr.deg) + tr.zmax) / 2]
            proche = min(((dist(k, c), k) for k in tr.deg for c in lieux.get(tr.depart, [])), default=(1e9, None))
            if bas:
                tr.dep = [min(bas, key=lambda k: alt_noeud[k])]
                stats['départ : bout libre le plus bas'] += 1
                doutes.append(('départ : bout libre le plus bas', tr.nom))
            elif proche[0] <= 400 and (not tr.arr or proche[1] not in tr.arr):
                tr.dep = [proche[1]]
                stats['départ : nœud proche du lieu de départ'] += 1
                doutes.append(('départ : nœud proche du lieu de départ', tr.nom))
            else:
                tr.dep = [min((k for k in tr.deg if not tr.arr or k not in tr.arr), key=lambda k: alt_noeud[k])]
                stats['départ : nœud le plus bas'] += 1
                doutes.append(('départ : nœud le plus bas', tr.nom))

        if tr.arr:
            stats['arrivée : lieu situé'] += 1
            continue
        # Arrivée non située : les bouts libres hauts, sinon le point culminant.
        tr.arr_source = 'relief'
        milieu = (min(alt_noeud[k] for k in tr.dep) + tr.zmax) / 2
        autres = [k for k in tr.libres if k not in tr.dep]
        hauts = [k for k in autres if alt_noeud[k] >= milieu]
        if len(autres) == 1:
            tr.arr = set(autres)
            stats['arrivée : autre bout du tracé'] += 1
        elif hauts:
            # Le plus haut, et les bouts voisins s'il y en a (deux points d'une même crête).
            a = max(hauts, key=lambda k: alt_noeud[k])
            tr.arr = {a} | {k for k in hauts if dist(k, a) <= 400 and abs(alt_noeud[k] - alt_noeud[a]) <= 150}
            stats['arrivée : bouts libres hauts'] += 1
            doutes.append(('arrivée : bouts libres hauts', tr.nom))
        else:
            _, i, j = max((table[i]['z'][j], i, j) for i in tr.segs for j in range(len(table[i]['z'])))
            pts = table[i]['pts']
            if j <= 2:
                tr.arr = {pts[0]}
            elif j >= len(pts) - 3:
                tr.arr = {pts[-1]}
            else:
                tr.coupe = (i, j)
                tr.arr = {('sommet',)}
            stats['arrivée : point culminant'] += 1
            doutes.append(('arrivée : point culminant', tr.nom))

    sorties = []
    inutilises = 0
    for tr in traces:
        coupe, arrivees = tr.coupe, tr.arr
        arcs = []
        for i in tr.segs:
            t = table[i]
            a, b = t['pts'][0], t['pts'][-1]
            if coupe and coupe[0] == i:
                j = coupe[1]
                la = longueur(t['pts'][:j + 1])
                arcs.append((a, ('sommet',), [i, 0, j], [i, j, 0], la))
                arcs.append((b, ('sommet',), [i, len(t['pts']) - 1, j], [i, j, len(t['pts']) - 1], t['lg'] - la))
            else:
                arcs.append((a, b, i + 1, -(i + 1), t['lg']))
        trouves = sorted((c for dep in tr.dep for c in chemins(arcs, dep, lambda u: u in arrivees)), key=lambda c: c[0])
        if not trouves:
            stats['sans chemin'] += 1
            print('  sans chemin :', tr.nom)
            continue
        stats['simple' if len(trouves) == 1 else 'variantes'] += 1
        if len(trouves) > MAX_VARIANTES:
            stats['variantes écartées'] += len(trouves) - MAX_VARIANTES

        variantes = []
        for lg, refs in trouves[:MAX_VARIANTES]:
            zs, delicat, pts = [], 0, []
            for r in refs:
                if isinstance(r, int):
                    t = table[abs(r) - 1]
                    z = t['z'] if r > 0 else t['z'][::-1]
                    p = t['pts'] if r > 0 else t['pts'][::-1]
                    if t['d']:
                        delicat += t['lg']
                else:
                    i, a, b = r
                    t = table[i]
                    lo, hi = min(a, b), max(a, b)
                    z, p = t['z'][lo:hi + 1], t['pts'][lo:hi + 1]
                    if a > b:
                        z, p = z[::-1], p[::-1]
                    if t['d']:
                        delicat += longueur(p)
                if pts and pts[-1] != p[0]:
                    raise SystemExit(f'Trace discontinue : {tr.nom}')
                zs += z if not zs else z[1:]
                pts += p if not pts else p[1:]
            up, down = denivele(zs)
            variantes.append({
                's': refs, 'len': round(lg), 'up': up, 'down': down,
                'min': min(zs), 'max': max(zs), 'del': round(delicat),
            })
        pris = {abs(r) - 1 if isinstance(r, int) else r[0] for _, refs in trouves[:MAX_VARIANTES] for r in refs}
        inutilises += sum(table[i]['lg'] for i in tr.segs if i not in pris)
        sortie = {
            'id': zlib.crc32(tr.nom.encode('utf-8')),
            'n': tr.nom, 'de': tr.depart, 'a': tr.arrivee, 'v': variantes,
        }
        # Branches que l'IGN rattache à la trace sans qu'elles mènent à l'arrivée.
        extra = sorted(i for i in tr.segs if i not in pris)
        if extra:
            sortie['x'] = extra
        sorties.append(sortie)

    # Identifiants uniques même si un nom existe en deux morceaux.
    vus = Counter()
    for r in sorted(sorties, key=lambda r: (r['n'], r['v'][0]['len'])):
        vus[r['id']] += 1
        if vus[r['id']] > 1:
            r['id'] = zlib.crc32(f"{r['n']}#{vus[r['id']]}".encode('utf-8'))
    assert len({r['id'] for r in sorties}) == len(sorties)
    sorties.sort(key=lambda r: r['n'])

    # Seuls les tronçons utilisés sont gardés ; les numéros changent donc.
    utilises = sorted({abs(r) - 1 if isinstance(r, int) else r[0] for t in sorties for v in t['v'] for r in v['s']} | {i for t in sorties for i in t.get('x', [])})
    nouveau = {i: k for k, i in enumerate(utilises)}
    for t in sorties:
        for v in t['v']:
            v['s'] = [
                (nouveau[abs(r) - 1] + 1) * (1 if r > 0 else -1) if isinstance(r, int) else [nouveau[r[0]], r[1], r[2]]
                for r in v['s']
            ]
        if 'x' in t:
            t['x'] = [nouveau[i] for i in t['x']]
    segs = []
    for i in utilises:
        t = table[i]
        seg = {'p': encode_polyline(t['pts']), 'z': encode_suite(t['z'])}
        if t['d']:
            seg['d'] = 1
        segs.append(seg)

    data = {
        'massif': nom_massif,
        'date': date.today().isoformat(),
        'edition': edition(),
        'source': 'Fondation Petzl, Skitourenguru et IGN',
        'licence': 'Licence Ouverte 2.0',
        'bbox': [w, s, e, n],
        'segs': segs,
        'routes': sorties,
    }
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'donnees', f'{cle}-hiver.json')
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    km = sum(table[i]['lg'] for i in utilises) / 1000
    for k, v in sorted(stats.items()):
        print(f'  {v:4d}  {k}')
    for lab, nom in sorted(doutes):
        print(f'  [{lab}] {nom}')
    print(f'  tronçons annexes, hors de toute variante : {inutilises / 1000:.1f} km')
    print(f'{len(sorties)} traces, {sum(len(t["v"]) for t in sorties)} variantes, {len(segs)} tronçons, {km:.0f} km de tracé, '
          f'{sum(1 for i in utilises if table[i]["d"])} tronçons délicats, édition {data["edition"]}')
    print(f'{out} : {os.path.getsize(out) // 1024} Ko')


if __name__ == '__main__':
    main()
