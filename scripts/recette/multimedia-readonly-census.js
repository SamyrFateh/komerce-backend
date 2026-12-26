'use strict';
// Mesure en lecture seule, produits CJ : photos et vidéos reçues contre conservées.
// Base de staging uniquement, aucun appel à CJ. Aucun texte produit ni adresse complète en sortie.
const { Pool } = require('pg');
const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const list = (v) => { if (typeof v === 'string' && v.trim().startsWith('[')) { try { v = JSON.parse(v); } catch { return []; } } return Array.isArray(v) ? v.filter(Boolean) : []; };
const host = (u) => { try { return new URL(u).host; } catch { return 'illisible'; } };
const tally = (items) => items.reduce((a, k) => { a[k] = (a[k] || 0) + 1; return a; }, {});
const stats = (n) => { const s = [...n].sort((a, b) => a - b); return s.length ? { min: s[0], mediane: s[Math.floor(s.length / 2)], max: s.at(-1), zero: s.filter((x) => !x).length, une: s.filter((x) => x === 1).length } : null; };
const IS_CJ = `(sc.raw_payload ? 'cj' OR sc.raw_payload->>'source' ILIKE '%cj%' OR sc.supplier_name ILIKE '%cj%')`;
// Le détail CJ peut être rangé sous « cj », sous « cj.detail » ou à la racine.
const detail = (raw) => [raw?.cj?.detail, raw?.cj?.product, raw?.cj, raw?.detail, raw].find((d) => d && typeof d === 'object' && ('productImageSet' in d || 'productImage' in d || 'bigImage' in d || 'variants' in d)) || null;
(async () => {
  const ro = (await db.query('SHOW default_transaction_read_only')).rows[0].default_transaction_read_only;
  if (ro !== 'on') throw new Error('READ_ONLY_REQUIRED');
  console.log('SOURCES', JSON.stringify((await db.query(`SELECT COALESCE(sc.raw_payload->>'source','(vide)') AS source, sc.state, ${IS_CJ} AS cj, count(*)::int AS n, count(sc.product_id)::int AS relies FROM sourcing_candidates sc GROUP BY 1,2,3 ORDER BY n DESC LIMIT 40`)).rows));
  const ids = (await db.query(`SELECT sc.id FROM sourcing_candidates sc WHERE ${IS_CJ} ORDER BY (sc.product_id IS NOT NULL) DESC, sc.id LIMIT 3000`)).rows.map((r) => r.id);
  const all = []; const keys = {}; const topKeys = {};
  for (let i = 0; i < ids.length; i += 100) {
    const { rows } = await db.query(`
      SELECT sc.state, sc.raw_payload AS raw, sc.normalized_source_contract->'media' AS contrat, p.product_ref AS ref, p.is_active AS en_vente,
             (SELECT count(*)::int FROM catalog_media m WHERE m.product_id=p.id AND m.is_active) AS actives,
             (SELECT count(*)::int FROM catalog_media m WHERE m.product_id=p.id AND NOT m.is_active) AS inactives,
             (SELECT count(*)::int FROM product_skus k WHERE k.product_id=p.id) AS skus,
             (SELECT count(DISTINCT sm.sku_id)::int FROM product_sku_media sm JOIN product_skus k ON k.id=sm.sku_id WHERE k.product_id=p.id) AS skus_lies
        FROM sourcing_candidates sc LEFT JOIN products p ON p.id=sc.product_id WHERE sc.id = ANY($1)`, [ids.slice(i, i + 100)]);
    for (const r of rows) {
      const d = detail(r.raw); Object.keys(r.raw || {}).forEach((k) => { topKeys[k] = (topKeys[k] || 0) + 1; });
      Object.keys(d || {}).filter((k) => /image|video|media/i.test(k)).forEach((k) => { keys[k] = (keys[k] || 0) + 1; });
      const set = list(d?.productImageSet); const main = list(d?.productImage).length ? list(d.productImage) : [d?.bigImage || d?.productImage].filter(Boolean);
      const vars = list(d?.variants); const vImg = new Set(vars.map((v) => v?.variantImage).filter(Boolean));
      const desc = new Set([...String(d?.description || '').matchAll(/<img[^>]+src=["']([^"']+)/gi)].map((m) => m[1]));
      const video = d?.productVideo;
      all.push({ ref: r.ref, etat: r.state, en_vente: r.en_vente, detail: Boolean(d), distinctes: new Set([...main, ...set, ...vImg]).size, galerie: new Set([...main, ...set]).size, variantes: vars.length, photos_variantes: vImg.size, photos_description: desc.size,
        champ_video: Boolean(d) && 'productVideo' in d, videos: list(video).length || (typeof video === 'string' && video ? 1 : 0), video_forme: list(video).length ? (/^https?:/.test(String(list(video)[0])) ? 'adresse' : typeof list(video)[0] === 'object' ? 'objet' : 'identifiant') : null,
        contrat: list(r.contrat).length, actives: r.actives, inactives: r.inactives, skus: r.skus, skus_lies: r.skus_lies, hotes: [...new Set([...main, ...set, ...vImg].map(host))] });
    }
  }
  const resume = (rows) => ({ n: rows.length, avec_detail: rows.filter((r) => r.detail).length, recues: stats(rows.map((r) => r.distinctes)), galerie: stats(rows.map((r) => r.galerie)), photos_variantes: stats(rows.map((r) => r.photos_variantes)), photos_description: stats(rows.map((r) => r.photos_description)), contrat: stats(rows.map((r) => r.contrat)), champ_video: rows.filter((r) => r.champ_video).length, avec_video: rows.filter((r) => r.videos).length, video_formes: tally(rows.map((r) => r.video_forme).filter(Boolean)) });
  const lies = all.filter((r) => r.ref);
  console.log('CLES', JSON.stringify({ racine: topKeys, medias: keys }));
  console.log('HOTES', JSON.stringify(tally(all.flatMap((r) => r.hotes))));
  console.log('CJ_TOUS', JSON.stringify(resume(all)));
  console.log('CJ_AU_CATALOGUE', JSON.stringify({ ...resume(lies), en_vente: lies.filter((r) => r.en_vente).length, actives: stats(lies.map((r) => r.actives)), inactives: stats(lies.map((r) => r.inactives)), moins_que_recues: lies.filter((r) => r.actives + r.inactives < r.distinctes).length, skus: lies.reduce((a, r) => a + r.skus, 0), skus_lies: lies.reduce((a, r) => a + r.skus_lies, 0) }));
  for (const r of [...lies].sort((a, b) => Number(b.en_vente) - Number(a.en_vente)).slice(0, 40)) { const { hotes, detail: _d, ...o } = r; console.log('PRODUIT', JSON.stringify(o)); }
  await db.end();
})().catch((e) => { console.error('ECHEC', e.code || '', e.message); process.exit(1); });
