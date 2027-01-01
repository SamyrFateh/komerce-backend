/**
 * @e2e v44-to-validate.spec.js
 * @feature dashboard
 * @brief V44 : la Direction valide une fiche simple, le responsable de marché fixe son prix et publie.
 */
'use strict';
const { test, expect } = require('@playwright/test');
const { join } = require('node:path');
const { readFileSync } = require('node:fs');
const base = join(__dirname, '../../public/dashboards/v44/bridge');

async function open(page, answers, mount, start) {
  await page.setContent('<main><div id="host"></div></main>');
  // L'import du socle n'a pas d'adresse dans une page sans URL : on injecte les deux feuilles.
  const css = file => readFileSync(join(base, file), 'utf8').replace(/@import[^;]+;/g, '');
  await page.addStyleTag({ content: css('../../v43/canon-navigation.css') + css('transaction-forms.css') });
  await page.addScriptTag({ path: join(base, 'to-validate.js') });
  await page.evaluate(async ({ answers, mount, start }) => {
    window.writes = []; window.catalogue = [];
    window.fetch = async (url, o = {}) => {
      const body = typeof o.body === 'string' ? JSON.parse(o.body) : null;
      if (body && !url.endsWith('price-preview')) { window.writes.push([o.method, url.split('/api/')[1], body]); window.done = !url.endsWith('local-price'); }
      const key = Object.keys(answers).sort((a, b) => b.length - a.length).find(k => url.includes(k));
      if (o.body instanceof FormData) window.sent = Object.fromEntries([...new Set(o.body.keys())].map(k => [k, o.body.getAll(k).map(v => (v instanceof File ? v.name : v))]));
      let out = (body&&answers['POST '+key]) || (window.done && answers.after ? answers.after : answers[key] || { ok: true });
      if (answers.stagedView && window.sent?.image && !o.body && url.endsWith('/revision')) out = answers.stagedView;
      if (url.endsWith('price-preview')) out = { currency: 'XAF', variable_cost_local: 3800, contribution_local: body.amount - 3800, minimum_safe_price_local: 5300, below_variable: body.amount <= 3800, requires_market_gate: body.amount < 5300, can_proceed: body.amount > 3800 };
      return { ok: true, status: 200, json: async () => structuredClone(out) };
    };
    await window.V44ToValidate[mount](document.getElementById('host'), { market: 'CM', start, onCatalogue: v => window.catalogue.push(v) });
  }, { answers, mount, start });
}
const pic = { key: 'sun', label: 'Marche au soleil', icon: 'M0 0h1' };

const rubrique = (page, name) => page.locator('.tv-rubriques').getByRole('button', { name, exact: true }).click();
const modifier = page => page.locator('[data-geste="fiche.modifier"]').click();
test('Direction : photo retirée, rayon et vérification exigés, prix seulement conseillés', async ({ page }) => {
  await open(page, {
    '/to-validate/KPR-1': { product_ref: 'KPR-1', source_title: 'Solar light', name: 'Lampe solaire', sure: true, facts: [pic], fact_options: [pic, { key: 'gift', label: 'À offrir', icon: 'M0 0h1' }],
      photos: [{ id: 'a', url: 'data:,', text: false }, { id: 'b', url: 'data:,', text: true }], category: null, subcategory: null,
      categories: [{ key: 'maison', label: 'Maison', subcategories: [{ key: 'deco', label: 'Déco' }] }], supplier: { name: 'CJ', automatic: true }, choices: [], blockers: [], only_market: null,
      checks: ['Deux variantes portent le même nom.'], proofs: null, shelf_origin: null,
      technical: [{ label: 'Codes SKU', value: '1 à la validation', status: 'COMPUTED', origin: 'créés par Komerce' }, { label: 'Poids', value: null, status: 'MISSING', origin: null }],
      prices: [{ market: 'CM', name: 'Cameroun', currency: 'XAF', amount: 6654 }] },
    '/to-validate?view': { counts: { todo: 1, done: 0, rejected: 0 }, items: [{ product_ref: 'KPR-1' }] },
    after: { counts: { todo: 0, done: 1, rejected: 0 }, items: [] },
  }, 'mount');
  await expect(page.locator('.tv-card')).toHaveCount(0);
  await page.getByRole('button', { name: /KPR-1/ }).click();
  await expect(page.getByText('Deux variantes portent le même nom.')).toBeVisible();
  await rubrique(page, 'Photos');
  await expect(page.locator('.tv-media-panel').getByText(/1 \/ 2 sélectionnées/)).toBeVisible();
  await expect(page.locator('.tv-prices input')).toHaveCount(0);
  await rubrique(page, 'Fournisseur');
  await expect(page.locator('.tv-gaps')).toHaveText(/^À compléter : /);
  await expect(page.locator('.tv-sheet-dialog details')).toHaveCount(0);
  await page.getByRole('button', { name: 'Valider la fiche' }).click();
  await expect(page.locator('.tv-sheet-dialog .tv-status')).toHaveText('Cochez la vérification des photos.');
  await expect(page.locator('.tv-rubriques [aria-pressed=true]')).toHaveText('Photos');
  await rubrique(page, 'Produit');
  await page.getByLabel('Rayon').selectOption('maison|deco');
  await page.getByLabel(/photos sélectionnées/).check();
  await page.getByRole('button', { name: 'Valider la fiche' }).click();
  await expect(page.getByText('Tout est traité')).toBeVisible();
  const writes = await page.evaluate(() => window.writes);
  expect(writes).toHaveLength(1);
  expect(writes[0][2]).toMatchObject({ name: 'Lampe solaire', facts: ['sun'], category: 'maison', subcategory: 'deco', removed_photos: ['b'], photos_without_text: true });
});

test('Responsable : à perte interdit, prix risqué signalé, puis publié', async ({ page }) => {
  await open(page, {
    'price_state=undecided': { ready_to_sell: { pagination: { total: 1 }, items: [{ product_id: 'p1', product_ref: 'KPR-1', product_name: 'Lampe solaire', image_url: null, can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6653.3, currency: 'XAF' } }] } },
    after: { ready_to_sell: { pagination: { total: 0 }, items: [] } },
  }, 'mountMarket');
  await page.getByRole('button', { name: /KPR-1/ }).click();
  const publish = page.getByRole('button', { name: 'Publier', exact: true });
  await expect(page.locator('.tv-verdict')).toContainText('Il vous reste');
  await page.getByLabel(/Votre prix/).fill('3000');
  await expect(page.locator('.tv-verdict')).toContainText('À perte');
  await expect(publish).toBeDisabled();
  await page.getByLabel(/Votre prix/).fill('4500');
  await expect(page.locator('.tv-verdict')).toContainText('Prix risqué');
  await page.getByLabel(/Votre prix/).fill('7 500');
  await expect(publish).toBeEnabled();
  await publish.click();
  await expect(page.getByText('Tout est publié')).toBeVisible();
  const writes = await page.evaluate(() => window.writes);
  expect(writes.map(w => w[1].split('/').pop())).toEqual(['local-price', 'activate']);
  expect(writes[0][2].amount).toBe(7500);
});

const FORM = { currencies: ['XAF'], suppliers: [{ id: 's1', name: 'Atelier Baba' }], shelves: [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }, { category: 'mode', category_label: 'Mode', subcategory: 'femme', label: 'Femme' }] };
// Vraie image : la fiche la décode et l'optimise en WebP avant l'envoi.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const image = name => ({ name, mimeType: 'image/png', buffer: PNG });
/** PNG d'une seule couleur : deux photos distinctes restent distinctes après optimisation. */
const BLUE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQUHEHAADbAIQihwrSAAAAAElFTkSuQmCC', 'base64');

test('Produit local : rayon et dessins proposés, nouveau vendeur, variantes, plusieurs photos et justificatifs', async ({ page }) => {
  await open(page, {
    'local-products/form': FORM,
    'local-products/suggest': { shelf: { category: 'maison', subcategory: 'deco', origin: 'glossaire' }, facts: [pic] },
    'price_state=undecided': { ready_to_sell: { pagination: { total: 0 }, items: [] } },
    'local-products/review': { counts:{todo:1},items:[{product_ref:'KPR-LOCAL',name:'Lampe solaire',origin:'Full Local',supplier:'Atelier Baba',market_code:'CM'}] },
    'local-products': { ok: true, result: { status: 'TO_APPROVE' } },
  }, 'mountMarket');
  await page.getByRole('button', { name:'+ Nouvelle fiche' }).click();
  await page.locator('[data-files=photos]').setInputFiles([image('a.png'), image('b.png')]);
  await page.locator('[data-files=photos]').setInputFiles([image('c.png')]);
  await rubrique(page, 'Photos');
  await page.getByRole('button', { name: 'Retirer b.png' }).click();
  await rubrique(page, 'Produit');
  await page.locator('[data-files=proofs]').setInputFiles([image('recu.png')]);
  await page.getByLabel('Nom commercial').fill('Lampe solaire');
  await expect(page.getByText(/Rayon proposé par Komerce \(glossaire\)/)).toBeVisible();
  await expect(page.locator('.tv-facts').getByText('Marche au soleil')).toBeVisible();
  await expect(page.getByLabel('Rayon')).toHaveValue('maison|deco');
  await rubrique(page, 'Fournisseur');
  await page.getByLabel(/Prix d’achat, une pièce/).fill('4 000');
  await rubrique(page, 'Variantes');
  await page.getByLabel('Ajouter ou coller').fill('Rouge');
  await page.getByRole('button', { name: 'Ranger' }).click();
  await page.getByLabel('Pièces Rouge', { exact: true }).fill('6');
  await rubrique(page, 'Fournisseur');
  await expect(page.getByLabel('Nombre de pièces achetées')).toBeHidden();
  await expect(page.getByLabel('Nom du vendeur')).toBeHidden();
  await page.getByLabel('Acheté à').selectOption('');
  await page.getByLabel('Nom du vendeur').fill('Marché central');
  await page.getByRole('button', { name: 'Créer le produit local' }).click();
  await expect(page.getByText(/Fiche créée. Validez-la ici/)).toBeVisible();
  expect(await page.evaluate(() => window.sent)).toEqual({ photos: ['photo-1.webp', 'photo-3.webp'], proofs: ['recu.png'], name: ['Lampe solaire'], price: ['4000'], currency: ['XAF'], supplier_name: ['Marché central'], category: ['maison'], subcategory: ['deco'], photo_variants: ['["",""]'], variants: ['[{"label":"Rouge","options":{"Couleur":"Rouge"},"quantity":6,"price":null,"reference":""}]'] });
});

test('Variantes : liste collée, tailles par couleur, photos rangées, vidéo déposée, aperçu client fidèle', async ({ page }) => {
  const fs = require('node:fs'), root = join(__dirname, '../../public');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.route('http://fiche.test/**', r => {
    const name = new URL(r.request().url()).pathname;
    if (name === '/') return r.fulfill({ contentType: 'text/html', body: '<main></main>' });
    const file = root + (name === '/boutique/' ? '/boutique/index.html' : name);
    return fs.existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404 });
  });
  await page.goto('http://fiche.test/');
  const shelves = [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }];
  await open(page, { '/product-sheet/form': { currencies: ['AED'], shelves, suppliers: [{ id: 's1', name: 'Deira', used: true, currency: 'AED' }] }, '/product-sheet': { ok: true, result: { status: 'TO_APPROVE', draft_only: true, product_ref: 'KPR-NEUF' } }, '/to-validate?view=todo': { counts: { todo: 0, done: 0 }, items: [] } }, 'mount');
  await page.evaluate(() => { const api = window.fetch; window.posts = [];
    window.fetch = async (url, o) => {
      if (url === '/boutique/') return new Response(await new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', url); x.onload = () => ok(x.responseText); x.onerror = no; x.send(); }), { headers: { 'Content-Type': 'text/html' } });
      if (o?.body instanceof FormData) window.posts.push([url.split('/api/')[1], Object.fromEntries([...new Set(o.body.keys())].map(k => [k, o.body.getAll(k).map(v => (v instanceof File ? v.name : v))]))]);
      return api(url, o);
    }; });
  await page.locator('[data-geste="fiche.creer"]').first().click();
  await page.getByLabel('Nom commercial').fill('Kasaka anjouanais');
  await page.locator('select[name=shelf]').selectOption('maison|deco');
  await page.locator('[data-files=photos]').setInputFiles([image('kasaka-bordeaux-face.png'), image('kasaka-bordeaux-dos.png'), { ...image('kasaka-bleu-nuit-face.png'), buffer: BLUE }, image('IMG_2041.png'), image('a5.png'), image('a6.png')]);
  await page.locator('[data-files=video]').setInputFiles([{ name: 'demo.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }]);
  await rubrique(page, 'Variantes');
  // Coller suffit : la liste est rangée sans autre geste.
  await page.getByLabel('Ajouter ou coller').evaluate(n => { n.value = 'Couleurs : Bordeaux, Bleu nuit\nTailles : S, M, L, XL\nBleu nuit, M\n'; n.dispatchEvent(new ClipboardEvent('paste', { bubbles: true })); });
  const row = name => page.locator(`[data-variant-row="${name}"]`);
  await expect(row('Bordeaux').locator('.tv-var-photo')).toHaveCount(2);
  await expect(row('Bleu nuit').locator('.tv-var-photo')).toHaveCount(1);
  for (const size of ['S', 'XL']) await row('Bleu nuit').getByRole('button', { name: size, exact: true }).click();
  await expect(page.getByRole('heading', { name: '6 variantes' })).toBeVisible();
  await page.getByRole('button', { name: 'Déplacer IMG_2041.png' }).click();
  await page.getByRole('button', { name: 'Placer la photo sur Bleu nuit' }).click();
  await expect(row('Bleu nuit').locator('.tv-var-photo')).toHaveCount(2);
  // La vraie fiche client : couleur d'abord, tailles ensuite, celles qui n'existent pas ne sont pas proposées.
  const client = page.frameLocator('.tv-preview-frame'), option = v => client.locator(`#k-modal-variants [data-option-value="${v}"]`);
  await expect(option('Bleu nuit')).toBeVisible();
  await expect(option('S')).toHaveAttribute('data-option-state', 'INCOMPATIBLE');
  await expect(option('M')).toHaveAttribute('data-option-state', 'AVAILABLE');
  // Chaque couleur porte sa propre photo ; une taille n'en porte aucune.
  const src = v => option(v).locator('img').getAttribute('src');
  expect(await src('Bleu nuit')).not.toBe(await src('Bordeaux'));
  await expect(option('M').locator('img')).toHaveCount(0);
  await row('Bordeaux').getByRole('button', { name: 'Bordeaux', exact: true }).click();
  await expect(option('S')).toHaveAttribute('data-option-state', 'AVAILABLE');
  // Annuler revient sur le dernier geste.
  await page.getByRole('button', { name: 'Retirer Bordeaux', exact: true }).click();
  await expect(row('Bordeaux')).toHaveCount(0);
  await page.getByRole('button', { name: 'Annuler', exact: true }).click();
  await expect(row('Bordeaux').locator('.tv-var-photo')).toHaveCount(2);
  await page.getByRole('button', { name: 'Créer la fiche' }).click();
  await expect.poll(() => page.evaluate(() => window.posts.length)).toBe(2);
  const [[, sheet], [videoUrl, video]] = await page.evaluate(() => window.posts);
  expect(JSON.parse(sheet.variants[0]).map(v => v.options)).toEqual([...['S', 'M', 'L', 'XL'].map(Taille => ({ Couleur: 'Bordeaux', Taille })), ...['M', 'L'].map(Taille => ({ Couleur: 'Bleu nuit', Taille }))]);
  expect(JSON.parse(sheet.photo_variants[0])).toEqual(['Bordeaux', 'Bordeaux', 'Bleu nuit', 'Bleu nuit', '', '']);
  expect(sheet.photos).toHaveLength(6);
  expect([videoUrl, video.video]).toEqual(['admin/workspaces/catalog/to-validate/KPR-NEUF/video', ['demo.mp4']]);
});

test('Rien ne se perd : brouillon toujours proposé, ce qui manque est dit, la fiche se reprend en entier', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('http://fiche.test/**', r => r.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://fiche.test/');
  const answers = { '/product-sheet/form': { currencies: ['AED', 'EUR'], shelves: [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }], suppliers: [{ id: 's1', name: 'Deira', used: true, currency: 'AED' }, { id: 's2', name: 'Souk', used: true, currency: 'AED' }] }, '/product-sheet': { ok: true, result: { status: 'TO_APPROVE', product_ref: 'KPR-NEUF' } }, '/to-validate?view=todo': { counts: { todo: 0, done: 0 }, items: [] } };
  await open(page, answers, 'mount');
  const draft = page.getByRole('button', { name: 'Enregistrer le brouillon' }), create = page.getByRole('button', { name: 'Créer la fiche' });
  await page.locator('[data-geste="fiche.creer"]').click();
  await page.getByLabel('Nom commercial').fill('Kasaka');
  await page.locator('select[name=shelf]').selectOption('maison|deco');
  await page.locator('[data-files=photos]').setInputFiles([image('kasaka-bordeaux.png'), image('vue.png')]);
  await page.locator('[data-files=video]').setInputFiles([{ name: 'demo.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') }]);
  await rubrique(page, 'Variantes');
  await page.getByLabel('Ajouter ou coller').fill('Bordeaux'); await page.getByRole('button', { name: 'Ranger' }).click();
  await page.getByLabel('Pièces Bordeaux', { exact: true }).fill('4');
  await rubrique(page, 'Fournisseur'); await page.getByLabel('Acheté à').selectOption('s2');
  // Le cas réel du 01/01/2027 : des pièces saisies, sans prix ni facture.
  await create.click();
  await expect(page.locator('.tv-sheet-footer .tv-status')).toHaveText('Il manque : le prix d’achat, la facture ou le reçu. Votre saisie est gardée.');
  await expect(page.getByLabel(/Prix d’achat, une pièce/)).toBeFocused();
  expect(await page.evaluate(() => window.sent?.name)).toBeUndefined();
  await draft.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.tv-started')).toContainText('Kasaka');
  // Même après avoir rechargé la page.
  await page.goto('http://fiche.test/'); await open(page, answers, 'mount');
  await page.getByRole('button', { name: 'Reprendre Kasaka' }).click();
  await expect(page.getByLabel('Nom commercial')).toHaveValue('Kasaka');
  await expect(page.locator('select[name=shelf]')).toHaveValue('maison|deco');
  await expect(page.getByText(/Vidéo prête : demo.mp4/)).toHaveCount(1);
  await rubrique(page, 'Variantes');
  await expect(page.getByLabel('Pièces Bordeaux', { exact: true })).toHaveValue('4');
  await expect(page.locator('[data-variant-row="Bordeaux"] .tv-var-photo')).toHaveCount(1);
  await rubrique(page, 'Fournisseur'); await expect(page.getByLabel('Acheté à')).toHaveValue('s2');
  await page.getByLabel(/Prix d’achat, une pièce/).fill('45'); await page.getByLabel('N° de facture ou de reçu').fill('R-1');
  await create.click();
  await expect(page.getByText(/Fiche créée/)).toBeVisible();
  const sent = await page.evaluate(() => window.sent);
  expect(sent.video || sent.photos).toBeTruthy();
  await expect(page.locator('.tv-started')).toBeHidden();
  // Fermer par la croix garde aussi, sans question ; supprimer demande confirmation.
  await page.locator('[data-geste="fiche.creer"]').click(); await page.getByLabel('Nom commercial').fill('Panier'); await page.locator('.tv-sheet-dialog .tv-back').click();
  await expect(page.locator('.tv-started')).toContainText('Panier');
  page.once('dialog', d => d.accept()); await page.getByRole('button', { name: 'Supprimer Panier' }).click();
  await expect(page.locator('.tv-started')).toBeHidden();
});

const aVerifier = { source_title: 'x', sure: true, facts: [], fact_options: [pic], photos: [{ id: 'a', url: 'data:,', text: false }], category: null, subcategory: null, categories: [], supplier: { name: 'Deira', automatic: false }, choices: [], blockers: [], checks: [], proofs: null, shelf_origin: null, technical: [], prices: [] };
const formulaire = { currencies: ['EUR'], shelves: [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }], suppliers: [] };
const vente = (...refs) => ({ ready_to_sell: { pagination: { page: 1, total: refs.length, has_more: false }, items: refs.map((ref, i) => ({ product_id: 'p' + i, product_ref: ref, product_name: 'Produit ' + ref, image_url: null, can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6653.3, currency: 'XAF' } })) } });
const brouillon = { id: 'd1', name: 'Kasaka', updated_at: '2027-01-01T10:00:00Z', mine: true, destination: 'HUB', photos: 2 };

test('Tableau de la Direction : Hub et pays réunis, chaque carte mène à sa fiche puis revient à la même étape', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const sortie = (key, name) => ({ key, label: 'Local · ' + name, can_finish: true, currencies: ['XAF'], base: '/api/market-delegation/markets/' + key + '/local-products', review_base: '/api/market-delegation/markets/' + key + '/local-products/review' });
  await open(page, {
    '/product-sheet/form': formulaire, '/local-products/form': formulaire,
    '/product-sheet-drafts': { drafts: [brouillon] },
    '/product-sheet-drafts/destinations': { destinations: [{ key: 'HUB', label: 'Hub', can_finish: true, currencies: ['EUR'], base: '/h', review_base: '/h' }, sortie('CM', 'Cameroun'), sortie('CG', 'Congo'), sortie('QZ', 'E2E-CASH Market 37fe6d')] },
    'workspaces/catalog/to-validate?view': { counts: { todo: 1 }, items: [{ product_ref: 'KPR-H', name: 'Lampe Hub' }] },
    'to-validate/KPR-H': { ...aVerifier, product_ref: 'KPR-H', name: 'Lampe Hub' },
    'CM/local-products/review?view': { counts: { todo: 0 }, items: [] },
    'CG/local-products/review?view': { counts: { todo: 1 }, items: [{ product_ref: 'KPR-L', name: 'Panier local' }] },
    'CG/local-products/review/KPR-L': { ...aVerifier, product_ref: 'KPR-L', name: 'Panier local' },
    'CM/catalog/exposure': vente('KPR-V'), 'CG/catalog/exposure': vente('KPR-V', 'KPR-W'),
  }, 'mount', 'board');
  const etape = name => page.getByRole('group', { name: 'Étapes' }).getByRole('button', { name }), cartes = page.locator('.tv-tile');
  await expect(page.getByRole('button', { name: 'Fiches', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // On arrive sur la première étape qui attend un geste ; aucun onglet ne la répète.
  await expect(etape('En cours')).toHaveAttribute('aria-pressed', 'true');
  await expect(cartes).toContainText(['Kasaka']);
  await expect(page.getByRole('button', { name: /^À valider/ })).toHaveCount(1);
  await expect(page.locator('.tv-started')).toBeHidden();
  await etape('À valider').click();
  await expect(etape('À valider')).toHaveText('À valider2');
  await expect(cartes).toHaveCount(2);
  // Toute la carte ouvre la fiche ; la fermeture ramène à la même étape. Hub, pays, puis prix.
  await page.getByRole('button', { name: 'Vérifier : Lampe Hub' }).click();
  await expect(page.locator('.tv-sheet-dialog')).toContainText('KPR-H');
  await page.locator('.tv-sheet-header .tv-back').click();
  await expect(etape('À valider')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Vérifier : Panier local' }).click();
  await expect(page.locator('.tv-sheet-dialog')).toContainText('KPR-L');
  await page.locator('.tv-sheet-header .tv-back').click();
  await expect(cartes).toHaveCount(2);
  await etape('Prix à fixer').click();
  await expect(cartes.first().locator('.tv-tile-more button')).toHaveText(['Cameroun', 'Congo']);
  await expect(page.getByText('E2E-CASH')).toHaveCount(0);
  await page.getByRole('button', { name: 'Fixer le prix · Congo : Produit KPR-W' }).click();
  await expect(page.locator('.tv-sheet-dialog')).toContainText('KPR-W');
  await page.locator('.tv-sheet-header .tv-back').click();
  await expect(etape('Prix à fixer')).toHaveAttribute('aria-pressed', 'true');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('button', { name: /^Validés/ }).click();
  await expect(page.locator('.tv-tiles')).toHaveCount(0);
  expect(await page.evaluate(() => window.writes)).toEqual([]);
});

test('Tableau du responsable : ses fiches, ses validations, ses prix ; une étape en panne n’arrête pas les autres', async ({ page }) => {
  await open(page, {
    '/local-products/form': formulaire, '/product-sheet-drafts': { drafts: [] },
    '/product-sheet-drafts/destinations': { destinations: [{ key: 'CM', label: 'Local · Cameroun', can_finish: true, currencies: ['XAF'], base: '/l', review_base: '/l' }] },
    'CM/local-products/review?view': { counts: { todo: 1 } },
    'CM/catalog/exposure': vente('KPR-V'),
  }, 'mountMarket', 'board');
  const etape = name => page.getByRole('group', { name: 'Étapes' }).getByRole('button', { name });
  await expect(etape('Prix à fixer')).toHaveAttribute('aria-pressed', 'true');
  await expect(etape('À valider')).toHaveText('À valider!');
  await page.getByRole('button', { name: 'Fixer le prix : Produit KPR-V' }).click();
  await expect(page.locator('.tv-sheet-dialog')).toContainText('KPR-V');
  await page.locator('.tv-sheet-header .tv-back').click();
  await expect(page.locator('.tv-tile')).toHaveCount(1);
  await etape('En cours').click();
  await expect(page.getByText('Aucune fiche commencée.')).toBeVisible();
});

test('Kits : on part d’un article, on ajoute ce qui va avec, on choisit les pays', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const prix = (CM, CG) => ({ ...(CM ? { CM: { amount: CM, currency: 'XAF' } } : {}), ...(CG ? { CG: { amount: CG, currency: 'XAF' } } : {}) });
  const marches = [{ code: 'CM', name: 'Cameroun', currency: 'XAF' }, { code: 'CG', name: 'Congo', currency: 'XAF' }];
  const robe = { product_id: 'r', product_ref: 'KPR-R', name: 'Robe brodée', image_url: null, prices: prix(31000, 30000) }, voile = { product_id: 'v', product_ref: 'KPR-V', name: 'Voile', image_url: null, prices: prix(0, 10000) };
  await open(page, {
    '/product-sheet/form': formulaire, '/to-validate?view': { counts: { todo: 0 }, items: [] },
    '/api/product-kits': { kits: [{ id: 'k0', kit_ref: 'KIT-A', name: 'Dot', items: 3, markets: ['CG'], mine: true }], markets: marches },
    '/api/product-kits/products': { products: [robe] }, '/api/product-kits/together': { products: [{ ...voile, orders: 4 }] },
    'POST /api/product-kits': { published: ['CG'] },
  }, 'mount');
  await page.addScriptTag({ path: join(base, 'kits.js') });
  await page.evaluate(() => { crypto.randomUUID ||= () => 'nouveau'; });
  await page.getByRole('button', { name: 'Kits', exact: true }).click();
  await expect(page.locator('.tv-tile')).toContainText('En vente : CG');
  await page.locator('[data-geste="kit.creer"]').click();
  await page.getByRole('searchbox', { name: 'Partir d’un article' }).fill('robe');
  await page.getByRole('button', { name: 'Ajouter Robe brodée' }).click();
  // Ce que les clients prennent déjà avec cet article.
  await expect(page.getByText('4 commandes')).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter Voile' }).click();
  await page.getByRole('button', { name: 'Une unité de plus : Voile' }).click();
  await expect(page.getByLabel(/Cameroun/)).toBeDisabled();
  await expect(page.locator('.tv-kit fieldset')).toContainText(/Congo · 50\s000 XAF/);
  await page.getByLabel('Nom du kit').fill('Mariage');
  await page.getByLabel(/Congo/).check();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.png', '-kit.png') });
  await page.getByRole('button', { name: 'Enregistrer et mettre en vente' }).click();
  await expect(page.getByText('Kit en vente : CG.')).toBeVisible();
  const [[, url, body]] = await page.evaluate(() => window.writes);
  expect(url).toMatch(/^product-kits\//);
  expect(body).toEqual({ revision: 0, name: 'Mariage', description: '', published: ['CG'], items: [{ product_id: 'r', quantity: 1, included: true }, { product_id: 'v', quantity: 2, included: true }] });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-geste="kit.creer"]').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Atelier partagé : brouillon repris sur un autre appareil, sortie Hub ou Local choisie à la fin, rien d’écrasé', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const store = { drafts: {}, files: {}, created: [], fail: false };
  const exits = [{ key: 'HUB', label: 'Hub', can_finish: true, currencies: ['AED', 'EUR'], base: '/api/admin/workspaces/catalog/product-sheet', review_base: '/api/admin/workspaces/catalog/to-validate' },
    { key: 'CG', label: 'Local · Congo', can_finish: false, currencies: ['XAF'], base: '/api/market-delegation/markets/CG/local-products', review_base: null }];
  const form = { currencies: ['AED', 'EUR'], shelves: [{ category: 'maison', category_label: 'Maison', subcategory: 'deco', label: 'Déco' }], suppliers: [{ id: 's1', name: 'Deira', used: true, currency: 'AED' }] };
  await page.route('http://fiche.test/**', async r => {
    const q = r.request(), path = new URL(q.url()).pathname, json = (body, status = 200) => r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const m = path.match(/^\/api\/product-sheet-drafts(?:\/([^/]+))?(?:\/(?:files\/)?([^/]+))?$/);
    if (path === '/') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><main><div id="host"></div></main>' });
    if (path.startsWith('/js/')) return r.fulfill({ path: join(base, path.slice(4)) });
    if (path.endsWith('/form')) return json(path.includes('/markets/') ? { ...form, currencies: ['XAF'], suppliers: [] } : form);
    if (path.endsWith('/catalog/exposure')) return json({ ready_to_sell: { items: [], pagination: { total: 0 } } });
    if (path.endsWith('/suggest')) return json({ facts: [] });
    if (path.endsWith('/local-products')) { store.created.push('CG'); return json({ result: { status: 'TO_APPROVE', product_ref: 'KPR-CG' } }, 201); }
    if (path.endsWith('/to-validate') || path.endsWith('/review')) return json({ counts: { todo: 0, done: 0 }, items: [] });
    if (path.endsWith('/product-sheet')) { store.created.push(q.postData().includes('name="price"')); return json({ result: { status: 'TO_APPROVE', product_ref: 'KPR-1' } }, 201); }
    if (!m) return json({});
    const [, id, file] = m;
    if (id === 'destinations') return json({ destinations: exits });
    if (!id) return json({ drafts: Object.values(store.drafts).map(d => ({ id: d.id, name: d.payload.fields.name, updated_at: new Date().toISOString(), mine: true, destination: d.destination, photos: Object.keys(store.files[d.id] || {}).length })) });
    const draft = store.drafts[id], files = store.files[id] ||= {};
    if (file) { if (q.method() === 'POST') { files[file] = q.postDataBuffer(); return json({ ok: true }); } if (q.method() === 'DELETE') { delete files[file]; return json({ ok: true }); } return r.fulfill({ contentType: 'image/png', body: PNG }); }
    if (q.method() === 'DELETE') { delete store.drafts[id]; delete store.files[id]; return json({ ok: true }); }
    if (q.method() === 'GET') return json({ id, revision: draft.revision, destination: draft.destination, payload: draft.payload, files: Object.keys(files).map(key => ({ key, name: key + '.png', type: 'image/png' })) });
    const { revision, destination, ...payload } = q.postDataJSON();
    if (draft && draft.revision !== revision) return json({ error: 'Cette fiche a été modifiée ailleurs.' }, 409);
    store.drafts[id] = { id, destination, payload, revision: (revision || 0) + 1 };
    return json({ id, revision: store.drafts[id].revision });
  });
  const visit = async (how = 'mount', options = {}) => { await page.goto('http://fiche.test/'); await page.addStyleTag({ content: readFileSync(join(base, 'transaction-forms.css'), 'utf8').replace(/@import[^;]+;/g, '') }); await page.addScriptTag({ url: '/js/to-validate.js' }); await page.evaluate(([how, options]) => window.V44ToValidate[how](document.querySelector('#host'), options), [how, options]); };
  const wipe = () => page.evaluate(() => new Promise(ok => { const q = indexedDB.deleteDatabase('komerce-fiches'); q.onsuccess = q.onerror = q.onblocked = () => ok(); }));
  const only = () => Object.values(store.drafts)[0];
  await visit();
  await page.getByRole('button', { name: '+ Nouvelle fiche' }).click();
  await page.getByLabel('Nom commercial').fill('Kasaka');
  await page.locator('[data-files=photos]').setInputFiles([image('kasaka.png')]);
  await rubrique(page, 'Fournisseur');
  await page.getByLabel(/Prix d’achat, une pièce/).fill('45');
  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await expect(page.getByText('Brouillon enregistré. Vous le retrouverez sur tout appareil.')).toBeVisible();
  expect(store.created).toEqual([]);
  // Un autre appareil : navigateur vide.
  await wipe(); await visit();
  await expect(page.locator('.tv-started')).toContainText('Kasaka'); await expect(page.locator('.tv-started')).toContainText('1 photo · Hub');
  await page.getByRole('button', { name: 'Reprendre Kasaka' }).click();
  await rubrique(page, 'Fournisseur'); await expect(page.getByLabel(/Prix d’achat, une pièce/)).toHaveValue('45');
  // Sortie locale : la fiche suit, le vendeur devient un nom, le prix en AED ne devient jamais des XAF.
  await page.getByLabel('Publier par').selectOption('CG');
  await expect(page.getByRole('button', { name: 'Transmettre au responsable' })).toBeVisible();
  await expect(page.getByLabel('Nom commercial')).toHaveValue('Kasaka');
  await rubrique(page, 'Fournisseur'); await expect(page.getByLabel(/Prix d’achat, une pièce/)).toHaveValue('');
  expect(only()).toMatchObject({ destination: 'CG', payload: { fields: { supplier_name: 'Deira', supplier_id: '', price: '' } } });
  await page.getByRole('button', { name: 'Transmettre au responsable' }).click();
  await expect(page.getByText('Fiche transmise · Local · Congo.')).toBeVisible();
  expect(store.created).toEqual([]);
  // Retour au Hub : le même vendeur est reconnu, la création supprime le brouillon.
  await page.getByRole('button', { name: 'Reprendre Kasaka' }).click();
  await page.getByLabel('Publier par').selectOption('HUB');
  await rubrique(page, 'Fournisseur'); await expect(page.getByLabel('Acheté à')).toHaveValue('s1');
  // Un collègue l'a modifiée entre-temps : son travail n'est pas écrasé.
  only().revision += 5;
  await page.getByLabel('Nom commercial').evaluate(n => { n.value = 'Écrasement'; n.dispatchEvent(new Event('input', { bubbles: true })); });
  await expect(page.getByText(/modifiée ailleurs/).last()).toBeVisible();
  expect(only().payload.fields.name).toBe('Kasaka');
  await page.locator('.tv-sheet-dialog .tv-back').click();
  await page.getByRole('button', { name: 'Reprendre Kasaka' }).click();
  await page.locator('select[name=shelf]').selectOption('maison|deco');
  await page.getByRole('button', { name: 'Créer la fiche' }).click();
  await expect(page.getByText(/Brouillon enregistré. Complétez|Fiche créée/).first()).toBeVisible();
  expect([store.created.length, Object.keys(store.drafts).length]).toEqual([1, 0]);
  // Le responsable du pays reprend la fiche en entier.
  const id = '11111111-2222-4333-8444-555555555555';
  store.drafts[id] = { id, destination: 'CG', revision: 1, payload: { fields: { name: 'Tenue', shelf: 'maison|deco', supplier_name: 'Atelier', price: '9000', quantity: '1', proof: 'R-2' }, variants: { axis: null, sized: false, rows: [], sizes: [], data: {} }, photos: [{ id: 'n1', key: 'k', original: 'a.png', hand: null }], proofs: [], clip: false } };
  store.files[id] = { n1: PNG };
  await visit('mountMarket', { market: 'CG' });
  await page.getByRole('button', { name: 'Reprendre Tenue' }).click();
  await expect(page.getByLabel('Nom commercial')).toHaveValue('Tenue');
  await page.locator('.tv-sheet-dialog .tv-back').click();
  // La Direction, qui en a le droit, finit elle-même la fiche locale puis arrive sur l'écran du pays.
  exits[1].can_finish = true; exits[1].review_base = exits[1].base + '/review';
  await visit();
  await page.getByRole('button', { name: 'Reprendre Tenue' }).click();
  await expect(page.getByLabel('Publier par')).toHaveValue('CG');
  await page.getByRole('button', { name: 'Créer le produit local' }).click();
  await expect(page.getByText('Fiche créée. Validez-la ici.').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'À valider localement' })).toBeVisible();
  expect([store.created.at(-1), Object.keys(store.drafts)]).toEqual(['CG', []]);
  await page.getByRole('button', { name: '← Tous les produits' }).click();
  await page.getByRole('button', { name: /Supervision locale/ }).click();
  await page.getByRole('button', { name: 'Gérer · Local · Congo' }).click();
  await expect(page.getByRole('button', { name: '+ Nouvelle fiche' })).toBeVisible();
});

test('Brouillon local : même fiche, sans achat ni facture', async ({page})=>{
  await open(page,{'local-products/form':FORM,'local-products/suggest':{shelf:{category:'maison',subcategory:'deco',origin:'glossaire'},facts:[pic]},'price_state=undecided':{ready_to_sell:{pagination:{total:0},items:[]}},'local-products/review':{counts:{todo:1},items:[{product_ref:'KPR-DRAFT',name:'Panier'}]},'local-products':{ok:true,result:{status:'TO_APPROVE',draft_only:true,product_ref:'KPR-DRAFT'}}},'mountMarket');
  await page.getByRole('button',{name:'+ Nouvelle fiche'}).click();
  await page.locator('[data-files=photos]').setInputFiles([image('draft.png')]);
  await page.getByLabel('Nom commercial').fill('Panier');
  await expect(page.getByLabel('Rayon')).toHaveValue('maison|deco');
  await page.getByRole('button',{name:'Créer le produit local'}).click();
  await expect(page.getByText(/Brouillon enregistré/)).toBeVisible();
  const sent=await page.evaluate(()=>window.sent);expect(sent.draft_only).toEqual(['true']);expect(sent.price).toBeUndefined();expect(sent.quantity).toBeUndefined();expect(sent.proof).toBeUndefined();expect(sent.proofs).toBeUndefined();
});

test('Compléter une offre dans le brouillon local sans valider le produit', async ({page})=>{
  const draft={product_ref:'KPR-DRAFT',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:'Cameroun',checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],purchase_pending:true};
  await open(page,{'local-products/form':FORM,'price_state=undecided':{ready_to_sell:{pagination:{total:0},items:[]}},'local-products/review?view':{counts:{todo:1},items:[{product_ref:'KPR-DRAFT',name:'Panier'}]},'local-products/review/KPR-DRAFT':draft,'local-products/review/KPR-DRAFT/purchase':{currency:'XAF',offers:[{id:'a',label:'Modèle unique'}]}},'mountMarket');
  await page.getByRole('button',{name:'À valider localement'}).click();await page.getByRole('button',{name:/KPR-DRAFT/}).click();
  await rubrique(page, 'Fournisseur');
  await page.getByLabel('Prix d’achat de base').fill('4000');await page.getByLabel('Référence du devis, bon ou reçu').fill('Devis 15');await page.getByLabel('Quantité annoncée').fill('6');
  await page.getByRole('button',{name:'Confirmer et approuver l’offre'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Offre approuvée, fiche non validée');
  const writes=await page.evaluate(()=>window.writes);expect(writes).toHaveLength(1);expect(writes[0][1]).toMatch(/KPR-DRAFT\/purchase$/);expect(writes[0][2]).toEqual({price:4000,proof:'Devis 15',offers:[{id:'a',quantity:'6',price:null}]});
});

test('Compléter une offre dans le brouillon Hub sans valider le produit', async ({page})=>{
  const draft={product_ref:'KPR-HUB',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],purchase_pending:true};
  await open(page,{'/product-sheet/form':FORM,'/to-validate?view':{counts:{todo:1},items:[{product_ref:'KPR-HUB',name:'Panier'}]},'/to-validate/KPR-HUB':draft,'/to-validate/KPR-HUB/purchase':{currency:'AED',currencies:['AED','EUR'],sourcing_decision:'WATCH',offers:[{id:'a',label:'Modèle unique'}]}},'mount');
  await page.getByRole('button',{name:/KPR-HUB/}).click();
  await rubrique(page, 'Fournisseur');
  await page.getByLabel('Prix d’achat de base').fill('55');await page.getByLabel('Référence du devis, bon ou reçu').fill('Devis H');await page.getByLabel('Quantité annoncée').fill('7');await page.getByLabel('Devise d’achat').selectOption('EUR');
  await page.getByRole('button',{name:'Enregistrer l’offre Hub'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('sourcing : WATCH. Fiche non validée');
  const writes=await page.evaluate(()=>window.writes);expect(writes).toHaveLength(1);expect(writes[0][1]).toMatch(/KPR-HUB\/purchase$/);expect(writes[0][2]).toEqual({price:55,proof:'Devis H',currency:'EUR',offers:[{id:'a',quantity:'7',price:null}]});
});

test('Produit local : rien en stock avant le comptage, publication fermée jusque-là', async ({ page }) => {
  await open(page, {
    'local-products/form': FORM,
    'price_state=undecided': { ready_to_sell: { pagination: { total: 1 }, items: [{ product_id: 'p1', product_ref: 'KPR-1', product_name: 'Panier', can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6654, currency: 'XAF' } }] } },
    'local-products/p1': { stock: null, relais: [{ id: 'r1', name: 'Relais Akwa' }], offers: [{ id: 'o1', supplier: 'Atelier Baba', quantity_available: 6, label: null }] },
  }, 'mountMarket');
  await page.getByRole('button', { name: /KPR-1/ }).click();
  await expect(page.getByText('Atelier Baba annonce 6 pièces. Rien n’est encore en stock : comptez-les au relais.')).toBeVisible();
  await expect(page.locator('.tv-verdict')).toContainText('Il vous reste');
  await expect(page.getByRole('button', { name: 'Publier', exact: true })).toBeDisabled();
  await expect(page.getByLabel('Où sont-elles ?')).toHaveValue('r1');
});

for (const width of [1440,390]) test('Liste compacte et retour sans écriture '+width, async ({page})=>{
 await page.setViewportSize({width,height:900});
 const items=Array.from({length:8},(_,i)=>({product_id:'p'+i,product_ref:'KPR-'+i,product_name:'Produit '+i,can_approve:true,decision_state:{key:'REVIEW'},proposed_price:{amount:6654,currency:'XAF'}}));
 await open(page,{'price_state=undecided':{ready_to_sell:{pagination:{total:8},items}}},'mountMarket');
 await expect(page.locator('.tv-compact-row')).toHaveCount(8);
 await page.getByRole('searchbox').fill('KPR-3');
 await expect(page.locator('.tv-compact-row')).toHaveCount(1);
 await page.getByRole('button',{name:/KPR-3/}).click();
 await expect(page.locator('.tv-name')).toHaveText('Produit 3');
 await page.getByRole('button',{name:'Fermer la fiche'}).click();
 await expect(page.getByRole('searchbox')).toHaveValue('KPR-3');
 await expect(page.locator('.tv-compact-row')).toHaveCount(1);
 expect(await page.evaluate(()=>window.writes)).toEqual([]);
});

test('À publier : la première page s’affiche aussitôt, les suivantes complètent, un clic pendant le chargement ne renvoie pas à l’ancien catalogue', async ({page})=>{
 const row=i=>({product_id:'p'+i,product_ref:'KPR-'+i,product_name:'Produit '+i,can_approve:true,decision_state:{key:'REVIEW'},proposed_price:{amount:6654,currency:'XAF'}});
 const pageOf=(from,to,more)=>({ready_to_sell:{pagination:{total:103,has_more:more},items:Array.from({length:to-from},(_,i)=>row(from+i))}});
 await open(page,{'price_page=1':pageOf(0,100,true),'price_page=2':pageOf(100,103,false)},'mountMarket');
 await expect(page.locator('.tv-compact-row')).toHaveCount(103);await expect(page.getByRole('button',{name:'À publier · 103'})).toBeVisible();
 const replaced=await page.evaluate(async()=>{const real=window.fetch,host=document.createElement('div');document.body.append(host);let free;const gate=new Promise(r=>{free=r;});let held=false;
  window.fetch=async(url,o)=>{if(url.includes('price_page=1')&&!held){held=true;await gate;}return real(url,o);};
  const ready=window.V44ToValidate.mountMarket(host,{market:'CM'});while(!held)await new Promise(r=>setTimeout(r,10));[...host.querySelectorAll('button')].find(b=>b.textContent.startsWith('À publier')).click();free();return ready;});
 expect(replaced).toBe(true);
});

test('En vente : même fiche pour changer un prix, second clic si le prix est inhabituel, puis retrait de la vente', async ({page})=>{
 const item={product_id:'p1',product_ref:'KPR-1',product_name:'Gourde',can_approve:true,local_price_active:true,exposure_enabled:true,contribution_at_proposed_local:11200,decision_state:{key:'READY'},proposed_price:{amount:15000,currency:'XAF'}};
 await open(page,{'price_state=undecided':{ready_to_sell:{pagination:{total:0},items:[]}},'price_state=decided':{ready_to_sell:{pagination:{total:1},items:[item]}}},'mountMarket');
 await page.getByRole('button',{name:/^En vente/}).click();await expect(page.getByRole('button',{name:'En vente · 1'})).toHaveAttribute('aria-pressed','true');
 const row=page.locator('.tv-compact-row');await expect(row).toContainText('reste 11');await expect(row).toContainText('En vente');await row.click();
 const save=page.locator('[data-geste="fiche.prix"]');await expect(save).toBeDisabled();await expect(page.locator('[data-geste="fiche.publier"]')).toHaveCount(0);await expect(page.locator('body')).not.toContainText(/rendu relais/i);
 await page.locator('[name="price"]').fill('16000');await expect(save).toBeEnabled();await save.click();
 await expect.poll(()=>page.evaluate(()=>window.writes.length)).toBe(1);
 expect(await page.evaluate(()=>window.writes[0])).toEqual(['POST','admin/workspaces/pricing/market/CM/products/KPR-1/local-price/change-active',{amount:16000,expected_amount:15000,acknowledged_risk:false}]);
 await page.evaluate(()=>{const real=window.fetch;window.fetch=async(u,o)=>{const r=await real(u,o);if(!u.endsWith('price-preview'))return r;const v=await r.json();return {...r,json:async()=>({...v,requires_acknowledgement:true})};};});
 await page.locator('.tv-compact-row').click();await page.locator('[name="price"]').fill('9000');await expect(save).toBeEnabled();await save.click();await expect(save).toHaveText('Confirmer ce prix');
 expect(await page.evaluate(()=>window.writes.length)).toBe(1);await save.click();await expect.poll(()=>page.evaluate(()=>window.writes.length)).toBe(2);
 expect(await page.evaluate(()=>window.writes[1][2])).toEqual({amount:9000,expected_amount:15000,acknowledged_risk:true});
 page.once('dialog',d=>d.accept());await page.locator('.tv-compact-row').click();await page.locator('[data-geste="fiche.retirer"]').click();await expect.poll(()=>page.evaluate(()=>window.writes.length)).toBe(3);
 expect(await page.evaluate(()=>window.writes[2])).toEqual(['PUT','market-delegation/markets/CM/catalog/exposure/p1',{commercial_exposure:'DISABLED'}]);
});

test('Responsable Hub : reprise directe de l’offre, même référence, un seul geste sans visa', async ({page})=>{
 const offers={currency:'AED',currencies:['AED','EUR'],sourcing_decision:'WATCH',offers:[{id:'k',label:'Rouge'}]};
 await open(page,{'/product-sheet/form':{...FORM,currencies:['AED','EUR']},'/product-sheet/purchases':{items:[{product_ref:'KPR-HUB',name:'Panier',supplier:'Atelier Baba'}]},'/product-sheet/KPR-HUB/purchase':offers,after:{items:[],sourcing_decision:'WATCH'}},'mountHub');
 await page.getByRole('button',{name:'Offres à compléter'}).click();await page.getByRole('searchbox').fill('KPR-HUB');
 await page.getByRole('button',{name:/KPR-HUB/}).click();await expect(page.getByRole('button',{name:'Valider la fiche'})).toHaveCount(0);
 await page.getByLabel('Prix d’achat de base').fill('55');await page.getByLabel('Référence du devis, bon ou reçu').fill('Devis H');await page.getByLabel('Quantité annoncée').fill('0');await page.getByLabel('Devise d’achat').selectOption('EUR');
 await page.getByRole('button',{name:'Enregistrer l’offre Hub'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('sourcing : WATCH. Fiche non validée');
 const writes=await page.evaluate(()=>window.writes);expect(writes).toEqual([['POST','hub-station/product-sheet/KPR-HUB/purchase',{price:55,proof:'Devis H',currency:'EUR',offers:[{id:'k',quantity:'0',price:null}]}]]);
 await page.getByRole('button',{name:'Fermer la fiche'}).click();await expect(page.getByText('Aucun produit trouvé.')).toBeVisible();
});
test('Responsable Hub : création brouillon et accès direct à son offre, aucun achat forcé',async({page})=>{
 await open(page,{'/product-sheet/form':{...FORM,currencies:['AED','EUR']},'/product-sheet/suggest':{shelf:{category:'maison',subcategory:'deco',origin:'glossaire'},facts:[pic]},'/product-sheet/KPR-NEW/purchase':{currency:'AED',currencies:['AED','EUR'],offers:[{id:'k',label:'Modèle unique'}]},'/product-sheet':{result:{status:'TO_APPROVE',draft_only:true,product_ref:'KPR-NEW'}}},'mountHub');
 await page.getByRole('button',{name:'+ Nouvelle fiche'}).click();await page.locator('[data-files=photos]').setInputFiles([image('draft.png')]);await page.getByLabel('Nom commercial').fill('Panier');await expect(page.getByLabel('Rayon')).toHaveValue('maison|deco');
 await page.getByRole('button',{name:'Créer la fiche'}).click();await expect(page.getByRole('dialog')).toContainText('KPR-NEW');await expect(page.getByRole('button',{name:'Enregistrer l’offre Hub'})).toBeEnabled();
 expect(await page.evaluate(()=>window.writes)).toEqual([]);const sent=await page.evaluate(()=>window.sent);expect(sent.draft_only).toEqual(['true']);expect(sent.price).toBeUndefined();
});

test('Fiche validée : édition privée puis revalidation dans le même gabarit',async({page})=>{
 const d={product_ref:'KPR-ACTIF',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',already_french:true,sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false,review_state:'NO_RELEVANT_TEXT_REVIEWED'}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],revision:{base_token:'base',version:0}};
 await open(page,{'/to-validate?view=todo':{counts:{todo:0,done:1},items:[]},'/to-validate?view=done':{counts:{todo:0,done:1},items:[{product_ref:'KPR-ACTIF',name:'Panier',markets:['CM']}]},'/to-validate/KPR-ACTIF/revision':d,'POST /to-validate/KPR-ACTIF/revision':{version:1},'/to-validate/KPR-ACTIF/revision/validate':{requalified:true}},'mount');
 await page.getByRole('button',{name:'Validés · 1'}).click();await page.getByRole('button',{name:/KPR-ACTIF/}).click();await expect(page.getByRole('dialog')).toContainText('Fiche produit');
 await expect(page.locator('.tv-sheet-dialog')).toHaveAttribute('data-fiche-mode','voir');await expect(page.getByLabel('Nom commercial')).toBeHidden();await modifier(page);
 await page.getByLabel('Nom commercial').fill('Panier tressé');await page.getByRole('button',{name:'Enregistrer',exact:true}).click();
 await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Fiche qualifiée inchangée');
 await page.getByRole('button',{name:'Revalider la fiche'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Cochez');
 await page.getByLabel(/J’ai vérifié les photos du produit/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();
 const writes=await page.evaluate(()=>window.writes);expect(writes).toHaveLength(2);expect(writes[0][1]).toMatch(/KPR-ACTIF\/revision$/);expect(writes[0][2]).toMatchObject({name:'Panier tressé',version:0,base_token:'base'});expect(writes[1][1]).toMatch(/KPR-ACTIF\/revision\/validate$/);expect(writes[1][2]).toMatchObject({version:1,photos_without_text:true});await expect(page.getByText('Fiche requalifiée. Identité, prix, stock et exposition conservés.')).toBeVisible();
});

test('Post-visa : ajout photo dans le brouillon, aperçu privé et confirmation distincte',async({page})=>{
 const d={product_ref:'KPR-ACTIF',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',already_french:true,sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false,review_state:'NO_RELEVANT_TEXT_REVIEWED'}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],revision:{base_token:'base',version:0,media_options:[{id:'sku',label:'Rouge'}]}};
 const stagedView={...d,photos:[...d.photos,{id:'b',url:'data:,',text:false,staged:true,review_state:'NOT_INSPECTED'}],revision:{...d.revision,version:2}};
 await open(page,{'/to-validate?view=todo':{counts:{todo:0,done:1},items:[]},'/to-validate?view=done':{counts:{todo:0,done:1},items:[{product_ref:'KPR-ACTIF',name:'Panier'}]},'/to-validate/KPR-ACTIF/revision':d,'POST /to-validate/KPR-ACTIF/revision':{version:1},'/to-validate/KPR-ACTIF/revision/photos':{id:'b',version:2},'/to-validate/KPR-ACTIF/revision/validate':{} ,stagedView},'mount');
 await page.getByRole('button',{name:'Validés · 1'}).click();await page.getByRole('button',{name:/KPR-ACTIF/}).click();
 await modifier(page);await rubrique(page,'Photos');
 await page.getByLabel('Photos ajoutées pour').selectOption('sku');await page.locator('input[data-files=media]').setInputFiles([image('new.png')]);
 await expect(page.getByText(/nouvelle · privée/)).toHaveCount(1);const sent=await page.evaluate(()=>window.sent);expect(sent.image).toEqual(['new.webp']);expect(sent.version).toEqual(['1']);expect(sent.sku_id).toEqual(['sku']);
 await page.getByLabel(/J’ai vérifié les photos du produit/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Confirmez les nouvelles photos');
 await page.getByLabel(/Les nouvelles photos conservées/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();const writes=await page.evaluate(()=>window.writes);
 expect(writes).toHaveLength(2);expect(writes[1][2]).toMatchObject({version:2,new_photos_without_text:true,photos_without_text:true});
});

test('Post-visa : la vidéo reste dans le brouillon et le visa demande une confirmation distincte',async({page})=>{
 const d={product_ref:'KPR-ACTIF',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',already_french:true,sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false,review_state:'NO_RELEVANT_TEXT_REVIEWED'}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],revision:{base_token:'base',version:0}};
 await open(page,{'/to-validate?view=todo':{counts:{todo:0,done:1},items:[]},'/to-validate?view=done':{counts:{todo:0,done:1},items:[{product_ref:'KPR-ACTIF',name:'Panier'}]},'/to-validate/KPR-ACTIF/revision':d,'POST /to-validate/KPR-ACTIF/revision':{version:1},'/to-validate/KPR-ACTIF/revision/validate':{}},'mount');
 await page.getByRole('button',{name:'Validés · 1'}).click();await page.getByRole('button',{name:/KPR-ACTIF/}).click();
 await modifier(page);await rubrique(page,'Photos');
 await page.getByLabel('Vidéo',{exact:true}).selectOption('REPLACE');await page.getByLabel('Adresse HTTPS de la vidéo').fill('https://example.test/video.mp4');
 await page.getByRole('button',{name:'Enregistrer',exact:true}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Fiche qualifiée inchangée');
 await page.getByLabel(/J’ai vérifié les photos du produit/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Regardez et confirmez la vidéo');
 await page.getByLabel(/J’ai regardé cette vidéo/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();
 const writes=await page.evaluate(()=>window.writes);expect(writes).toHaveLength(2);expect(writes[0][2]).toMatchObject({video_action:'REPLACE',video_url:'https://example.test/video.mp4',version:0});expect(writes[0][2].video_confirmed).toBeUndefined();expect(writes[1][2]).toMatchObject({video_confirmed:true,version:1});
});

test('Post-visa : variantes dans la même fiche, brouillon puis attestation séparée',async({page})=>{
 const d={product_ref:'KPR-ACTIF',source_title:'Panier',name:'Panier',description:'Panier en fibres naturelles.',already_french:true,sure:true,facts:[],fact_options:[pic],photos:[{id:'a',url:'data:,',text:false,review_state:'NO_RELEVANT_TEXT_REVIEWED'}],category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[{axis:'Couleur',values:['Rouge','Vert']}],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[],revision:{base_token:'base',version:0,variants:{token:'vt',axes:['Couleur'],items:[{id:'red',label:'Rouge',sku:'KPR-01',retirable:true},{id:'green',label:'Vert',sku:'KPR-02',retirable:false}],add_terms:{price:10,currency:'EUR'}}}};
 await open(page,{'/to-validate?view=todo':{counts:{todo:0,done:1},items:[]},'/to-validate?view=done':{counts:{todo:0,done:1},items:[{product_ref:'KPR-ACTIF',name:'Panier'}]},'/to-validate/KPR-ACTIF/revision':d,'POST /to-validate/KPR-ACTIF/revision':{version:1},'/to-validate/KPR-ACTIF/revision/validate':{}},'mount');
 await page.getByRole('button',{name:'Validés · 1'}).click();await page.getByRole('button',{name:/KPR-ACTIF/}).click();
 await modifier(page);await rubrique(page,'Variantes');
 await page.getByRole('button',{name:'Modifier les variantes'}).click();
 await page.getByLabel('Couleur',{exact:true}).fill('Bleu');await page.getByLabel('Référence fournisseur distincte').fill('BLUE');await page.getByLabel('Justificatif fournisseur').fill('Devis B');
 await page.getByRole('button',{name:'+ Ajouter une variante'}).click();
 await page.getByRole('button',{name:'Retirer',exact:true}).first().click();
 await page.getByRole('button',{name:'Enregistrer',exact:true}).click();
 await page.getByLabel(/J’ai vérifié les photos du produit/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();await expect(page.locator('.tv-sheet-dialog .tv-status')).toContainText('Confirmez les changements de variantes');
 await page.getByLabel(/Je confirme les références/).check();await page.getByRole('button',{name:'Revalider la fiche'}).click();
 const writes=await page.evaluate(()=>window.writes);expect(writes).toHaveLength(2);expect(writes[0][2]).toMatchObject({variant_token:'vt',variant_changes:[{action:'ADD',combo:{Couleur:'Bleu'},reference:'BLUE',proof:'Devis B'},{action:'RETIRE',sku_id:'red'}]});expect(writes[1][2]).toMatchObject({version:1,variants_confirmed:true});
});

const row = { product_id: 'p1', product_ref: 'KPR-1', product_name: 'Lampe solaire', image_url: '/miniature.png', can_approve: true, decision_state: { key: 'REVIEW' }, proposed_price: { amount: 6653.3, currency: 'XAF' } };

test('Responsable au téléphone : miniature réelle, brouillon local enregistré sans ordinateur', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/miniature.png', r => r.fulfill({ contentType: 'image/png', body: PNG }));
  await page.route('http://fiche.test/', r => r.fulfill({ contentType: 'text/html', body: '<main></main>' }));
  await page.goto('http://fiche.test/');
  await open(page, { 'local-products/form': FORM, 'local-products/suggest': { shelf: null, facts: [] }, 'local-products/review': { counts: { todo: 0 }, items: [] },
    'price_state=undecided': { ready_to_sell: { pagination: { total: 2 }, items: [row, { ...row, product_id: 'p2', product_ref: 'KPR-2', image_url: null }] } },
    'local-products': { result: { status: 'TO_APPROVE', draft_only: true, product_ref: 'KPR-N' } } }, 'mountMarket');
  await expect(page.locator('.tv-compact-row')).toHaveCount(2);
  await expect.poll(() => page.locator('[data-product-ref="KPR-1"] .tv-thumb img').evaluate(n => n.naturalWidth)).toBe(1);
  await expect(page.locator('[data-product-ref="KPR-2"] .tv-thumb')).toHaveAttribute('data-missing', '');
  await page.getByRole('button', { name:'+ Nouvelle fiche' }).click();
  await page.getByLabel('Nom commercial').fill('Panier');
  await page.getByLabel('Rayon').selectOption('maison|deco');
  await page.locator('[data-files=photos]').setInputFiles([image('a.png')]);
  await page.getByRole('button', { name: 'Créer le produit local' }).click();
  await expect(page.getByText(/Brouillon enregistré/)).toBeVisible();
  expect((await page.evaluate(() => window.sent)).photos).toEqual(['photo-1.webp']);
});

for (const [name, css, ok] of [['source', '/boutique/css/dist/components.css', true], ['construite (staging)', '/boutique/build/dist/components-982c6b54f3dd.css', true], ['étrangère', 'https://ailleurs.test/components.css', false]])
  test('Aperçu boutique : feuille ' + name, async ({ page }) => {
    await page.route('http://fiche.test/', r => r.fulfill({ contentType: 'text/html', body: '<main></main>' }));
    await page.goto('http://fiche.test/');
    await open(page, { 'price_state=undecided': { ready_to_sell: { pagination: { total: 1 }, items: [row] } } }, 'mountMarket');
    await page.evaluate(css => {
      const api = window.fetch;
      window.fetch = async (url, o) => url === '/boutique/' ? new Response('<link rel="stylesheet" href="' + css + '"><div id="k-modal"><div class="k-modal-topbar"></div><div id="k-modal-carousel-track"></div><div id="k-modal-variants"></div><div class="k-modal-actions"></div><div id="k-modal-cart-slot"></div></div><aside id="k-side-cart"></aside>', { headers: { 'content-type': 'text/html' } }) : api(url, o);
    }, css);
    await page.getByRole('button', { name: /KPR-1/ }).click();
    if (ok) {
      const srcdoc = await page.locator('.tv-preview-frame').getAttribute('srcdoc');
      expect(srcdoc).toContain('href="' + css + '"');
      expect(srcdoc).toContain("connect-src 'none'");
    } else await expect(page.getByText('Moteur PDP indisponible : aperçu non certifiable.')).toBeVisible();
  });

test('Les deux volets marchent ensemble : saisie visible à droite, élément touché ouvert à gauche', async ({ page }) => {
  const fs = require('node:fs'), root = require('node:path').join(__dirname, '../../public');
  await page.route('http://fiche.test/**', r => {
    const name = new URL(r.request().url()).pathname;
    if (name === '/') return r.fulfill({ contentType: 'text/html', body: '<main></main>' });
    const file = root + (name === '/boutique/' ? '/boutique/index.html' : name);
    return fs.existsSync(file) ? r.fulfill({ path: file }) : r.fulfill({ status: 404 });
  });
  await page.goto('http://fiche.test/');
  const draft = { product_ref: 'KPR-9', source_title: 'Bag', name: 'Panier', description: 'Panier tressé.', already_french: true, sure: true, facts: [], fact_options: [pic], photos: [{ id: 'a', url: 'data:,', text: false }], category: 'maison', subcategory: 'deco', categories: [{ key: 'maison', label: 'Maison', subcategories: [{ key: 'deco', label: 'Déco' }] }], supplier: { name: 'Atelier', linked: true }, choices: [], blockers: [], only_market: null, checks: [], proofs: null, shelf_origin: null, technical: [], prices: [{ market: 'CM', name: 'Cameroun', currency: 'XAF', amount: 6654 }] };
  await open(page, { '/to-validate?view': { counts: { todo: 1 }, items: [{ product_ref: 'KPR-9', name: 'Panier' }] }, '/to-validate/KPR-9': draft }, 'mount');
  await page.evaluate(() => { const api = window.fetch; window.fetch = async (url, o) => url === '/boutique/' ? new Response(await (await fetchPage('/boutique/')).text(), { headers: { 'Content-Type': 'text/html' } }) : api(url, o);
    function fetchPage(url) { return new Promise((resolve, reject) => { const x = new XMLHttpRequest(); x.open('GET', url); x.onload = () => resolve({ text: async () => x.responseText }); x.onerror = reject; x.send(); }); } });
  await page.getByRole('button', { name: /KPR-9/ }).click();
  const client = page.frameLocator('.tv-preview-frame');
  await expect(client.locator('#k-modal-name')).toHaveText('Panier');
  await page.getByLabel('Nom commercial').fill('Panier du marché');
  await expect(client.locator('#k-modal-name')).toHaveText('Panier du marché');
  await rubrique(page, 'Prix');
  await page.locator('.tv-prices button', { hasText: 'Cameroun' }).click();
  await expect(client.locator('.k-modal-price-row')).toContainText(/6\s654 XAF/);
  await client.locator('#k-modal-name').click();
  await expect(page.locator('.tv-rubriques [aria-pressed=true]')).toHaveText('Produit');
  expect(await page.evaluate(() => window.writes || [])).toHaveLength(0);
});

test('À valider : photo déposée dans la fiche, un seul bouton d’édition, chaque volet tient sans défilement',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 const photos=Array.from({length:14},(_,i)=>({id:'p'+i,url:'data:,',text:false,review_state:'NOT_INSPECTED'}));
 const d={product_ref:'KPR-NEUF',source_title:'Panier',name:'Panier',description:'',already_french:true,sure:true,facts:[],fact_options:[pic],photos,category:'maison',subcategory:'deco',categories:[{key:'maison',label:'Maison',subcategories:[{key:'deco',label:'Déco'}]}],supplier:{name:'Atelier Baba',linked:true},choices:[],blockers:[],only_market:null,checks:[],proofs:null,shelf_origin:null,technical:[],prices:[]};
 await open(page,{'/to-validate?view=todo':{counts:{todo:1,done:0},items:[{product_ref:'KPR-NEUF',name:'Panier'}]},'/to-validate/KPR-NEUF':d,'/to-validate/KPR-NEUF/photos':{photo:{id:'neuve',url:'data:,',text:false,review_state:'NOT_INSPECTED'}}},'mount');
 await page.getByRole('button',{name:/KPR-NEUF/}).click();await rubrique(page,'Photos');
 await page.getByLabel('Nom commercial').evaluate(n=>{n.value='Panier tressé';});
 await page.locator('input[data-files=media]').setInputFiles([image('neuve.png'),{name:'facture.pdf',mimeType:'application/pdf',buffer:Buffer.from('x')}]);
 await expect(page.locator('.tv-sheet-dialog .tv-status')).toHaveText('1 photo(s) ajoutée(s) · facture.pdf : format non accepté');
 await expect(page.locator('.tv-media-tile[data-media-id]')).toHaveCount(15);await expect(page.locator('.tv-media-tile.is-focused')).toHaveAttribute('data-media-id','neuve');
 // La saisie en cours survit à l'ajout, et la photo ajoutée attend toujours le contrôle humain.
 await rubrique(page,'Produit');await expect(page.getByLabel('Nom commercial')).toHaveValue('Panier tressé');await rubrique(page,'Photos');
 await page.getByRole('button',{name:'Retirer photo 15'}).click();await expect(page.locator('.tv-media-tile.is-out')).toHaveCount(1);
 for(const pane of ['.tv-sheet-content','.tv-v3a-editor','.tv-v3a-preview'])expect(await page.locator(pane).evaluate(n=>n.scrollHeight-n.clientHeight)).toBeLessThanOrEqual(1);
 const toggle=page.locator('[data-geste="fiche.modifier"]');await expect(toggle).toHaveCount(1);await expect(toggle).toHaveText('Revenir à la fiche');await toggle.click();await expect(toggle).toHaveText('Modifier');await expect(page.locator('.tv-v3a-editor')).toBeHidden();
});

test('Fournisseur : mêmes blocs à la création Hub et locale, préremplis avec ce que Komerce sait déjà',async({page})=>{
 await page.setViewportSize({width:1440,height:900});
 const shelves=[{category:'maison',category_label:'Maison',subcategory:'deco',label:'Déco',customs_label:'Décoration',estimated_weight_kg:0.4}];
 await open(page,{'/product-sheet/form':{currencies:['AED','EUR'],shelves,suppliers:[{id:'s1',name:'Deira',phone:'+971 1',used:true,currency:'EUR'},{id:'s2',name:'Nouveau',phone:null,used:false,currency:null}]},'/to-validate?view=todo':{counts:{todo:0,done:0},items:[]}},'mount');
 await page.locator('[data-geste="fiche.creer"]').first().click();await rubrique(page,'Fournisseur');
 const money=page.getByLabel('Monnaie');await expect(money).toHaveValue('EUR');await expect(page.getByText('+971 1 · dernier achat en EUR')).toBeVisible();
 // Une monnaie choisie à la main n'est plus remplacée.
 await money.selectOption('AED');await page.getByLabel('Acheté à').selectOption('s2');await page.getByLabel('Acheté à').selectOption('s1');await expect(money).toHaveValue('AED');
 await expect(page.locator('.tv-bloc:visible h2')).toHaveText(['Fournisseur','Achat','Références']);
 await rubrique(page,'Produit');await page.locator('select[name=shelf]').selectOption('maison|deco');await rubrique(page,'Logistique');
 // Le poids moyen est une indication : le champ reste vide.
 await expect(page.getByText('Laissé vide, le poids sera estimé à 400 g · Douane proposée : Décoration')).toBeVisible();await expect(page.locator('[name=weight_g]')).toHaveValue('');
});

test('Mettre en vente : valeurs obligatoires signalées, puis fiche, validation et prix en un seul geste', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const country = (key, label) => ({ key, label: 'Local · ' + label, can_finish: true, currencies: ['XAF'], base: '/api/l/' + key, review_base: '/api/l/' + key + '/review' });
  await open(page, {
    '/product-sheet/form': { currencies: ['EUR'], shelves: [{ category: 'mode', category_label: 'Mode', subcategory: 'robe', label: 'Robes', customs_label: null, estimated_weight_kg: null }], customs: [{ key: 'textile', label: 'Textile' }], suppliers: [{ id: 's1', name: 'Atelier', used: true, currency: 'EUR' }] },
    '/product-sheet-drafts': { drafts: [] },
    '/product-sheet-drafts/destinations': { destinations: [{ key: 'HUB', label: 'Hub', can_finish: true, currencies: ['EUR'], base: '/h', review_base: '/h' }, country('CM', 'Cameroun'), country('CG', 'Congo'), country('ZZ', 'E2E Zone')] },
    '/to-validate?view': { counts: { todo: 0 }, items: [] }, '/to-validate/KPR-9': { product_ref: 'KPR-9', facts: [pic], customs: { options: [], value: '' }, description: 'Kazaka.' },
    'POST /product-sheet': { ok: true },
  }, 'mount');
  await page.evaluate(() => { const next = window.fetch; window.fetch = async (url, o = {}) => (o.body instanceof FormData && url.endsWith('/product-sheet') ? (await next(url, o), { ok: true, status: 201, json: async () => ({ result: { status: 'TO_APPROVE', product_ref: 'KPR-9', product_id: 'p9' } }) }) : next(url, o)); });
  await page.addScriptTag({ path: join(base, 'sell-now.js') });
  await page.locator('[data-geste="fiche.creer"]').first().click();
  const needs = page.locator('.tv-needs button'), sell = page.getByRole('button', { name: 'Mettre en vente', exact: true });
  await expect(needs).toHaveText(['Nom commercial', 'Rayon', 'Photo', 'Prix d’achat', 'Nombre de pièces', 'Facture ou reçu', 'Prix de vente', 'Vérification des photos']);
  await page.getByLabel('Nom commercial').fill('Kazaka');
  await page.locator('select[name=shelf]').selectOption('mode|robe');
  await expect(needs.filter({ hasText: 'Poids' })).toHaveCount(1);
  await page.locator('[data-files=photos]').setInputFiles([image('kazaka.png')]);
  // Cliquer sur ce qui manque mène au champ.
  await needs.filter({ hasText: 'Prix d’achat' }).click();
  await expect(page.getByLabel(/Prix d’achat, une pièce/)).toBeFocused();
  await page.getByLabel(/Prix d’achat, une pièce/).fill('20'); await page.getByLabel('Nombre de pièces achetées').fill('3'); await page.getByLabel('N° de facture ou de reçu').fill('F-1');
  await sell.click();
  expect(await page.evaluate(() => window.sent?.name)).toBeUndefined();
  await rubrique(page, 'Prix');
  await expect(page.getByLabel(/E2E/)).toHaveCount(0);
  await page.getByLabel('Cameroun (XAF)').fill('25 000'); await page.getByLabel('Congo (XAF)').fill('3000');
  await rubrique(page, 'Logistique');
  await page.getByLabel(/Poids d’une pièce/).fill('400'); await page.locator('select[name=customs_category]').selectOption('textile');
  await page.getByLabel(/J’ai vérifié les photos/).check();
  await expect(page.getByText('Tout est rempli : la fiche peut être mise en vente.')).toBeVisible();
  await sell.click();
  await expect(page.getByText(/Kazaka est en vente : Cameroun \(25.000 XAF\)\. Reste à fixer le prix\. Congo : À perte/).first()).toBeVisible();
  const writes = (await page.evaluate(() => window.writes)).filter(([, url]) => !url.startsWith('product-sheet-drafts'));
  expect(writes.map(([, url]) => url.replace(/^.*workspaces\//, ''))).toEqual(['catalog/to-validate/KPR-9/validate', 'pricing/market/CM/products/KPR-9/local-price', 'pricing/market/CM/products/KPR-9/local-price/activate']);
  expect(writes[0][2]).toMatchObject({ name: 'Kazaka', customs_category: 'textile', photos_without_text: true, facts: ['sun'] });
  expect(writes[1][2].amount).toBe(25000);
});

test('Page restée ouverte pendant une mise en ligne : l’ancienne feuille est remplacée, les tuiles gardent leur taille', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const sheet = readFileSync(join(base, 'transaction-forms.css'), 'utf8').replace(/@import[^;]+;/g, ''), old = sheet.split('\n').filter(line => !line.includes('.tv-tile')).join('\n'), asked = [];
  await page.route('http://fiche.test/**', r => {
    const url = new URL(r.request().url());
    if (url.pathname === '/') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="stylesheet" href="/dashboards/v44/bridge/transaction-forms.css"><div id="host"></div>' });
    if (url.pathname.endsWith('.css')) { asked.push(url.search); return r.fulfill({ contentType: 'text/css', body: url.search ? sheet : old }); }
    if (url.pathname.endsWith('.svg')) return r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"/>' });
    const json = url.pathname.endsWith('/to-validate') ? { counts: { todo: 1 }, items: [{ product_ref: 'KPR-1', name: 'Brosse', image_url: 'http://fiche.test/a.svg' }] } : url.pathname.endsWith('/form') ? { shelves: [], suppliers: [], currencies: ['EUR'] } : { drafts: [], destinations: [] };
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(json) });
  });
  await page.goto('http://fiche.test/');
  await page.addScriptTag({ path: join(base, 'to-validate.js') });
  await page.evaluate(() => window.V44ToValidate.mount(document.querySelector('#host'), { start: 'board' }));
  await expect.poll(() => page.locator('.tv-tile img').evaluate(n => n.complete && n.getBoundingClientRect().width).catch(() => 0)).toBeLessThan(400);
  await expect(page.locator('link[rel=stylesheet]')).toHaveCount(1);
  expect([asked[0], asked.length]).toEqual(['', 2]);
  expect(await page.locator('.tv-tiles').evaluate(n => getComputedStyle(n).display)).toBe('grid');
});

test('Validé sans prix : la liste dit « Prix à fixer », la fiche mène au prix du pays choisi', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const country = (key, label) => ({ key, label: 'Local · ' + label, can_finish: true, currencies: ['XAF'], base: '/l', review_base: '/l' });
  const fiche = { product_ref: 'KPR-5', source_title: 'Kazaka', name: 'Kazaka', description: 'Tenue.', sure: true, facts: [], fact_options: [], photos: [], categories: [], supplier: { name: 'Atelier' }, choices: [], blockers: [], checks: [], technical: [], prices: [], only_market: null, revision: { base_token: 't', version: 0 } };
  await open(page, {
    '/product-sheet/form': { shelves: [], suppliers: [], currencies: ['EUR'] }, '/product-sheet-drafts': { drafts: [] },
    '/product-sheet-drafts/destinations': { destinations: [{ key: 'HUB', label: 'Hub', can_finish: true, currencies: ['EUR'] }, country('CM', 'Cameroun'), country('ZZ', 'E2E Zone')] },
    '/to-validate?view': { counts: { todo: 0, done: 1 }, items: [{ product_ref: 'KPR-5', name: 'Kazaka', markets: [] }] }, '/to-validate/KPR-5/revision': fiche,
    '/catalog/exposure': { ready_to_sell: { pagination: { total: 1 }, items: [{ product_id: 'p5', product_ref: 'KPR-5', product_name: 'Kazaka', can_approve: true, stock: 2, decision_state: { key: 'READY' }, proposed_price: { amount: 9000, currency: 'XAF' } }] } },
  }, 'mount');
  await page.getByRole('button', { name: /^Validés/ }).click();
  await expect(page.locator('.tv-row-status')).toHaveText('Prix à fixer');
  await page.getByRole('button', { name: /KPR-5/ }).click();
  const places = page.locator('[data-geste="fiche.fixer-prix"]');
  await expect(places).toHaveText(['Cameroun']);
  await places.click();
  await expect(page.getByLabel('Votre prix en XAF')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publier', exact: true })).toBeVisible();
});
