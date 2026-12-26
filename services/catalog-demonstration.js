/**
 * @komerce-arch-lite
 * @role catalog-demonstration
 * @domain catalog
 * @layer service
 * @owner catalog
 * @purpose Lien externe de démonstration d'un produit : posé ou retiré par une personne, jamais par un import.
 * @db-read products
 * @db-write product_content_profile
 * @db-txn none
 * @impact-areas catalog,boutique
 */
'use strict';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Adresse publique https, sans identifiants ; null sinon. */
function demonstrationUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? url.href : null;
  } catch { return null; }
}

/** `url` vide : retire le lien. Ne publie ni ne retire jamais le produit. */
async function setDemonstration(q, { productId, url, confirmed, reviewerId }) {
  if (!UUID.test(productId || '')) return { status: 400, code: 'INVALID_PRODUCT_ID' };
  if (typeof reviewerId !== 'string' || !reviewerId.trim()) return { status: 403, code: 'HUMAN_REVIEWER_REQUIRED' };
  if (url === null || url === '') {
    await q.query(
      `UPDATE product_content_profile SET demonstration_url = NULL, demonstration_confirmed_by = NULL, demonstration_confirmed_at = NULL, updated_at = now()
        WHERE product_id = $1`, [productId]);
    return { status: 200, code: 'DEMONSTRATION_REMOVED', demonstration_url: null };
  }
  const link = demonstrationUrl(url);
  if (!link) return { status: 422, code: 'DEMONSTRATION_URL_INVALID' };
  if (confirmed !== true) return { status: 422, code: 'DEMONSTRATION_CHECK_NOT_CONFIRMED' };
  const { rows: [row] } = await q.query(
    `INSERT INTO product_content_profile (product_id, demonstration_url, demonstration_confirmed_by, demonstration_confirmed_at)
     SELECT id, $2, $3, now() FROM products WHERE id = $1
     ON CONFLICT (product_id) DO UPDATE SET demonstration_url = EXCLUDED.demonstration_url,
       demonstration_confirmed_by = EXCLUDED.demonstration_confirmed_by, demonstration_confirmed_at = now(), updated_at = now()
     RETURNING demonstration_url`, [productId, link, reviewerId]);
  if (!row) return { status: 404, code: 'PRODUCT_NOT_FOUND' };
  return { status: 200, code: 'DEMONSTRATION_RECORDED', demonstration_url: row.demonstration_url };
}

module.exports = { demonstrationUrl, setDemonstration };
