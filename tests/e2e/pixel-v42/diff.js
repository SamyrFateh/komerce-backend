/**
 * @brief Comparaison pixel (pixelmatch + pngjs) de deux captures PNG ; zones masquées remplies à l'identique des deux côtés.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const pixelmatch = require('pixelmatch');

const PAD = [255, 0, 255, 255]; // magenta : surface absente d'un côté = pixels différents

function pad(png, w, h) {
  const out = new PNG({ width: w, height: h });
  for (let i = 0; i < w * h; i++) out.data.set(PAD, i * 4);
  PNG.bitblt(png, out, 0, 0, png.width, png.height, 0, 0);
  return out;
}
/** @returns {{diffPixels:number,totalPixels:number,pct:number,sizeA:number[],sizeB:number[]}} */
function compare(bufA, bufB, diffPath) {
  const a = PNG.sync.read(bufA), b = PNG.sync.read(bufB);
  const w = Math.max(a.width, b.width), h = Math.max(a.height, b.height);
  const A = pad(a, w, h), B = pad(b, w, h), D = new PNG({ width: w, height: h });
  const diffPixels = pixelmatch(A.data, B.data, D.data, w, h, { threshold: 0, includeAA: true });
  if (diffPath) { fs.mkdirSync(path.dirname(diffPath), { recursive: true }); fs.writeFileSync(diffPath, PNG.sync.write(D)); }
  const totalPixels = w * h;
  return { diffPixels, totalPixels, pct: +(100 * diffPixels / totalPixels).toFixed(3), sizeMaquette: [a.width, a.height], sizeApp: [b.width, b.height] };
}
async function compareRegion(reference, application, selector, diffPath) {
  const regions = [reference, application].map(page => page.locator(selector));
  const positions = await Promise.all(regions.map(region => region.boundingBox()));
  if (positions.some(position => !position)) throw new Error('Région pixel absente : ' + selector);
  const [before, after] = await Promise.all(regions.map(region => region.screenshot()));
  return { selecteur: selector, positions, ...compare(before, after, diffPath) };
}
module.exports = { compare, compareRegion };
