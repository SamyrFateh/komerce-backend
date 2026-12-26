/**
 * @komerce-arch-lite
 * @role catalog-supplier-video
 * @domain catalog
 * @layer service
 * @owner catalog
 * @purpose Vidéo fournisseur d'un produit : enregistrement à valider, décision humaine, lecture publique de la seule vidéo validée.
 * @db-read catalog_media
 * @db-write catalog_media
 * @db-txn none
 * @impact-areas catalog,boutique
 */
'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Enregistre la vidéo du contrat. Une adresse inchangée garde sa décision ; une adresse nouvelle repart à valider. */
async function promoteVideo(client, productId, video) {
  if (!video) return false;
  await client.query(
    `INSERT INTO catalog_media (product_id, source_media_id, url, role, option_values, is_active, video_url, video_state)
     VALUES ($1, $2, $3, 'OTHER', '{}'::jsonb, FALSE, $4, 'PENDING')
     ON CONFLICT (product_id) WHERE video_url IS NOT NULL DO UPDATE SET
       source_media_id = EXCLUDED.source_media_id, url = EXCLUDED.url, video_url = EXCLUDED.video_url,
       video_state = CASE WHEN catalog_media.video_url = EXCLUDED.video_url AND catalog_media.url = EXCLUDED.url THEN catalog_media.video_state ELSE 'PENDING' END,
       video_reviewed_by = CASE WHEN catalog_media.video_url = EXCLUDED.video_url AND catalog_media.url = EXCLUDED.url THEN catalog_media.video_reviewed_by END,
       video_reviewed_at = CASE WHEN catalog_media.video_url = EXCLUDED.video_url AND catalog_media.url = EXCLUDED.url THEN catalog_media.video_reviewed_at END,
       updated_at = now()`,
    [productId, `video:${video.supplier_media_id || productId}`, video.poster_url, video.url]
  );
  return true;
}

/** Vidéo lisible par le client : validée seulement. */
async function publicVideo(q, productId) {
  const { rows: [row] } = await q.query(
    `SELECT video_url AS url, url AS poster_url FROM catalog_media WHERE product_id = $1 AND video_url IS NOT NULL AND video_state = 'APPROVED'`, [productId]);
  return row || null;
}

/** Vidéo du produit pour la personne qui valide, quel que soit son état. */
async function videoForReview(q, productId) {
  const { rows: [row] } = await q.query(
    `SELECT id AS media_id, video_url AS url, url AS poster_url, video_state AS state, video_reviewed_at AS reviewed_at
       FROM catalog_media WHERE product_id = $1 AND video_url IS NOT NULL`, [productId]);
  return row || null;
}

/** Décision humaine sur l'adresse exacte qui a été regardée. Ne publie ni ne retire jamais le produit. */
async function reviewVideo(q, { productId, mediaId, decision, videoUrl, confirmed, reviewerId }) {
  if (!UUID.test(productId || '') || !UUID.test(mediaId || '')) return { status: 400, code: 'INVALID_MEDIA_OR_PRODUCT_ID' };
  if (typeof reviewerId !== 'string' || !reviewerId.trim()) return { status: 403, code: 'HUMAN_REVIEWER_REQUIRED' };
  if (!['APPROVED', 'REJECTED'].includes(decision)) return { status: 422, code: 'VIDEO_DECISION_INVALID' };
  if (decision === 'APPROVED' && confirmed !== true) return { status: 422, code: 'VIDEO_CHECK_NOT_CONFIRMED' };
  const { rows: [row] } = await q.query(
    `UPDATE catalog_media SET video_state = $3, video_reviewed_by = $4, video_reviewed_at = now(), updated_at = now()
      WHERE id = $1 AND product_id = $2 AND video_url IS NOT NULL AND video_url = $5 RETURNING id AS media_id, video_state AS state`,
    [mediaId, productId, decision, reviewerId, String(videoUrl || '')]);
  if (!row) return { status: 409, code: 'VIDEO_CHANGED_OR_MISSING' };
  return { status: 200, code: 'VIDEO_REVIEW_RECORDED', ...row };
}

module.exports = { promoteVideo, publicVideo, videoForReview, reviewVideo };
