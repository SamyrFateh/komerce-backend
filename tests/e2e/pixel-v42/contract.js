/**
 * @brief Contrat des fixtures du harnais pixel V42 : toute clé d'une fixture doit exister dans le sérialiseur serveur
 * correspondant (aucune donnée que le serveur ne produit pas). Analyse statique, sans exécuter le serveur.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { parse } = require('@babel/parser');

/** Noms de clés (littéraux d'objet) produits dans les fonctions nommées d'un fichier serveur (toute profondeur). */
function serverKeys(file, fnNames) {
  const ast = parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', file), 'utf8'), { sourceType: 'script', errorRecovery: true });
  const keys = new Set();
  const walk = (n, inside) => {
    if (!n || typeof n.type !== 'string') return;
    const isFn = (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression') && n.id && fnNames.includes(n.id.name);
    const on = inside || isFn;
    if (on && n.type === 'ObjectProperty' && !n.computed) keys.add(n.key.name || String(n.key.value));
    if (on && n.type === 'ObjectMethod' && !n.computed) keys.add(n.key.name);
    // `ligne.cle = ...` produit aussi une clé du sérialiseur.
    if (on && n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed && n.left.property.name) keys.add(n.left.property.name);
    for (const k of Object.keys(n)) {
      const v = n[k];
      if (Array.isArray(v)) v.forEach(c => walk(c, on)); else if (v && typeof v.type === 'string') walk(v, on);
    }
  };
  walk(ast.program, false);
  return keys;
}
/** Clés d'une fixture, toute profondeur, indices de tableau ignorés. */
function fixtureKeys(value, acc = new Set()) {
  if (Array.isArray(value)) value.forEach(v => fixtureKeys(v, acc));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { acc.add(k); fixtureKeys(v, acc); }
  return acc;
}
const extra = (fixture, server) => [...fixtureKeys(fixture)].filter(k => !server.has(k)).sort();
module.exports = { serverKeys, fixtureKeys, extra };
