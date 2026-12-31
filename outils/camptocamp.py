#!/usr/bin/env python3
"""Récupère les itinéraires de ski de randonnée de Camptocamp pour un massif
et les écrit dans donnees/<massif>.json, que l'application affiche sur la carte.

Usage : python3 outils/camptocamp.py queyras

Les itinéraires Camptocamp sont sous licence CC BY-SA 3.0. L'interface de
Camptocamp n'accepte pas les appels venant directement de l'application
(origine non autorisée), d'où cette récupération préalable.

Dépendances : Python 3 et Pillow (pour lire les altitudes du relief quand la
trace n'en contient pas).
"""
import io
import json
import math
import os
import sys
import time
import urllib.request
from datetime import date

API = 'https://api.camptocamp.org'
DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
DEM_Z = 13

# Emprises : lon ouest, lat sud, lon est, lat nord
MASSIFS = {
    'queyras': ('Queyras', (6.50, 44.52, 7.13, 44.93)),
}

R = 6378137.0


def to3857(lon, lat):
    return lon * math.pi / 180 * R, math.log(math.tan((90 + lat) * math.pi / 360)) * R


def to4326(x, y):
    return x / R * 180 / math.pi, (2 * math.atan(math.exp(y / R)) - math.pi / 2) * 180 / math.pi


def get(url, raw=False, tries=4):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'gps-rando-outil/1.0'})
            with urllib.request.urlopen(req, timeout=40) as res:
                data = res.read()
            return data if raw else json.loads(data)
        except Exception as e:  # réseau capricieux : on réessaie
            if attempt == tries - 1:
                raise
            time.sleep(1.5 * (attempt + 1))


# ---------------------------------------------------------------- Altitudes

_tiles = {}


def dem_tile(x, y):
    from PIL import Image
    key = (x, y)
    if key not in _tiles:
        try:
            img = Image.open(io.BytesIO(get(DEM.format(z=DEM_Z, x=x, y=y), raw=True))).convert('RGB')
            _tiles[key] = img.load()
        except Exception:
            _tiles[key] = None
    return _tiles[key]


def dem_pixel(px, py):
    """Altitude au pixel global (px, py) du niveau DEM_Z."""
    n = 256 * 2 ** DEM_Z
    px = min(max(px, 0), n - 1)
    py = min(max(py, 0), n - 1)
    t = dem_tile(px // 256, py // 256)
    if t is None:
        return None
    r, g, b = t[px % 256, py % 256]
    return r * 256 + g + b / 256 - 32768


def elevation(lon, lat):
    """Altitude interpolée (bilinéaire) depuis les tuiles de relief."""
    n = 256 * 2 ** DEM_Z
    fx = (lon + 180) / 360 * n - 0.5
    s = math.sin(math.radians(lat))
    fy = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * n - 0.5
    x0, y0 = math.floor(fx), math.floor(fy)
    tx, ty = fx - x0, fy - y0
    v = [dem_pixel(x0 + dx, y0 + dy) for dy in (0, 1) for dx in (0, 1)]
    if any(e is None for e in v):
        return None
    return (v[0] * (1 - tx) + v[1] * tx) * (1 - ty) + (v[2] * (1 - tx) + v[3] * tx) * ty


# ------------------------------------------------------------------ Tracés

def dist(a, b):
    """Distance approchée en mètres entre deux points (lon, lat)."""
    kx = math.cos(math.radians((a[1] + b[1]) / 2)) * 111195
    return math.hypot((a[0] - b[0]) * kx, (a[1] - b[1]) * 111195)


def simplify(pts, tol):
    """Douglas-Peucker sur des points (lon, lat, ...) ; tolérance en mètres."""
    if len(pts) < 3:
        return pts
    lat0 = pts[0][1]
    kx = math.cos(math.radians(lat0)) * 111195
    xy = [((p[0] - pts[0][0]) * kx, (p[1] - lat0) * 111195) for p in pts]
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = xy[a]
        dx, dy = xy[b][0] - ax, xy[b][1] - ay
        l2 = dx * dx + dy * dy
        worst, wi = -1, -1
        for i in range(a + 1, b):
            t = ((xy[i][0] - ax) * dx + (xy[i][1] - ay) * dy) / l2 if l2 else 0
            t = max(0, min(1, t))
            d = math.hypot(ax + t * dx - xy[i][0], ay + t * dy - xy[i][1])
            if d > worst:
                worst, wi = d, i
        if worst > tol:
            keep[wi] = True
            stack += [(a, wi), (wi, b)]
    return [p for p, k in zip(pts, keep) if k]


def line_from_geometry(geom):
    """Tracé unique (liste de (lon, lat, alt ou None)) depuis un GeoJSON en EPSG:3857."""
    if geom['type'] == 'LineString':
        parts = [geom['coordinates']]
    elif geom['type'] == 'MultiLineString':
        parts = geom['coordinates']
    else:
        return []
    lines = []
    for part in parts:
        line = []
        for c in part:
            lon, lat = to4326(c[0], c[1])
            ele = c[2] if len(c) > 2 and c[2] not in (None, 0) else None
            line.append((lon, lat, ele))
        if len(line) >= 2:
            lines.append(line)
    if not lines:
        return []
    # Morceaux mis bout à bout s'ils se suivent ; sinon on garde le plus long.
    out = lines[0]
    for nxt in lines[1:]:
        if dist(out[-1], nxt[0]) < 250:
            out = out + nxt
        elif dist(out[-1], nxt[-1]) < 250:
            out = out + nxt[::-1]
        elif len(nxt) > len(out):
            out = nxt
    return out


def encode_polyline(pts):
    """Encodage « polyline » (précision 5) de points (lon, lat)."""
    out = []
    plat = plon = 0
    for lon, lat in pts:
        ilat, ilon = round(lat * 1e5), round(lon * 1e5)
        for v in (ilat - plat, ilon - plon):
            v = ~(v << 1) if v < 0 else v << 1
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return ''.join(out)


def title(doc):
    loc = next((l for l in doc.get('locales', []) if l.get('lang') == 'fr'), None) or (doc.get('locales') or [{}])[0]
    prefix = loc.get('title_prefix')
    name = loc.get('title') or ''
    return f'{prefix} : {name}' if prefix else name


# -------------------------------------------------------------------- Main

def main():
    key = sys.argv[1] if len(sys.argv) > 1 else 'queyras'
    name, (w, s, e, n) = MASSIFS[key]
    x0, y0 = to3857(w, s)
    x1, y1 = to3857(e, n)
    bbox = f'{int(x0)},{int(y0)},{int(x1)},{int(y1)}'

    docs = []
    offset = 0
    while True:
        page = get(f'{API}/routes?act=skitouring&bbox={bbox}&pl=fr&limit=100&offset={offset}')
        docs += page['documents']
        offset += 100
        print(f'liste : {len(docs)} / {page["total"]}', flush=True)
        if offset >= page['total'] or not page['documents']:
            break

    with_trace = [d for d in docs if (d.get('geometry') or {}).get('has_geom_detail')]
    print(f'{len(with_trace)} itinéraires avec trace sur {len(docs)}', flush=True)

    routes = []
    places = {}
    for i, d in enumerate(with_trace):
        rid = d['document_id']
        try:
            full = get(f'{API}/routes/{rid}?pl=fr')
            geom = json.loads(full['geometry']['geom_detail'])
        except Exception as err:
            print(f'  {rid} ignoré : {err}', flush=True)
            continue
        line = simplify(line_from_geometry(geom), 4)
        if len(line) < 2:
            continue
        length = sum(dist(a, b) for a, b in zip(line, line[1:]))
        if length < 300:
            continue
        # Altitudes : celles de la trace si elle en a partout, sinon celles du relief.
        if any(p[2] is None for p in line):
            eles = [elevation(p[0], p[1]) for p in line]
        else:
            eles = [p[2] for p in line]
        has_ele = all(v is not None for v in eles)

        assoc = full.get('associations', {})
        wps = []
        for wp in assoc.get('waypoints', []):
            wid = wp['document_id']
            try:
                c = json.loads(wp['geometry']['geom'])['coordinates']
            except Exception:
                continue
            lon, lat = to4326(c[0], c[1])
            if wid not in places:
                places[wid] = {
                    'id': wid, 'n': title(wp), 't': wp.get('waypoint_type'), 'e': wp.get('elevation'),
                    'lat': round(lat, 5), 'lon': round(lon, 5), 'r': [],
                }
            places[wid]['r'].append(rid)
            wps.append(wid)

        outings = []
        for o in (assoc.get('recent_outings') or {}).get('documents', [])[:4]:
            outings.append({'id': o['document_id'], 'd': o.get('date_start'), 't': title(o), 'c': o.get('condition_rating')})

        route = {
            'id': rid, 'n': title(full),
            'up': full.get('height_diff_up'), 'down': full.get('height_diff_down'),
            'min': full.get('elevation_min'), 'max': full.get('elevation_max'),
            'ski': full.get('ski_rating'), 'lab': full.get('labande_global_rating'),
            'expo': full.get('ski_exposition'), 'ori': full.get('orientations') or [],
            'len': round(length), 'wp': wps, 'main': full.get('main_waypoint_id'),
            'out': outings, 'nout': (assoc.get('recent_outings') or {}).get('total', 0),
            'p': encode_polyline([(p[0], p[1]) for p in line]),
        }
        if has_ele:
            route['z'] = [round(v) for v in eles]
        routes.append(route)
        if (i + 1) % 20 == 0:
            print(f'  {i + 1} / {len(with_trace)}', flush=True)
        time.sleep(0.12)  # on ménage le serveur de Camptocamp

    data = {
        'massif': name,
        'date': date.today().isoformat(),
        'source': 'Camptocamp.org',
        'licence': 'CC BY-SA 3.0',
        'bbox': [w, s, e, n],
        'routes': routes,
        'places': [p for p in places.values() if p['r']],
    }
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'donnees', f'{key}.json')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(routes)} itinéraires, {len(data["places"])} lieux -> {out} ({os.path.getsize(out) // 1024} Ko)')


if __name__ == '__main__':
    main()
