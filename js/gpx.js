// Lecture et écriture de fichiers GPX.

function num(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function childText(el, tag) {
  for (const c of el.children) {
    if (c.localName === tag) return c.textContent.trim();
  }
  return '';
}

function readPoint(el) {
  const lat = num(el.getAttribute('lat'));
  const lon = num(el.getAttribute('lon'));
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon, ele: num(childText(el, 'ele')) };
}

/**
 * Analyse un texte GPX.
 * Retourne { name, points: [{lat, lon, ele}], waypoints: [{lat, lon, ele, name}] }.
 * Toutes les traces et tous les segments sont mis bout à bout ; à défaut de
 * trace (<trk>), on utilise l'itinéraire (<rte>).
 */
export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error("Ce fichier n'est pas un GPX lisible.");
  }
  const byTag = (tag) => [...doc.getElementsByTagNameNS('*', tag)];

  let points = byTag('trkpt').map(readPoint).filter(Boolean);
  if (points.length < 2) points = byTag('rtept').map(readPoint).filter(Boolean);
  if (points.length < 2) {
    throw new Error('Aucune trace trouvée dans ce fichier GPX.');
  }

  // Retire les doublons consécutifs, qui donneraient des segments de longueur nulle.
  const clean = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const a = clean[clean.length - 1];
    const b = points[i];
    if (a.lat !== b.lat || a.lon !== b.lon) clean.push(b);
  }
  if (clean.length < 2) throw new Error('La trace ne contient qu\'un seul point.');

  const waypoints = byTag('wpt')
    .map((el) => {
      const p = readPoint(el);
      if (!p) return null;
      p.name = childText(el, 'name') || childText(el, 'desc') || 'Point';
      return p;
    })
    .filter(Boolean);

  let name = '';
  const trk = byTag('trk')[0] || byTag('rte')[0];
  if (trk) name = childText(trk, 'name');
  if (!name) {
    const meta = byTag('metadata')[0];
    if (meta) name = childText(meta, 'name');
  }

  return { name, points: clean, waypoints };
}

function esc(s) {
  return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]);
}

/** Construit un GPX à partir de points enregistrés [{lat, lon, ele, t}]. */
export function buildGpx(name, points) {
  const pts = points
    .map((p) => {
      const ele = p.ele != null ? `<ele>${p.ele.toFixed(1)}</ele>` : '';
      const time = p.t ? `<time>${new Date(p.t).toISOString()}</time>` : '';
      return `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${ele}${time}</trkpt>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="GPS Rando" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
}
