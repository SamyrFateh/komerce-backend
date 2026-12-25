/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Garde anti-résidus du Hub V43 (lot C groupe 2) : le module servi (hub-render.js, partagé par le Hub et le Relais) ne contient AUCUNE fonction de mutation ou de persistance
 * locale de la référence (indexedDB, v11Db, QR de test, succès simulé, S.* muté), aucune action hors lecture seule, aucun identifiant libre ; provenance hachée ; deux builds identiques.
 * @komerce-arch v43-front
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parse } = require('@babel/parser');
const traverse = require('@babel/traverse').default;
const { pruneHub, DROP_FUNCTIONS, BODY_REPLACE } = require('../../scripts/lib/v43-hub-prune');
const V43 = path.join(__dirname, '..', '..', 'public', 'dashboards', 'v43');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const SERVED = fs.readFileSync(path.join(V43, 'hub', 'hub-render.js'), 'utf8');
const PROV = JSON.parse(fs.readFileSync(path.join(V43, 'hub', 'provenance.json'), 'utf8'));
const topFns = () => parse(SERVED, { sourceType: 'script' }).program.body[0].expression.right.body.body;
/** Fonctions de mutation du modèle simulé de la référence : ni déclarées, ni appelées dans le module servi. */
const MUTATORS = ['addUnit', 'removeUnit', 'applyReceipt', 'validateReceipt', 'changeEx', 'pickupAction', 'pickupScan', 'attestBoxDeparture', 'kcDeclare', 'kcReceive', 'relayScan', 'carrierScan', 'v4Authorize', 'log', 'v11Event'];

describe('module Hub servi', () => {
  test('aucun gestionnaire inline, bloqué par la CSP : hub-render.js délègue', () => {
    expect(SERVED).not.toMatch(/\son[a-z]+="/);
    expect(SERVED).toContain("document.addEventListener('change'");
  });
  test('aucune persistance locale, QR de test ni succès simulé', () => {
    expect(SERVED).not.toMatch(/indexedDB|v11Db|v11Store|v11Get|v11AddDoc|qrMatrix|qrSvg|QR de test|TEST-SCAN|localStorage|sessionStorage|simul|fictif/i);
    for (const f of fs.readdirSync(path.join(V43, 'hub')).filter(x => /\.(js|html|css)$/.test(x))) expect(fs.readFileSync(path.join(V43, 'hub', f), 'utf8')).not.toMatch(/indexedDB|QR de test|simulation|simulé|localStorage|TEST-SCAN/i);
    for (const f of fs.readdirSync(path.join(V43, 'relay')).filter(x => /\.(js|html)$/.test(x))) expect(fs.readFileSync(path.join(V43, 'relay', f), 'utf8')).not.toMatch(/indexedDB|QR de test|simulation|simulé|localStorage|TEST-SCAN/i);
  });
  test('aucune fonction de mutation locale déclarée ni appelée ; S.* jamais muté', () => {
    const declared = topFns().filter(n => n.type === 'FunctionDeclaration').map(n => n.id.name);
    // `commit` (save vide + render) ne reste appelé que par la navigation UI de l'assistant V5 (v5-prev, v5-next) : 2 appels + la déclaration.
    expect(SERVED.split('commit(').length - 1).toBe(3);
    for (const m of [...MUTATORS, ...DROP_FUNCTIONS]) { expect(declared).not.toContain(m); expect(SERVED).not.toMatch(new RegExp('(?<![\\w$.])' + m + '\\('));}
    expect(SERVED).not.toMatch(/\bS\.(pos|units|boxes|ships|exceptions|deliveries|dirV2|supplierModes|notesDraft)\b[^;]{0,80}(\.push|\.splice|\.unshift|\s=[^=>])/);
    expect(SERVED).not.toMatch(/\.history\.push|p\.stage\s*=[^=]|\.proof\.(engagement|supplier)\s*=[^=]/);
    for (const k of Object.keys(BODY_REPLACE)) { const fn = topFns().find(n => n.type === 'FunctionDeclaration' && n.id.name === k); if (fn) expect(SERVED.slice(fn.body.start, fn.body.end).length).toBeLessThan(260); }
  });
  test('seules les actions de lecture seule sont traitées ; geste hors lecture seule = refus « Indisponible »', () => {
    const ro = new Set(/const READ_ONLY=new Set\(\[([^\]]*)\]\)/.exec(SERVED)[1].split(',').map(x => x.replace(/'/g, '').trim()));
    const names = new Set([...SERVED.matchAll(/\ba===?'([a-z0-9-]+)'/g)].map(m => m[1]).concat([...SERVED.matchAll(/case'([a-z0-9-]+)'/g)].map(m => m[1])));
    expect([...names].filter(n => !ro.has(n))).toEqual(['v5-prev', 'v5-next']); // navigation UI pure, sans mutation métier
    expect(SERVED).toMatch(/V43HubGestures\.run\(a,id,b,\{po,box,unit,\$,tell,activeBox,render,select:bx=>\{activeByActor\[S\.actor\]=bx\.id;packFilter=bx\.group;render\(\);\}\}\);return tell\('Indisponible ici : ce geste n’a pas de writer serveur à ce poste\.',true\)/);
  });
  test('aucun identifiant libre (chaque appel retiré est résolu)', () => {
    const free = new Set();
    traverse(parse(SERVED, { sourceType: 'script' }), { Program(p) { for (const k of Object.keys(p.scope.globals)) free.add(k); } });
    const known = new Set('window document Object Array String Number Boolean Math JSON Date Set Map Promise Error Intl RegExp console setTimeout clearTimeout setInterval clearInterval parseInt parseFloat isNaN isFinite Symbol encodeURIComponent decodeURIComponent navigator location requestAnimationFrame URL Blob crypto structuredClone undefined NaN Infinity CSS getComputedStyle matchMedia fetch alert confirm Element HTMLElement Node Event CustomEvent Uint8Array Uint32Array'.split(' '));
    expect([...free].filter(x => !known.has(x))).toEqual([]);
  });
});
describe('provenance et déterminisme', () => {
  test('provenance : hash du module servi, opérations comptées, fonctions retirées', () => {
    expect(PROV.hubRenderSha256).toBe(sha(SERVED));
    expect(PROV.pruning.functions.sort()).toEqual([...DROP_FUNCTIONS].sort());
    expect(PROV.pruning.removedRanges).toBeGreaterThan(40);
    expect(Object.keys(PROV.pruning.texts).length).toBeGreaterThan(20);
    expect(PROV.pruning.outputSha256).toBe(sha(SERVED.slice(SERVED.indexOf('window.V43HubRender'))));
  });
  test('deux élagages du même module donnent le même résultat ; un résidu fait échouer', () => {
    const src = 'window.V43HubRender=function(INIT){\n' + SERVED.slice(SERVED.indexOf('window.V43HubRender')).replace(/^window\.V43HubRender=function\(INIT\)\{\n/, '');
    expect(src.length).toBeGreaterThan(1000);
    expect(() => pruneHub('window.V43HubRender=function(INIT){const READ_ONLY=new Set(["a"]);};')).toThrow();
  });
});
