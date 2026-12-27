/**
 * @komerce-arch
 * @role          storefront-bundle
 * @domain        platform-ops
 * @layer         bootstrap
 * @criticality   high
 * @inputs        public/boutique/index.html, public/boutique/build/dist/manifest.json
 * @outputs       page de la boutique pointant vers les fichiers regroupés
 * @depends       utils/logger
 * @used-by       server.js, bootstrap/html-routes.js, bootstrap/storefront-pages.js
 * @doctrine      repli_automatique_sur_les_sources
 * @impact-areas  boutique, performance
 * @version       2026-12
 *
 * Le build (`npm run build`) regroupe et allège scripts et styles. S'il manque ou s'il est
 * illisible, la page garde ses fichiers d'origine : la boutique s'ouvre, seulement moins vite.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const log = require('../utils/logger').child({ module: 'storefront-bundle' });

const pages = new Map();

/** Remplace chaque fichier source par sa version construite ; un fichier inconnu du build reste tel quel. */
function applyBundle(html, files) {
  return html.replace(/(\s(?:src|href)=")(\/boutique\/[^"?]+)(?:\?[^"]*)?(")/g, (tag, before, source, after) =>
    (Object.hasOwn(files, source) ? before + files[source] + after : tag));
}

function readManifest(boutiqueDir) {
  try {
    const { files } = JSON.parse(fs.readFileSync(path.join(boutiqueDir, 'build', 'dist', 'manifest.json'), 'utf8'));
    const built = Object.values(files).every(url => fs.existsSync(path.join(boutiqueDir, 'build', 'dist', path.basename(url))));
    if (built) return files;
    log.warn('Build de la boutique incomplet : fichiers d’origine servis');
  } catch (error) {
    if (error.code !== 'ENOENT') log.warn({ err: error.message }, 'Build de la boutique illisible : fichiers d’origine servis');
  }
  return {};
}

/** Le build ne change pas pendant la vie du serveur : le manifeste est lu une fois par dossier. */
async function readStorefront(boutiqueDir) {
  if (!pages.has(boutiqueDir)) pages.set(boutiqueDir, readManifest(boutiqueDir));
  return applyBundle(await fs.promises.readFile(path.join(boutiqueDir, 'index.html'), 'utf8'), pages.get(boutiqueDir));
}

async function sendStorefront(res, boutiqueDir) {
  try {
    const html = await readStorefront(boutiqueDir);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    return res.send(html);
  } catch (error) {
    log.error({ err: error.message }, 'Page de la boutique illisible');
    return res.status(503).send('Boutique temporairement indisponible');
  }
}

module.exports = { applyBundle, readStorefront, sendStorefront };
