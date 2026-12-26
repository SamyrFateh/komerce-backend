'use strict';
// Mesure en lecture seule : photos et vidéos fournies contre conservées. Aucun texte ni adresse complète en sortie.
const { Pool } = require('pg');
const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const CJ = 'https://developers.cjdropshipping.com/api2.0/v1/product';
const token = process.env.CJ_ACCESS_TOKEN;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const host = (u) => { try { return new URL(u).host; } catch { return null; } };
const list = (v) => (Array.isArray(v) ? v : []);
const cj = async (path, init = {}) => {
  await wait(1300);
  const r = await fetch(`${CJ}${path}`, { ...init, signal: AbortSignal.timeout(25000), headers: { 'CJ-Access-Token': token, 'Content-Type': 'application/json' } });
  const b = await r.json().catch(() => ({})); return { code: b.code ?? r.status, data: b.data };
};
const probe = async (url, referer) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { Range: 'bytes=0-1023', ...(referer ? { Referer: referer } : {}) } });
    await r.body?.cancel(); return `${r.status} ${r.headers.get('content-type')}`;
  } catch (e) { return `ERR ${e.name}`; }
};
(async () => {
  const ro = (await db.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only;
  if (ro !== 'on') throw new Error('READ_ONLY_REQUIRED');
  const { rows } = await db.query(`
    SELECT p.product_ref AS ref, sc.raw_payload AS raw, sc.normalized_source_contract AS contract,
           (SELECT count(*)::int FROM catalog_media m WHERE m.product_id=p.id AND m.is_active) AS actives,
           (SELECT count(*)::int FROM catalog_media m WHERE m.product_id=p.id AND NOT m.is_active) AS inactives,
           (SELECT count(*)::int FROM product_skus k WHERE k.product_id=p.id) AS skus,
           (SELECT count(DISTINCT sm.sku_id)::int FROM product_sku_media sm JOIN product_skus k ON k.id=sm.sku_id WHERE k.product_id=p.id) AS skus_lies
      FROM sourcing_candidates sc JOIN products p ON p.id=sc.product_id
     WHERE sc.state='imported_to_catalog' ORDER BY p.is_active DESC, p.product_ref LIMIT 60`);
  const { rows: ali } = await db.query(`
    SELECT count(*)::int AS candidats, count(*) FILTER (WHERE raw_payload::text LIKE '%ae_video_dto%')::int AS bloc_video FROM sourcing_candidates WHERE raw_payload->>'source'='aliexpress_ds_api'`);
  const { rows: aliShape } = await db.query(`
    SELECT raw_payload#>'{aliexpress,detail,ae_multimedia_info_dto}' AS m FROM sourcing_candidates
     WHERE raw_payload->>'source'='aliexpress_ds_api' AND raw_payload::text LIKE '%ae_video_dto%' LIMIT 5`);
  const shape = aliShape.map(({ m }) => { const v = m?.ae_video_dtos?.ae_video_d_t_o || m?.ae_video_dtos?.ae_video_dto || m?.ae_video_dtos; const f = Array.isArray(v) ? v[0] : v; return f && Object.fromEntries(Object.entries(f).map(([k, x]) => [k, /^https?:/.test(String(x)) ? `URL ${host(x)}` : typeof x === 'string' && x.length < 25 && /status|type/.test(k) ? x : typeof x])); });
  console.log('ALIEXPRESS', JSON.stringify(ali[0]), JSON.stringify(shape));
  let left = 26;
  for (const r of rows) {
    const c = r.raw?.cj; const id = c?.pid || c?.id || c?.productId;
    const out = { ref: r.ref, source: r.raw?.source || null, brut_set: c ? list(c.productImageSet).length : null, brut_variantes: c ? new Set(list(c.variants).map((v) => v.variantImage).filter(Boolean)).size : null, brut_nb_variantes: c ? list(c.variants).length : null, contrat: list(r.contract?.media).length, actives: r.actives, inactives: r.inactives, skus: r.skus, skus_lies: r.skus_lies };
    if (c && id && token && left > 0) {
      left -= 1;
      const d = await cj(`/query?pid=${encodeURIComponent(id)}&features=enable_video`);
      const v = d.data?.productVideo;
      out.cj = { code: d.code, set: list(d.data?.productImageSet).length, variantes: new Set(list(d.data?.variants).map((x) => x.variantImage).filter(Boolean)).size, video_ids: list(v).length };
      if (list(v).length) {
        const q = await cj('/queryVideosByProductId', { method: 'POST', body: JSON.stringify({ productId: id }) });
        out.videos = []; for (const x of list(q.data).slice(0, 3)) out.videos.push({ etat: x.videoState, type: x.videoType, libre: x.isFree, achat: x.copyrightBuyType, duree: x.duration, taille: `${x.videoSize} ${x.unit}`, hote: host(x.videoUrl), couverture: Boolean(x.coverURL), sans: x.videoUrl && await probe(x.videoUrl), komerce: x.videoUrl && await probe(x.videoUrl, 'https://komerce.co/'), cj: x.videoUrl && await probe(x.videoUrl, 'https://developers.cjdropshipping.com/') });
        out.videos_code = q.code; out.videos_total = list(q.data).length;
      }
    }
    console.log('PRODUIT', JSON.stringify(out));
  }
  await db.end();
})().catch((e) => { console.error('ECHEC', e.code || e.message); process.exit(1); });
