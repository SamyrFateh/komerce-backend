#!/usr/bin/env node
/**
 * Regroupe et allège la boutique pour la mise en ligne : `node scripts/build-storefront.js`.
 *
 * Les sources restent servies telles quelles en développement. Le résultat va dans
 * public/boutique/build/dist/ (non versionné), avec un manifeste que lit
 * bootstrap/storefront-bundle.js. Le nom de chaque fichier porte l'empreinte de son contenu.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const esbuild = require('esbuild');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'build', 'dist');
const JS_TARGET = 'es2020';
const CSS_TARGET = ['safari14', 'chrome87'];
// Scripts classiques chargés avant le module principal ; market-registry.js est produit par le serveur.
const CLASSIC = ['anti-fouc', 'preload-css-swap', 'market-context', 'hero-bootstrap', 'market-hydration', 'komerce-api'];
const STYLES = ['base', 'critical-home', 'components', 'desktop'];

async function build({ root = ROOT, out = OUT } = {}) {
  const files = {};
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  const emit = (source, contents) => {
    const { name, ext } = path.parse(source);
    const hash = crypto.createHash('sha256').update(contents).digest('hex').slice(0, 12);
    fs.writeFileSync(path.join(out, `${name}-${hash}${ext}`), contents);
    files[`/boutique/${source}`] = `/boutique/build/dist/${name}-${hash}${ext}`;
  };

  const main = await esbuild.build({
    entryPoints: [path.join(root, 'js', 'main.js')],
    bundle: true, format: 'esm', minify: true, target: JS_TARGET, write: false, legalComments: 'none', logLevel: 'warning',
  });
  emit('js/main.js', main.outputFiles[0].contents);

  for (const name of CLASSIC) {
    const source = `js/${name}.js`;
    // Script classique : ses noms globaux restent visibles des autres, seuls espaces et syntaxe sont réduits.
    const { code } = await esbuild.transform(fs.readFileSync(path.join(root, source), 'utf8'),
      { minifyWhitespace: true, minifySyntax: true, target: JS_TARGET, legalComments: 'none' });
    emit(source, code);
  }
  for (const name of STYLES) {
    const source = `css/dist/${name}.css`;
    const { code } = await esbuild.transform(fs.readFileSync(path.join(root, source), 'utf8'),
      { loader: 'css', minify: true, target: CSS_TARGET, legalComments: 'none' });
    emit(source, code);
  }
  // Écrit en dernier : sans manifeste, le serveur garde les sources.
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ files }, null, 2));
  return files;
}

module.exports = { build };

if (require.main === module) {
  build().then(files => console.log(`Boutique construite : ${Object.keys(files).length} fichiers`))
    .catch((error) => { console.error(error); process.exit(1); });
}
