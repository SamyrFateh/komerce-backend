/**
 * @komerce-arch-lite
 * @role          catalog-media-visual-fr-proof
 * @domain        catalog
 * @layer         service
 * @owner         catalog
 * @purpose       Pure provider-independent validation of reviewed source-image text and French customer presentation.
 * @db-read       sourcing_candidates
 * @db-write      none
 * @impact-areas  catalog, sourcing
 */
'use strict';

// Never infer pixel content from language metadata, URL, filename, an alt tag or the
// presence of a generated description. This module checks an explicit source-linked
// editorial REVIEW record, not OCR/provider availability.
const STATES = Object.freeze({
  NOT_INSPECTED: 'NOT_INSPECTED',
  NO_RELEVANT_TEXT_REVIEWED: 'NO_RELEVANT_TEXT_REVIEWED',
  TRANSCRIBED_REVIEW_REQUIRED: 'TRANSCRIBED_REVIEW_REQUIRED',
  FR_PRESENTATION_REVIEWED: 'FR_PRESENTATION_REVIEWED',
  BLOCKED_UNREADABLE_OR_UNSUPPORTED: 'BLOCKED_UNREADABLE_OR_UNSUPPORTED',
});

function nonempty(value) {
  return typeof value === 'string' && value.trim().length > 0;
}
// node-postgres returns TIMESTAMPTZ as a Date, while the visual-review writer
// verifies the same proof before persistence using an ISO string.
// Accept either representation, but never an invalid, absent or numeric date.
function validReviewTimestamp(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime());
  return nonempty(value) && Number.isFinite(Date.parse(value));
}
function sameOptions(a, b) {
  const x = a && typeof a === 'object' && !Array.isArray(a) ? a : {};
  const y = b && typeof b === 'object' && !Array.isArray(b) ? b : {};
  const kx = Object.keys(x).sort(), ky = Object.keys(y).sort();
  return kx.length === ky.length && kx.every((key, i) => key === ky[i] && x[key] === y[key]);
}
// Read-only replay of EXISTING staging automation evidence in a dedicated local
// test database. No review writer or deployment is enabled by this opt-in.
// The SQL predicate also checks the actual PostgreSQL endpoint and TEST lineage.
// Configuration is server-owned; HTTP inputs cannot select this environment.
function localVisualReplayTarget(env = process.env) {
  if (env.NODE_ENV !== 'test' || env.KOMERCE_ENV !== 'test' ||
      env.KOMERCE_LOCAL_VISUAL_REPLAY !== '1' ||
      env.KOMERCE_DISABLE_CRONS !== 'true' ||
      env.KOMERCE_SKIP_STARTUP_MIGRATIONS !== 'true' ||
      env.KOMERCE_SKIP_BOOT_ENSURE !== 'true' ||
      Object.keys(env).some(key => key.startsWith('RAILWAY_') && env[key])) return null;
  try {
    const database = new URL(env.DATABASE_URL);
    const frontend = new URL(env.FRONTEND_URL);
    const databaseName = database.pathname.slice(1);
    if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
        database.hostname !== '127.0.0.1' || !database.port ||
        !/^komerce_[a-z0-9_]+_test$/.test(databaseName) ||
        database.search || database.hash ||
        frontend.protocol !== 'http:' || frontend.hostname !== '127.0.0.1' ||
        !frontend.port || frontend.username || frontend.password ||
        frontend.pathname !== '/' || frontend.search || frontend.hash) return null;
    return { databaseName, port: Number(database.port) };
  } catch {
    return null;
  }
}

function localVisualReplaySql(productIdColumn, env = process.env) {
  if (!/^[a-z_][a-z0-9_]*\.(id|product_id)$/i.test(productIdColumn)) {
    throw new Error('LOCAL_VISUAL_REPLAY_INVALID_PRODUCT_COLUMN');
  }
  const target = localVisualReplayTarget(env);
  if (!target) return 'FALSE';
  // Only a positively identified TEST candidate in the actual loopback test DB.
  // Never let an automation record qualify a normal sourcing candidate.
  return `COALESCE((
    current_database() = '${target.databaseName}'
    AND inet_server_addr() = '127.0.0.1'::inet
    AND inet_server_port() = ${target.port}
    AND EXISTS (
      SELECT 1 FROM sourcing_candidates replay_candidate
       WHERE replay_candidate.product_id=${productIdColumn}
         AND replay_candidate.state='imported_to_catalog'
         AND UPPER(replay_candidate.scan_result->>'sourcing_decision')='TEST'
    )
  ), FALSE)`;
}

function inspectOne(media, review, { runtime = process.env.KOMERCE_ENV, localReplayEligible = false } = {}) {
  const sourceId = media?.supplier_media_id ?? media?.source_media_id;
  const result = { source_media_id: sourceId || null, state: STATES.NOT_INSPECTED, ready: false };
  if (!nonempty(sourceId) || !nonempty(media?.url) || !/^https:\/\//i.test(media.url)) {
    return { ...result, state: STATES.BLOCKED_UNREADABLE_OR_UNSUPPORTED, reason: 'SOURCE_MEDIA_IDENTITY_OR_URL_MISSING' };
  }
  if (!review) return { ...result, reason: 'VISUAL_REVIEW_MISSING' };
  // Automation is never a human signature. Only the explicit staging runtime
  // or a DB-proven local TEST replay may consume a persisted automation proof.
  if (String(review.reviewed_by || '').startsWith('automation:github-actions:')) {
    const localReplay = runtime === 'test' && localReplayEligible === true &&
      localVisualReplayTarget() !== null;
    if ((runtime !== 'staging' && !localReplay) || !/^automation:github-actions:\d{5,20}:[0-9a-f-]{36}$/i.test(review.reviewed_by)) {
      return { ...result, reason: 'AUTOMATED_REVIEW_STAGING_ONLY' };
    }
    result.execution_mode = 'AUTOMATED_STAGING';
    result.human_attestation = false;
    if (localReplay) result.replayed_locally = true;
  }
  // Review MUST refer to the same media and exact original URL. A changed supplier
  // image, however subtle, invalidates the review automatically.
  if (review.source_media_id !== sourceId || review.source_url !== media.url
    || !sameOptions(review.option_values, media.option_values)) {
    return { ...result, reason: 'SOURCE_IMAGE_OR_VARIANT_CHANGED' };
  }
  if (!nonempty(review.reviewed_by) || !validReviewTimestamp(review.reviewed_at)) {
    return { ...result, reason: 'REVIEWER_OR_TIMESTAMP_MISSING' };
  }
  if (review.text_presence === 'NONE') {
    return {
      ...result, state: STATES.NO_RELEVANT_TEXT_REVIEWED,
      reason: 'REVIEWED_NO_CUSTOMER_FACING_TEXT', ready: true,
    };
  }
  if (review.text_presence === 'UNREADABLE') {
    return { ...result, state: STATES.BLOCKED_UNREADABLE_OR_UNSUPPORTED, reason: 'CRITICAL_TEXT_UNREADABLE' };
  }
  if (review.text_presence !== 'PRESENT') return { ...result, reason: 'TEXT_PRESENCE_UNDETERMINED' };
  const presentation = review.french_presentation;
  if (!nonempty(review.source_transcription) || !nonempty(review.french_translation)
    || !presentation || presentation.reviewed !== true) {
    return { ...result, state: STATES.TRANSCRIBED_REVIEW_REQUIRED, reason: 'FR_TRANSCRIPTION_OR_PRESENTATION_NOT_REVIEWED' };
  }
  if (presentation.kind === 'caption') {
    if (presentation.text !== review.french_translation || !nonempty(presentation.text)) {
      return { ...result, state: STATES.TRANSCRIBED_REVIEW_REQUIRED, reason: 'CUSTOMER_FRENCH_CAPTION_NOT_PROVEN' };
    }
  } else if (presentation.kind === 'localized_image') {
    if (!nonempty(presentation.url) || presentation.url === media.url || !/^https:\/\//i.test(presentation.url)) {
      return { ...result, state: STATES.TRANSCRIBED_REVIEW_REQUIRED, reason: 'CUSTOMER_LOCALIZED_IMAGE_NOT_PROVEN' };
    }
  } else {
    return { ...result, state: STATES.TRANSCRIBED_REVIEW_REQUIRED, reason: 'CUSTOMER_PRESENTATION_KIND_UNSUPPORTED' };
  }
  return { ...result, state: STATES.FR_PRESENTATION_REVIEWED, reason: 'SOURCE_LINKED_FRENCH_PRESENTATION_REVIEWED', ready: true };
}

function inspectMediaSet(media, reviews = []) {
  if (!Array.isArray(media) || media.length === 0) {
    return { ready: false, code: 'SOURCE_MEDIA_MISSING', results: [] };
  }
  if (!Array.isArray(reviews)) return { ready: false, code: 'VISUAL_REVIEWS_INVALID', results: [] };
  const ids = media.map(m => m?.supplier_media_id ?? m?.source_media_id);
  if (ids.some(id => !nonempty(id)) || new Set(ids).size !== ids.length) {
    return { ready: false, code: 'SOURCE_MEDIA_IDENTITY_NOT_UNIQUE', results: [] };
  }
  // Conflicting or orphaned reviews must not silently win by array order.
  const reviewIds = reviews.map(r => r?.source_media_id);
  if (reviewIds.some(id => !nonempty(id)) || new Set(reviewIds).size !== reviewIds.length) {
    return { ready: false, code: 'VISUAL_REVIEW_IDENTITY_NOT_UNIQUE', results: [] };
  }
  if (reviewIds.some(id => !ids.includes(id))) {
    return { ready: false, code: 'VISUAL_REVIEW_SOURCE_NOT_IN_MEDIA_SET', results: [] };
  }
  const results = media.map(m => inspectOne(m, reviews.find(r =>
    r.source_media_id === (m.supplier_media_id ?? m.source_media_id)
  )));
  const ready = results.every(r => r.ready);
  return { ready, code: ready ? 'VISUAL_FR_REVIEWED' : 'VISUAL_FR_REVIEW_PENDING', results };
}

module.exports = { STATES, inspectOne, inspectMediaSet, localVisualReplayTarget, localVisualReplaySql };
