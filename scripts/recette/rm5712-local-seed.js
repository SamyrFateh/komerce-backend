/**
 * @komerce-arch-lite
 * @role rm5712-local-seed
 * @domain recette
 * @layer tooling
 * @owner backend-core
 * @purpose Seed LOCAL (base jetable uniquement) de la recette partenaire Responsable de marché RM5712 : produits P01-P04, comptes, délégations.
 * @db-read markets, capability_registry, users, products, market_operating_assignments
 * @db-write users
 * @db-write-via:market-delegation-service market_operating_assignments, assignment_capability_ceiling, assignment_memberships, membership_capabilities
 * @db-write-via:user-mutation-service users
 * @db-write-via:product-admin-service products
 * @db-write-via:relais-mutation-service relais
 * @db-write-via:cost-component-admin-service cost_components
 * @db-write-via:local-stock-service local_stock
 * @impact-areas recette, market-delegation
 *
 * Refus si la base n'est pas locale ET d'empreinte distincte du staging. Aucune variable d'environnement ne lève la garde.
 * Les mots de passe sont générés aléatoirement et écrits UNIQUEMENT dans lab-artifacts/rm5712-accounts.json (0600), jamais affichés.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const KNOWN_STAGING_FINGERPRINTS = ['8acbf99fef010c23eac7d252'];
const VAULT = path.join(__dirname, '..', '..', 'lab-artifacts', 'rm5712-accounts.json');
const NS = 'RM5712';
const CLIENT_PHONE = '+2693250001'; // numéro fictif de recette ; à autoriser côté faux service : AUTHKEY_ALLOWED_PHONES=+2693250001
const MARKETS = ['KM', 'CM', 'CG'];

function assertLocalTarget() {
  const url = String(process.env.DATABASE_URL || '');
  let host = '';
  try { host = new URL(url).hostname; } catch { host = ''; }
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('RM5712_SEED_REFUSED: hôte de base non local');
  // KOMERCE_ENV=staging est toléré en local : il ne sert qu'à servir le front V44 (bootstrap/v44-front.js). La garde repose sur l'hôte local ET l'empreinte de base.
  if (process.env.NODE_ENV === 'production' || process.env.KOMERCE_ENV === 'production' || process.env.RAILWAY_ENVIRONMENT_NAME) {
    throw new Error('RM5712_SEED_REFUSED: environnement non local');
  }
}

async function assertFingerprintNotStaging(db) {
  const { computeDbFingerprint } = require('../../services/target-identity');
  const fp = await computeDbFingerprint(db);
  if (KNOWN_STAGING_FINGERPRINTS.includes(fp.fingerprint)) throw new Error('RM5712_SEED_REFUSED: empreinte de base = staging');
  return fp;
}

function readVault() { try { return JSON.parse(fs.readFileSync(VAULT, 'utf8')); } catch { return {}; } }
function writeVault(v) {
  fs.mkdirSync(path.dirname(VAULT), { recursive: true });
  fs.writeFileSync(VAULT, JSON.stringify(v, null, 2), { mode: 0o600 });
  fs.chmodSync(VAULT, 0o600);
}

async function ensureUser(db, vault, key, { fullName, email, role, phone, currency }) {
  const { createAdminUser } = require('../../services/user-mutation-service');
  const { rows: [u] } = await db.query('SELECT id FROM users WHERE lower(email)=lower($1)', [email]);
  if (u && vault[key] && vault[key].email === email) return u.id;
  const password = crypto.randomBytes(18).toString('base64url') + 'aA1!';
  const hash = await bcrypt.hash(password, 10);
  let id;
  if (u) {
    // Compte déjà seedé mais mot de passe absent du coffre : rotation (compte de test RM5712 uniquement).
    if (!/@rm5712\.local$/i.test(email)) throw new Error('RM5712_SEED_REFUSED: compte hors namespace');
    await db.query('UPDATE users SET password_hash=$2 WHERE id=$1', [u.id, hash]);
    id = u.id;
  } else {
    const r = await createAdminUser(db, { fullName, email, phone, role, currencyPref: currency, passwordHash: hash });
    id = r.rows[0].id;
  }
  vault[key] = { email, password, role, id };
  return id;
}

async function main() {
  assertLocalTarget();
  const db = require('../../db');
  const report = { fingerprint: null, accounts: [], grants: {}, refused: {}, products: [], gaps: [] };
  report.fingerprint = (await assertFingerprintNotStaging(db)).fingerprint;
  const vault = readVault();
  const delegation = require('../../services/market-delegation-service');
  const workshops = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'recette', 'RM5712_PARTNER_SEED_CONTRACT.json'), 'utf8'));
  const contractCaps = [...new Set(workshops.workshops.flatMap(w => w.capabilities))];
  const currencyOf = Object.fromEntries(workshops.markets.map(m => [m.code, m.currency]));

  const adminId = await ensureUser(db, vault, 'centre', { fullName: 'RM5712 Centre', email: 'rm5712.centre@rm5712.local', role: 'admin', phone: null, currency: 'EUR' });
  const hubId = await ensureUser(db, vault, 'hub', { fullName: 'RM5712 Agent Hub', email: 'rm5712.hub@rm5712.local', role: 'agent_hub', phone: null, currency: 'KMF' });
  // Direction Hub distincte : ne jamais transformer l'agent ordinaire en autorité financière.
  const directorId = await ensureUser(db, vault, 'hub_director', { fullName: 'RM5712 Direction Hub', email: 'rm5712.hub.director@rm5712.local', role: 'agent_hub', phone: null, currency: 'KMF' });
  const carrierId = await ensureUser(db, vault, 'transitaire_KM', { fullName: 'RM5712 Transitaire fictif', email: 'rm5712.transitaire@rm5712.local', role: 'agent_transitaire', phone: null, currency: 'KMF' });
  for (const authorizationType of ['purchase_commitment', 'supplier_payment']) {
    await require('../../services/hub-authorization-service').grant({userId: directorId, authorizationType, actor: {id: adminId, role:'admin'}}, db);
  }
  const clientId = await ensureUser(db, vault, 'client', { fullName: 'RM5712 Client Test', email: 'rm5712.client@rm5712.local', role: 'client', phone: CLIENT_PHONE, currency: 'KMF' });
  // J01 : le client se connecte par OTP (code reçu par le faux service de messages, jamais affiché) ; son numéro doit donc être porté par le compte.
  await db.query(`UPDATE users SET phone=$2, whatsapp_phone=$2 WHERE id=$1 AND email LIKE '%@rm5712.local' AND phone IS DISTINCT FROM $2`, [clientId, CLIENT_PHONE]);

  const { rows: reg } = await db.query('SELECT capability, amount_bearing FROM capability_registry');
  const amountBearing = new Set(reg.filter(r => r.amount_bearing).map(r => r.capability));
  const assignments = {};

  for (const code of MARKETS) {
    const { rows: [m] } = await db.query('SELECT id FROM markets WHERE code=$1', [code]);
    if (!m) { report.gaps.push(`marché ${code} absent de la base`); continue; }
    let { rows: [a] } = await db.query(`SELECT id FROM market_operating_assignments WHERE market_id=$1 AND status='ACTIVE' LIMIT 1`, [m.id]);
    if (!a) {
      a = await delegation.createAssignment(db, { marketId: m.id, actorUserId: adminId, status: 'ACTIVE' });
      const limits = Object.fromEntries([...amountBearing].sort().map(c => [c, 1000000]));
      await delegation.setCeilingAmountLimits(db, { assignmentId: a.id, limits, actorUserId: adminId, marketId: m.id });
    }
    assignments[code] = { assignmentId: a.id, marketId: m.id };

    const mgrId = await ensureUser(db, vault, `manager_${code}`, {
      fullName: `RM5712 Responsable ${code}`, email: `rm5712.manager.${code.toLowerCase()}@rm5712.local`, role: 'market_operator', phone: null, currency: currencyOf[code] });
    const { rows: ceil } = await db.query(
      'SELECT capability FROM assignment_capability_ceiling WHERE assignment_id=$1 AND revoked_at IS NULL', [a.id]);
    const inCeiling = new Set(ceil.map(r => r.capability));
    const grantable = contractCaps.filter(c => inCeiling.has(c));
    report.refused[code] = contractCaps.filter(c => !inCeiling.has(c));
    const limits = Object.fromEntries(grantable.filter(c => amountBearing.has(c)).map(c => [c, 1000000]));
    await delegation.addMembership(db, { assignmentId: a.id, userId: mgrId, actorUserId: adminId, capabilities: grantable, capabilityLimits: limits, actorIsCentral: true });
    report.grants[code] = grantable.length;
  }
  for (const code of MARKETS) {
    if (assignments[code]) await require('../../services/market-scope-projector').projectAssignment(db, assignments[code].assignmentId);
  }

  // Comptes de contrôle KM : lecteur (lecture seule) et adjoint (équipe seulement), pour les refus G2 et le plafond d'attribution.
  if (assignments.KM) {
    const km0 = assignments.KM;
    const roles = { lecteur_KM: ['dashboard.market.read', 'catalog.read', 'pricing.read', 'team.read', 'network.read', 'finance.read', 'client.read', 'operations.read'],
      adjoint_KM: ['team.read', 'team.invite', 'team.grant', 'team.revoke'] };
    for (const [key, caps] of Object.entries(roles)) {
      const uid = await ensureUser(db, vault, key, { fullName: `RM5712 ${key}`, email: `rm5712.${key.toLowerCase().replace('_', '.')}@rm5712.local`, role: 'market_operator', phone: null, currency: 'KMF' });
      await delegation.addMembership(db, { assignmentId: km0.assignmentId, userId: uid, actorUserId: adminId, capabilities: caps, actorIsCentral: true });
    }
    await require('../../services/market-scope-projector').projectAssignment(db, km0.assignmentId);
  }

  // Relais + agent relais (KM) ; agent Hub rattaché à KM avec les gestes d'exécution du contrat.
  const km = assignments.KM;
  if (km) {
    const relaisMutation = require('../../services/relais-mutation-service');
    let { rows: [r] } = await db.query(`SELECT id FROM relais WHERE market_id=$1 AND name=$2`, [km.marketId, `${NS} Relais KM`]);
    if (!r) {
      try {
        r = await relaisMutation.createRelais(db, { marketId: km.marketId, marketCode: 'KM', name: `${NS} Relais KM`, agentName: 'Agent relais RM5712', phone: '+2693000000', address: 'Adresse fictive RM5712', zone: 'Moroni', hours: '08:00-18:00', island: 'Grande Comore', islandCode: 'MORONI' });
      } catch (e) { report.gaps.push('création relais KM : ' + e.message); }
    }
    // Le relais fictif doit être routable dans les ateliers Hub, même si la génération
    // de référence commerciale V2 n'est pas activée. Réutiliser l'autorité canonique
    // avec son verrou transactionnel, jamais un code arbitraire ou une écriture SQL de contournement.
    if (!r) throw Error('RM5712_RELAY_SEED_MISSING');
    const shortCode = await db.withTransaction(tx => relaisMutation.ensureRelaisShortCode(tx, {marketId: km.marketId, relaisId: r.id}));
    if (!/^[A-Z]{2}[0-9]{2}$/.test(shortCode)) throw Error('RM5712_RELAY_SHORT_CODE_MISSING');
    console.log('RM5712_RELAY_ROUTABLE '+shortCode);
    const agentId = await ensureUser(db, vault, 'relais_KM', { fullName: 'RM5712 Agent Relais', email: 'rm5712.relais@rm5712.local', role: 'agent_relais', phone: null, currency: 'KMF' });
    const readCaps = ['network.read', 'finance.read', 'client.read', 'pricing.read']; // lecture seule, comptes RM5712 uniquement
    const execCaps = ['execution.parcel.receive', 'execution.parcel.collect', 'execution.cash.confirm', ...readCaps];
    try { await delegation.addMembership(db, { assignmentId: km.assignmentId, userId: agentId, actorUserId: adminId, capabilities: execCaps, capabilityLimits: { 'execution.cash.confirm': 1000000 }, actorIsCentral: true }); }
    catch (e) { report.gaps.push('membership agent relais : ' + e.message); }
    if (r) {
      try {
        await require('../../services/market-delegation-network-service').assignAgentToRelais(db, { marketCode: 'KM', relaisId: r.id, userId: agentId, actorUserId: adminId, actorRole: 'admin' });
      } catch (e) { report.gaps.push('rattachement agent relais : ' + e.message); }
    }
    const hubCaps = ['execution.distribution.run', 'execution.parcel.ship', 'execution.inventory.assign', 'execution.transit.confirm', ...readCaps];
    try { await delegation.addMembership(db, { assignmentId: km.assignmentId, userId: hubId, actorUserId: adminId, capabilities: hubCaps, actorIsCentral: true }); }
    catch (e) { report.gaps.push('membership agent Hub : ' + e.message); }
    await delegation.addMembership(db, { assignmentId: km.assignmentId, userId: directorId, actorUserId: adminId, capabilities: hubCaps, actorIsCentral: true });
    await delegation.addMembership(db, { assignmentId: km.assignmentId, userId: carrierId, actorUserId: adminId, capabilities: ['logistics.read','execution.transit.confirm'], actorIsCentral: true });
    // La création/écriture douane exige le rôle admin ET une autorité de marché.
    // Accorder au seul compte fictif centre la capacité minimale logistics.read sur KM,
    // sans grant dashboard global ni modification du contrôle d'accès produit.
    await delegation.addMembership(db, { assignmentId: km.assignmentId, userId: adminId, actorUserId: adminId, capabilities: ['logistics.read'], actorIsCentral: true });
    await require('../../services/market-scope-projector').projectAssignment(db, km.assignmentId);
  }

  // Taxonomie minimale (service canonique) puis produits P01-P04.
  const taxonomy = require('../../services/boutique-taxonomy-admin');
  const { rows: [cat] } = await db.query(`SELECT key FROM boutique_categories WHERE key='rm5712-demo'`);
  if (!cat) {
    try {
      await taxonomy.createCategory({ key: 'rm5712-demo', label: 'Démonstration RM5712', db_keys: ['rm5712-demo'] }, db, { id: adminId, source_surface: 'rm5712_seed' });
    } catch (e) { report.gaps.push('taxonomie : ' + e.message); }
  }
  // Sous-catégorie boutique (service canonique) : requise pour confirmer la catégorie d'un candidat Sourcing avant promotion.
  const { rows: [sub] } = await db.query(`SELECT 1 FROM boutique_subcategories WHERE category_key='rm5712-demo' AND key='rm5712-demo-general'`);
  if (!sub) {
    try { await taxonomy.createSubcategory('rm5712-demo', { key: 'rm5712-demo-general', label: 'Général' }, db, { id: adminId, source_surface: 'rm5712_seed' }); }
    catch (e) { report.gaps.push('sous-catégorie : ' + e.message); }
  }
  const pa = require('../../services/product-admin-service');
  const fixtures = workshops.fixtures;
  for (const f of fixtures) {
    // P02 (fournisseur humain) est créé par la chaîne Catalogue réelle (rm5712-qualify-p02.js : import, promotion, approbation, publication, qualification).
    if (f.key === 'RM5712-P02') continue;
    const { rows: [ex] } = await db.query('SELECT id FROM products WHERE name=$1', [`${f.name} (${f.key})`]);
    if (ex) { report.products.push({ key: f.key, id: ex.id, existing: true }); continue; }
    const payload = { name: `${f.name} (${f.key})`, category: 'rm5712-demo', price_kmf: 5000, stock: f.kind === 'local_stock' ? 10 : 0,
      description: 'Produit fictif de démonstration RM5712, aucune donnée réelle.', weight_kg: 0.5, has_variants: f.kind === 'multi_variant' };
    try {
      const res = await pa.createProduct(db, payload, { id: adminId });
      if (res.status !== 201) { report.gaps.push(`produit ${f.key} : ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`); continue; }
      report.products.push({ key: f.key, id: res.body.id });
      if (f.kind === 'multi_variant') {
        const v = await require('../../services/catalog-product-mutation-service').replaceVariantsForSourcing(db, res.body.id,
          [{ type: 'Couleur', value: 'Bleu', stock: 3 }, { type: 'Couleur', value: 'Rouge', stock: 2 }]);
        if (v.status && v.status >= 400) report.gaps.push(`variantes ${f.key} : ${JSON.stringify(v.body).slice(0, 120)}`);
      }
    } catch (e) { report.gaps.push(`produit ${f.key} : ${e.message}`); }
  }

  // Publication brouillon -> actif (service canonique, gardes de publication incluses) pour que le catalogue marché les voie.
  for (const pr of report.products) {
    try {
      const res = await pa.updateProduct(db, pr.id, { is_active: true, is_available: true }, { id: adminId });
      if (res.status >= 400) report.gaps.push(`activation ${pr.key} : ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
    } catch (e) { report.gaps.push(`activation ${pr.key} : ${e.message}`); }
  }

  // J01 : P02 doit être visible sur la fiche publique du marché (image canonique + unité vendable ; exposition et prix local sont posés par le responsable dans J01).
  const p02 = report.products.find(pr => pr.key === 'RM5712-P02');
  if (p02) {
    try {
      const res = await pa.updateProduct(db, p02.id, { stock: 50 }, { id: adminId });
      if (res.status >= 400) report.gaps.push(`visibilité P02 stock : ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
      const img = await pa.setMainImage(db, p02.id, 'https://res.cloudinary.com/rm5712-demo/image/upload/p02.jpg');
      if (img.status >= 400) report.gaps.push(`visibilité P02 image : ${img.status} ${JSON.stringify(img.body).slice(0, 200)}`);
    } catch (e) { report.gaps.push('visibilité P02 : ' + e.message); }
  }

  // P03 (multi-variantes, mode legacy) : le contrôle de commande lit le stock produit en plus des variantes.
  const p03s = report.products.find(pr => pr.key === 'RM5712-P03');
  if (p03s) {
    try {
      const res = await pa.updateProduct(db, p03s.id, { stock: 10 }, { id: adminId });
      if (res.status >= 400) report.gaps.push(`stock P03 : ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
    } catch (e) { report.gaps.push('stock P03 : ' + e.message); }
  }

  // Stock local KM (service canonique) : P01 vendable depuis le stock du marché (J02, J01 sur stock local).
  // P01 (J02, J01 sur stock local) et P03 (J03) : sans stock local ils seraient IMPORT et refusés au paiement (MANUAL_SUPPLIER_IDENTITY_REQUIRED).
  for (const key of ['RM5712-P01', 'RM5712-P03']) {
    const pr = report.products.find(x => x.key === key);
    if (!pr || !km) continue;
    try {
      const ls = require('../../services/local-stock-service');
      await ls.setLocalStock({ productId: pr.id, marketId: km.marketId, qtyPhysical: 20, actorUserId: adminId });
      await ls.setLocalStockExposure(pr.id, km.marketId, 'ENABLED');
    } catch (e) { report.gaps.push(`stock local ${key} : ${e.message}`); }
  }
  // Composants de coût globaux (service canonique) : sans eux, les écrans Prix et économie du responsable n'ont aucun composant à simuler, modifier ou rétablir.
  try {
    const cc = require('../../services/cost-component-admin-service');
    for (const c of [
      { key: 'rm5712_fret', label: 'RM5712 fret', family: 'landed_relay', category: 'freight', default_value: 500, unit: 'kmf_per_kg' },
      { key: 'rm5712_hub', label: 'RM5712 traitement Hub', family: 'landed_relay', category: 'hub', default_value: 300, unit: 'kmf_per_parcel' },
      { key: 'rm5712_relais', label: 'RM5712 commission relais', family: 'landed_relay', category: 'relay', default_value: 200, unit: 'kmf_per_order' },
    ]) {
      const { rows: [ex] } = await db.query('SELECT id FROM cost_components WHERE key=$1', [c.key]);
      if (!ex) await cc.createComponent(c, adminId);
    }
  } catch (e) { report.gaps.push('composants de coût : ' + e.message); }
  report.gaps.push('P02 : identité fournisseur manuelle qualifiée non seedable (aucun service unique ; chaîne capture, résolution canonique, politique de continuité et approbation) ; commande P02 attendue en 409 MANUAL_SUPPLIER_IDENTITY_REQUIRED');

  writeVault(vault);
  const out = { fingerprint: report.fingerprint, comptes: Object.keys(vault).length, delegations: report.grants,
    non_delegables: report.refused, produits: report.products.map(p => p.key), manques: report.gaps };
  fs.mkdirSync(path.join(__dirname, '..', '..', 'lab-artifacts'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', '..', 'lab-artifacts', 'rm5712-seed-report.json'), JSON.stringify(out, null, 2));
  console.log(JSON.stringify(out));
  process.exit(0);
}

main().catch(e => { console.error(String(e.message || e)); process.exit(1); });
