/**
 * @komerce-arch
 * @role          product-sheet-draft-service
 * @domain        catalog
 * @layer         service
 * @criticality   medium
 * @inputs        compte habilité à créer, saisie incomplète, photos, justificatifs, vidéo
 * @outputs       fiche commencée, retrouvée sur tout appareil ; sorties possibles (Hub ou marché)
 * @depends       db.js, services/hub-authorization-service.js, services/market-supplier-service.js, services/product-media-storage.js, services/supplier-registry-service.js, middleware/require-sourcing-global-authority.js
 * @used-by       routes/product-sheet-drafts.js
 * @db-read       markets, users, product_sheet_drafts, product_sheet_draft_files, creator_profiles, suppliers
 * @db-write      product_sheet_drafts, product_sheet_draft_files
 * @db-write-via:supplier-registry-service suppliers
 * @db-txn        une transaction par geste
 * @doctrine      one_product_one_sheet, draft_is_not_a_product, destination_chosen_at_publication
 * @impact-areas  catalog, market-delegation
 * @version       2027-01
 */
'use strict';

const db = require('../db');
const suppliers = require('./market-supplier-service');
const storage = require('./product-media-storage');
const registry = require('./supplier-registry-service');
const { hasGrant } = require('./hub-authorization-service');
const { hasSourcingGlobalAuthority } = require('../middleware/require-sourcing-global-authority');
const { CENTRAL_CURRENCIES } = require('./product-sheet-service');

const HUB = 'HUB', FILES_MAX = 36;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_KEY = /^(?:n\d{1,6}|p\d{1,2}|video)$/;
const fail = (status, message, code) => Object.assign(new Error(message), { status, code });
const notFound = () => fail(404, 'Brouillon introuvable.', 'sheet_draft_not_found');

/** Ce que ce compte peut finir lui-même. Les droits de création existants font foi ; rien n'est accordé ici. */
async function accessOf(user, client = db) {
  const { rows: markets } = await client.query('SELECT id, code, name, currency FROM markets WHERE is_active = TRUE ORDER BY code');
  const sourcing = await hasSourcingGlobalAuthority(user.id);
  const hub = sourcing || user.role === 'admin' || await hasGrant(client, user.id, 'purchase_commitment') || await hasGrant(client, user.id, 'supplier_payment');
  const own = [];
  for (const market of markets) {
    try { await suppliers.authorize(client, { actorUserId: user.id, actorRole: user.role, marketCode: market.code }); own.push(market); }
    catch (error) { if (!error?.status) throw error; }
  }
  if (hub || own.length) return { sourcing, hub, own, markets };
  const creator = await creatorMarket(client, user.id, markets);
  if (!creator) throw fail(403, 'Votre compte ne peut pas créer de fiche produit.', 'sheet_draft_forbidden');
  return { sourcing, hub, own, markets, creator };
}

/** Créateur : ses seules fiches, vers son seul marché, sans pouvoir les finir. Fermé tant que le drapeau n'est pas posé. */
async function creatorMarket(client, userId, markets) {
  if (process.env.CREATOR_PROFILE_ENABLED !== 'true') return null;
  const { rows: [profile] } = await client.query('SELECT market_id FROM creator_profiles WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  return markets.find(m => m.id === profile?.market_id) || null;
}

/** Fournisseurs du créateur : ceux qu'il a saisis lui-même, dans le registre partagé, pour son marché. */
async function creatorOf(user) {
  const { creator } = await accessOf(user);
  if (!creator) throw fail(403, 'Réservé aux créateurs.', 'creator_only');
  return creator;
}

async function listSuppliers(user) {
  const market = await creatorOf(user);
  const { rows } = await db.query(
    `SELECT id, name, platform, contact_name, contact_phone, is_active FROM suppliers
      WHERE created_by = $1 AND owner_market_id = $2 AND deleted_at IS NULL ORDER BY lower(name), id`, [user.id, market.id]);
  return { suppliers: rows };
}

async function createSupplier(user, body = {}) {
  const market = await creatorOf(user);
  const { name, contact_name, contact_phone, platform = 'local' } = body;
  if (!String(contact_phone || '').trim()) throw fail(422, 'Le téléphone du fournisseur est obligatoire.', 'creator_supplier_phone_required');
  return registry.createSupplier({ name, contact_name, contact_phone, platform }, user, { marketId: market.id });
}

/** Le fournisseur cité par un créateur est l'un des siens, actif : le visa portera sur lui. */
async function assertOwnSupplier(user, marketId, supplierId) {
  const { rows } = UUID.test(supplierId) ? await db.query(
    'SELECT 1 FROM suppliers WHERE id = $1 AND created_by = $2 AND owner_market_id = $3 AND is_active = TRUE AND deleted_at IS NULL',
    [supplierId, user.id, marketId]) : { rows: [] };
  if (!rows.length) throw fail(404, 'Fournisseur introuvable.', 'supplier_not_found');
}

/** Hub et marchés ouverts à ce compte. Sans le droit de finir, la fiche est transmise à l'équipe qui l'a. */
function exitsOf({ sourcing, hub, own, markets, creator }) {
  const api = code => `/api/market-delegation/markets/${encodeURIComponent(code)}/local-products`;
  if (creator) return [{ key: creator.code, label: `Local · ${creator.name}`, can_finish: false, currencies: [creator.currency], base: null, review_base: null }];
  return [{ key: HUB, label: 'Hub', can_finish: hub, currencies: CENTRAL_CURRENCIES,
    base: sourcing ? '/api/admin/workspaces/catalog/product-sheet' : '/api/hub-station/product-sheet', review_base: sourcing ? '/api/admin/workspaces/catalog/to-validate' : null },
  ...(hub ? markets : own).map(m => ({ key: m.code, label: `Local · ${m.name}`, can_finish: own.includes(m), currencies: [m.currency], base: api(m.code), review_base: `${api(m.code)}/review` }))];
}

const destinations = async user => ({ destinations: exitsOf(await accessOf(user)) });

// Ses propres fiches, celles du Hub pour le Hub, celles d'un marché pour son responsable.
const VISIBLE = '(d.created_by = $1 OR ($2::boolean AND d.destination_market_id IS NULL) OR d.destination_market_id = ANY($3::uuid[]))';
const scope = (user, access) => [user.id, access.hub, access.own.map(m => m.id)];

async function load(client, user, access, id, lock = false) {
  if (!UUID.test(String(id))) throw notFound();
  const { rows: [row] } = await client.query(
    `SELECT d.id, d.payload, d.revision, m.code AS market_code FROM product_sheet_drafts d LEFT JOIN markets m ON m.id = d.destination_market_id
      WHERE ${VISIBLE} AND d.id = $4${lock ? ' FOR UPDATE OF d' : ''}`, [...scope(user, access), id]);
  if (!row) throw notFound();
  return row;
}

async function list(user) {
  const access = await accessOf(user);
  const { rows } = await db.query(
    `SELECT d.id, d.payload #>> '{fields,name}' AS name, d.updated_at, d.created_by = $1 AS mine, u.full_name AS author, COALESCE(m.code, '${HUB}') AS destination,
            (SELECT COUNT(*)::int FROM product_sheet_draft_files f WHERE f.draft_id = d.id AND f.file_key LIKE 'n%') AS photos,
            (SELECT f.file_key FROM product_sheet_draft_files f WHERE f.draft_id = d.id AND f.file_key LIKE 'n%' ORDER BY length(f.file_key), f.file_key LIMIT 1) AS cover
       FROM product_sheet_drafts d JOIN users u ON u.id = d.created_by LEFT JOIN markets m ON m.id = d.destination_market_id
      WHERE ${VISIBLE} ORDER BY d.updated_at DESC LIMIT 100`, scope(user, access));
  return { drafts: rows };
}

async function read(user, id) {
  const row = await load(db, user, await accessOf(user), id);
  const { rows: files } = await db.query('SELECT file_key AS key, file_name AS name, mime_type AS type FROM product_sheet_draft_files WHERE draft_id = $1', [row.id]);
  return { id: row.id, revision: row.revision, destination: row.market_code || HUB, payload: row.payload, files };
}

function cleanPayload(body) {
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const { fields, variants, photos = [], proofs = [], clip = false } = body || {};
  if (!plain(fields) || Object.values(fields).some(v => typeof v !== 'string' || v.length > 4000) || !plain(variants) || !Array.isArray(photos) || !Array.isArray(proofs))
    throw fail(422, 'Brouillon illisible.', 'sheet_draft_invalid');
  const payload = { fields, variants, photos, proofs, clip: clip === true };
  if (Buffer.byteLength(JSON.stringify(payload)) > 200 * 1024) throw fail(413, 'Brouillon trop long.', 'sheet_draft_too_large');
  return payload;
}

/** `revision` 0 crée ; sinon la version lue doit être la dernière, pour ne jamais écraser le travail d'un collègue. */
async function save(user, id, body = {}) {
  if (!UUID.test(String(id))) throw fail(422, 'Brouillon illisible.', 'sheet_draft_invalid');
  const payload = cleanPayload(body), revision = Number(body.revision) || 0, access = await accessOf(user);
  const exit = exitsOf(access).find(x => x.key === (body.destination || HUB));
  if (!exit) throw fail(403, 'Cette sortie n’est pas ouverte à votre compte.', 'sheet_draft_destination_forbidden');
  const market = access.markets.find(m => m.code === exit.key)?.id || null;
  const supplierId = String(payload.fields.supplier_id || '');
  if (access.creator && supplierId) await assertOwnSupplier(user, market, supplierId);
  return db.withTransaction(async client => {
    if (!revision) {
      const { rows } = await client.query(`INSERT INTO product_sheet_drafts (id, destination_market_id, payload, created_by, updated_by)
        VALUES ($1, $2, $3::jsonb, $4, $4) ON CONFLICT (id) DO NOTHING RETURNING revision`, [id, market, JSON.stringify(payload), user.id]);
      if (rows.length) return { id, revision: rows[0].revision };
    }
    const row = await load(client, user, access, id, true);
    if (row.revision !== revision) throw fail(409, 'Cette fiche a été modifiée ailleurs.', 'sheet_draft_conflict');
    const { rows: [next] } = await client.query(`UPDATE product_sheet_drafts SET destination_market_id = $2, payload = $3::jsonb, revision = revision + 1, updated_by = $4, updated_at = NOW()
      WHERE id = $1 RETURNING revision`, [id, market, JSON.stringify(payload), user.id]);
    return { id, revision: next.revision };
  });
}

const dropStored = async rows => { for (const row of rows) if (row.storage_file_id) await storage.deleteProductImage(row.storage_file_id).catch(() => {}); };

async function putFile(user, id, key, file) {
  if (!FILE_KEY.test(String(key)) || !file?.buffer?.length) throw fail(422, 'Fichier illisible.', 'sheet_draft_file_invalid');
  const access = await accessOf(user); await load(db, user, access, id);
  const video = key === 'video', saved = video ? await storage.uploadProductVideo(file, id) : null;
  try {
    const old = await db.withTransaction(async client => {
      await load(client, user, access, id, true);
      const { rows: before } = await client.query('SELECT file_key, storage_file_id FROM product_sheet_draft_files WHERE draft_id = $1', [id]);
      if (before.length >= FILES_MAX && !before.some(f => f.file_key === key)) throw fail(422, '30 photos et 5 justificatifs au plus.', 'sheet_draft_files_limit');
      await client.query(`INSERT INTO product_sheet_draft_files (draft_id, file_key, file_name, mime_type, content, storage_url, storage_file_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (draft_id, file_key) DO UPDATE SET file_name = EXCLUDED.file_name, mime_type = EXCLUDED.mime_type, content = EXCLUDED.content, storage_url = EXCLUDED.storage_url, storage_file_id = EXCLUDED.storage_file_id`,
      [id, key, String(file.originalname || key).slice(0, 200), file.detectedMimeType || file.mimetype, video ? null : file.buffer, saved?.url || null, saved?.fileId || null]);
      return before.filter(f => f.file_key === key);
    });
    await dropStored(old);
  } catch (error) { if (saved) await dropStored([{ storage_file_id: saved.fileId }]); throw error; }
  return { ok: true };
}

async function readFile(user, id, key, fetchImpl = globalThis.fetch) {
  await load(db, user, await accessOf(user), id);
  const { rows: [file] } = await db.query('SELECT file_name, mime_type, content, storage_url FROM product_sheet_draft_files WHERE draft_id = $1 AND file_key = $2', [id, String(key)]);
  if (!file) throw notFound();
  if (file.content) return file;
  const answer = await fetchImpl(file.storage_url);
  if (!answer.ok) throw fail(502, 'La vidéo du brouillon ne peut pas être relue.', 'sheet_draft_video_unavailable');
  return { ...file, content: Buffer.from(await answer.arrayBuffer()) };
}

/** Sans `key`, toute la fiche commencée est supprimée. */
async function remove(user, id, key = null) {
  const access = await accessOf(user);
  const gone = await db.withTransaction(async client => {
    await load(client, user, access, id, true);
    const { rows } = await client.query('DELETE FROM product_sheet_draft_files WHERE draft_id = $1 AND ($2::text IS NULL OR file_key = $2) RETURNING storage_file_id', [id, key]);
    if (!key) await client.query('DELETE FROM product_sheet_drafts WHERE id = $1', [id]);
    return rows;
  });
  await dropStored(gone);
  return { ok: true };
}

module.exports = { destinations, listSuppliers, createSupplier, list, read, save, putFile, readFile, remove };
