'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration catalog-supplier-video-postgres.test.js
 * @brief Vidéo fournisseur : invisible des lecteurs d'images, validée par une personne sur l'adresse regardée, reprise depuis la réponse brute.
 */
if (!process.env.DATABASE_URL) {
  describe.skip('catalog-supplier-video (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const fs = require('fs');
  const path = require('path');
  const db = require('../../db');
  const { promoteVideo, publicVideo, videoForReview, reviewVideo } = require('../../services/catalog-supplier-video');

  const q = (sql, params) => db.query(sql, params);
  const reviewerId = crypto.randomUUID();
  const clip = (name = 'a') => ({ supplier_media_id: '77', url: `https://video.aliexpress-media.com/${name}.mp4`, poster_url: `https://ae01.alicdn.com/${name}.jpg` });
  const products = [];
  const product = async () => {
    const { rows: [p] } = await q("INSERT INTO products(name, price_kmf, category) VALUES ('Vidéo ' || gen_random_uuid(), 1000, 'Test') RETURNING id");
    products.push(p.id); return p.id;
  };
  const decide = async (id, patch = {}) => {
    const seen = await videoForReview(db, id);
    return reviewVideo(db, { productId: id, mediaId: seen.media_id, decision: 'APPROVED', videoUrl: seen.url, confirmed: true, reviewerId, ...patch });
  };
  afterAll(async () => {
    await q('DELETE FROM sourcing_candidates WHERE product_id = ANY($1::uuid[])', [products]);
    await q('DELETE FROM products WHERE id = ANY($1::uuid[])', [products]); await db.pool.end().catch(() => {});
  });

  test('à valider d’abord, lisible après une décision humaine, retirée après un refus', async () => {
    const id = await product();
    expect(await promoteVideo(db, id, null)).toBe(false); expect(await videoForReview(db, id)).toBeNull();
    await promoteVideo(db, id, clip());
    expect(await publicVideo(db, id)).toBeNull();
    expect((await q('SELECT count(*)::int AS n FROM catalog_media WHERE product_id=$1 AND is_active', [id])).rows[0].n).toBe(0); // jamais une image de galerie
    expect((await decide(id, { confirmed: false })).code).toBe('VIDEO_CHECK_NOT_CONFIRMED');
    expect((await decide(id, { decision: 'PEUT-ETRE' })).status).toBe(422);
    expect((await decide(id, { reviewerId: '' })).status).toBe(403);
    expect((await decide(id, { mediaId: 'x' })).status).toBe(400);
    expect((await decide(id, { videoUrl: 'https://video.aliexpress-media.com/autre.mp4' })).code).toBe('VIDEO_CHANGED_OR_MISSING');
    expect(await decide(id)).toMatchObject({ status: 200, state: 'APPROVED' });
    expect(await publicVideo(db, id)).toEqual({ url: clip().url, poster_url: clip().poster_url });
    expect(await decide(id, { decision: 'REJECTED', confirmed: false })).toMatchObject({ state: 'REJECTED' });
    expect(await publicVideo(db, id)).toBeNull();
  });

  test('un nouvel import garde la décision si la vidéo est la même, et la redemande si elle change', async () => {
    const id = await product();
    await promoteVideo(db, id, clip()); await decide(id);
    await promoteVideo(db, id, clip()); expect((await videoForReview(db, id)).state).toBe('APPROVED');
    await promoteVideo(db, id, clip('b')); expect(await videoForReview(db, id)).toMatchObject({ state: 'PENDING', url: clip('b').url, reviewed_at: null });
    expect((await q('SELECT count(*)::int AS n FROM catalog_media WHERE product_id=$1', [id])).rows[0].n).toBe(1);
  });

  test('la fiche publique porte la vidéo validée, hors de la galerie, et seulement elle', async () => {
    const { getProductDetail } = require('../../services/catalog-product-detail');
    const id = await product();
    await q("INSERT INTO catalog_media(product_id, url, display_order) VALUES ($1, 'https://ae01.alicdn.com/photo.jpg', 0)", [id]);
    await promoteVideo(db, id, clip());
    expect(await getProductDetail(db, id)).not.toHaveProperty('video');
    await decide(id);
    const detail = await getProductDetail(db, id);
    expect(detail.video).toEqual({ url: clip().url, poster_url: clip().poster_url });
    expect(detail.media.map((m) => m.url)).toEqual(['https://ae01.alicdn.com/photo.jpg']);
  });

  test('lien de démonstration : montré seulement sans vidéo validée, retirable, gardé par la fiche éditoriale', async () => {
    const { getProductDetail } = require('../../services/catalog-product-detail');
    const { setDemonstration } = require('../../services/catalog-demonstration');
    const id = await product(); const url = 'https://www.youtube.com/watch?v=abc';
    const set = (patch) => setDemonstration(db, { productId: id, url, confirmed: true, reviewerId, ...patch });
    await q("INSERT INTO catalog_media(product_id, url, display_order) VALUES ($1, 'https://ae01.alicdn.com/photo.jpg', 0)", [id]);
    expect(await getProductDetail(db, id)).not.toHaveProperty('demonstration_url');
    expect((await set({ url: null })).status).toBe(200); // rien à retirer : sans effet
    expect(await set()).toMatchObject({ code: 'DEMONSTRATION_RECORDED' });
    await q("UPDATE product_content_profile SET short_description='Courte', source='MANUAL' WHERE product_id=$1", [id]);
    await promoteVideo(db, id, clip());
    expect((await getProductDetail(db, id)).demonstration_url).toBe(url); // vidéo à valider : le lien reste
    await decide(id);
    const detail = await getProductDetail(db, id);
    expect(detail.video.url).toBe(clip().url); expect(detail).not.toHaveProperty('demonstration_url');
    await set({ url: null });
    expect((await q('SELECT short_description, demonstration_url, demonstration_confirmed_by FROM product_content_profile WHERE product_id=$1', [id])).rows[0])
      .toEqual({ short_description: 'Courte', demonstration_url: null, demonstration_confirmed_by: null });
    expect((await set({ productId: crypto.randomUUID() })).status).toBe(404);
    await expect(q("UPDATE product_content_profile SET demonstration_url='https://x.test' WHERE product_id=$1", [id])).rejects.toThrow(/demonstration_check/);
  });

  test('la base refuse une vidéo active comme image, ou validée sans personne', async () => {
    const id = await product(); await promoteVideo(db, id, clip());
    await expect(q('UPDATE catalog_media SET is_active=TRUE WHERE product_id=$1', [id])).rejects.toThrow(/catalog_media_video_check/);
    await expect(q("UPDATE catalog_media SET video_state='APPROVED' WHERE product_id=$1", [id])).rejects.toThrow(/catalog_media_video_check/);
  });

  test('reprise des produits déjà importés depuis la réponse brute, sans doublon ni validation automatique', async () => {
    const [plain, wrapped, refused] = [await product(), await product(), await product()];
    const { rows: [supplier] } = await q("INSERT INTO suppliers(name, platform) VALUES ('Vidéo ' || gen_random_uuid(), 'aliexpress') RETURNING id");
    const dto = (name, status = 'approved') => ({ media_id: 5, media_url: clip(name).url, poster_url: clip(name).poster_url, media_status: status });
    const candidate = (id, dtos) => q(`INSERT INTO sourcing_candidates(supplier_id, supplier_name, supplier_product_id, product_name, currency, state, product_id, raw_payload)
      VALUES ($1, 'AliExpress', gen_random_uuid()::text, 'Vidéo', 'USD', 'imported_to_catalog', $2, $3::jsonb)`, [supplier.id, id, JSON.stringify({ source: 'aliexpress_ds_api', aliexpress: { detail: { ae_multimedia_info_dto: { ae_video_dtos: dtos } } } })]);
    await candidate(plain, [dto('p')]); await candidate(wrapped, { ae_video_d_t_o: [dto('w')] }); await candidate(refused, [dto('r', 'auditing')]);
    const migration = fs.readFileSync(path.resolve(__dirname, '../../migrations/513_catalog_media_supplier_video.sql'), 'utf8');
    await q(migration); await q(migration);
    expect(await videoForReview(db, plain)).toMatchObject({ state: 'PENDING', url: clip('p').url });
    expect(await videoForReview(db, wrapped)).toMatchObject({ state: 'PENDING', url: clip('w').url });
    expect(await videoForReview(db, refused)).toBeNull();
    await q('DELETE FROM sourcing_candidates WHERE supplier_id=$1', [supplier.id]); await q('DELETE FROM suppliers WHERE id=$1', [supplier.id]);
  });
}
