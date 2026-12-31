// Sert les fichiers de l'application (APP_DIR) : lecture seule, jamais hors du dossier.
import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.gpx': 'application/gpx+xml; charset=utf-8',
  '.kml': 'application/vnd.google-earth.kml+xml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.wasm': 'application/wasm',
  '.pbf': 'application/x-protobuf',
  '.pdf': 'application/pdf',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
};

export function typeMime(fichier) {
  return TYPES[path.extname(fichier).toLowerCase()] || 'application/octet-stream';
}

function texteSimple(res, statut, message, enTetes = {}) {
  const corps = Buffer.from(message + '\n', 'utf8');
  res.writeHead(statut, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': corps.length,
    'Cache-Control': 'no-store',
    ...enTetes,
  });
  res.end(corps);
}

// Transforme le chemin demandé en liste de noms de dossiers/fichier sûrs, ou null s'il est refusé.
export function segmentsSurs(cheminBrut) {
  let chemin;
  try {
    chemin = decodeURIComponent(cheminBrut);
  } catch {
    return null;
  }
  if (chemin.includes('\0') || chemin.includes('\\')) return null;
  const segments = chemin.split('/').filter((s) => s !== '');
  for (const s of segments) {
    if (s === '.' || s === '..') return null;
    // Aucun fichier caché (.git, .env…), sauf le dossier standard .well-known.
    if (s.startsWith('.') && s !== '.well-known') return null;
  }
  return segments;
}

// `racine` doit exister. Renvoie une fonction (req, res, cheminBrut) qui répond toujours.
export async function creerStatique(racine) {
  const racineReelle = await fs.realpath(racine);
  const dedans = (reel) => reel === racineReelle || reel.startsWith(racineReelle + path.sep);

  // Renvoie { fichier, stat } pour un fichier réel situé dans la racine, sinon null.
  async function trouver(segments) {
    let reel;
    try {
      reel = await fs.realpath(path.join(racineReelle, ...segments));
    } catch {
      return null;
    }
    if (!dedans(reel)) return null; // lien symbolique qui sort du dossier
    const stat = await fs.stat(reel).catch(() => null);
    if (!stat) return null;
    return { fichier: reel, stat };
  }

  return async function servir(req, res, cheminBrut) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return texteSimple(res, 405, 'Méthode non autorisée.', { Allow: 'GET, HEAD' });
    }
    const segments = segmentsSurs(cheminBrut);
    if (!segments) return texteSimple(res, 404, 'Page introuvable.');

    let trouve = await trouver(segments);
    if (trouve && trouve.stat.isDirectory()) {
      if (segments.length > 0 && !cheminBrut.endsWith('/')) {
        // Sans la barre finale, les liens relatifs de la page seraient faux.
        const cible = '/' + segments.map(encodeURIComponent).join('/') + '/';
        return texteSimple(res, 308, 'Redirection.', { Location: cible });
      }
      trouve = await trouver([...segments, 'index.html']);
    }
    if (!trouve || !trouve.stat.isFile()) return texteSimple(res, 404, 'Page introuvable.');

    const { fichier, stat } = trouve;
    const etiquette = `W/"${stat.size.toString(36)}-${Math.floor(stat.mtimeMs).toString(36)}"`;
    const enTetes = {
      'Content-Type': typeMime(fichier),
      // Le téléphone revérifie à chaque fois (réponse 304 très courte si rien n'a changé) :
      // une mise à jour de l'application est donc prise en compte tout de suite.
      'Cache-Control': 'no-cache',
      ETag: etiquette,
      'Last-Modified': stat.mtime.toUTCString(),
    };
    if (req.headers['if-none-match'] === etiquette) {
      res.writeHead(304, enTetes);
      return res.end();
    }
    enTetes['Content-Length'] = stat.size;
    res.writeHead(200, enTetes);
    if (req.method === 'HEAD') return res.end();
    envoyerFichier(res, fichier);
  };
}

// Envoie un fichier en flux ; en cas d'erreur de lecture en cours de route, coupe la connexion.
export function envoyerFichier(res, fichier) {
  const flux = createReadStream(fichier);
  flux.on('error', () => res.destroy());
  res.on('close', () => flux.destroy());
  flux.pipe(res);
}
