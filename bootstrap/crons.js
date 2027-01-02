/**
 * @komerce-arch
 * @role          operational-crons
 * @domain        infrastructure
 * @layer         cron
 * @criticality   critical
 * @inputs        timers, database_state, rules
 * @outputs       automatic_transitions, purges, reminders, incident_sla_escalations, continuous_decision_signals
 * @depends       services/purchasing-retry-service.js, services/economic-sku-rail-selection.js, services/fx-public-reference-feed.js, services/outbox-worker.js, services/cash-reminder-service.js, services/inventory-service.js,
 *                services/mobile-money-reconciliation.js, services/incident-escalation.js,
 *                services/signal-service.js, services/financial-journal-projectors.js, utils/rules.js
 * @db-write      fx_public_reference_quotes, economic_snapshots, pickup_print_tokens, pickup_reveal_codes, revoked_tokens, signals, financial_movements, financial_movement_documents
 * @db-read       economic_snapshots, pickup_print_tokens, pickup_reveal_codes, revoked_tokens, financial_movements
 * @used-by       server.js
 * @doctrine      idempotence_cron, retention_snapshots, bounded_mobile_money_reconciliation, bounded_incident_sla_escalation
 * @impact-areas  cash-reminders, inventory, auth-security, economic-engine, payments, incident-management, decision-signals, admin-dashboard
 * @version       2026-09
 */

'use strict';

const log = require('../utils/logger').child({ module: 'bootstrap-crons' });

function startCashRelaisCron({ processCashRelaisReminders, processBackorderReminders, getRuleNumber }) {
  let cronRunning = false;

  (async () => {
    let intervalMin = 60;
    try {
      intervalMin = await getRuleNumber('CASH_REMINDER_INTERVAL_MIN', 60);
    } catch (_) {
      // fallback 60min
    }

    log.info({ interval_min: intervalMin }, 'Cash reminder cron started');

    setInterval(async () => {
      try {
        const inv = require('../services/inventory-service');
        const result = await inv.autoConfirmExpired();
        if (result.auto_confirmed > 0) {
          log.info({ auto_confirmed: result.auto_confirmed }, 'Inventory proposals auto-confirmed');
        }
      } catch (_) {
        // non-fatal
      }
    }, 30 * 60 * 1000);

    setInterval(async () => {
      if (cronRunning) return;
      cronRunning = true;
      try {
        await processCashRelaisReminders();
      } catch (err) {
        log.error({ err }, 'Cash reminder cron failed');
      } finally {
        cronRunning = false;
      }
    }, intervalMin * 60 * 1000);
  })();
}

function startBackorderCron({ processBackorderReminders }) {
  const BACKORDER_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
  let backorderCronRunning = false;

  setInterval(async () => {
    if (backorderCronRunning) return;
    backorderCronRunning = true;
    try {
      const result = await processBackorderReminders();
      if (result.processed > 0) {
        log.info({ processed: result.processed, sms_sent: result.sms_sent }, 'Backorder check processed');
      }
    } catch (err) {
      log.error({ err }, 'Backorder check failed');
    } finally {
      backorderCronRunning = false;
    }
  }, BACKORDER_CHECK_INTERVAL_MS);

  setTimeout(() => {
    processBackorderReminders()
      .then(result => {
        if (result.processed > 0) {
          log.info({ processed: result.processed }, 'Initial backorder check processed');
        }
      })
      .catch(err => log.error({ err }, 'Initial backorder check failed'));
  }, 30 * 1000);
}

// Decision signals — les dashboards ne doivent jamais dépendre d'un clic manuel
// pour observer la santé de la chaîne. Le service reste l'unique autorité de
// génération/déduplication/résolution ; ce cron ne fait que le déclencher.
function startSignalGenerationCron(options = {}) {
  const INTERVAL_MS = 15 * 60 * 1000;
  const INITIAL_DELAY_MS = 60 * 1000;
  const generateSignals = options.generateSignals
    || require('../services/signal-service').generateSignals;
  // Producteur Orders → puits decision-signals : même cadence, même garde anti-chevauchement.
  const generateFinancialCloseSignals = options.generateFinancialCloseSignals
    || require('../services/order-financial-closure-signal').generateFinancialCloseSignals;
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await generateSignals();
      const generators = { ...(result && result.generators ? result.generators : {}) };
      generators.financial_close_economic_facts_pending = await generateFinancialCloseSignals();
      const generated = Object.values(generators)
        .reduce((total, item) => total + (Number(item && item.generated) || 0), 0);
      log.info({
        generated,
        expired: Number(result && result.expired) || 0,
        retired_obsolete: Number(result && result.retired_obsolete) || 0,
        generator_count: Object.keys(generators).length,
      }, 'Decision signal generation pass done');
    } catch (err) {
      log.error({ err }, 'Decision signal generation cron failed');
    } finally {
      running = false;
    }
  };

  setTimeout(run, INITIAL_DELAY_MS);
  setInterval(run, INTERVAL_MS);
  log.info({ interval_min: 15, initial_delay_s: 60 }, 'Decision signal generation cron scheduled');
}

// La BCE publie en semaine, mais le dernier fixing officiel reste consultable
// tous les jours. Relecture toutes les heures, idempotente en PostgreSQL ; le
// service FX conserve la provenance exacte de chaque observation ingérée.
function startPublicFxReferenceCron({
  ingest = () => require('../services/fx-public-reference-feed').ingestEcbDaily(),
  initialDelayMs = 2 * 60 * 1000,
  intervalMs = 60 * 60 * 1000,
} = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await ingest();
      log.info({
        as_of: result.as_of,
        rates_received: result.rates_received,
        inserted: result.inserted,
      }, 'Official ECB FX reference rates synchronized');
      require('../utils/rates').invalidateCache();
    } catch (err) {
      log.error({ err }, 'Official ECB FX sync failed; previous dated rates remain authoritative');
    } finally {
      running = false;
    }
  };
  setTimeout(run, initialDelayMs);
  setInterval(run, intervalMs);
  log.info({ interval_h: intervalMs / 3600000 }, 'Official ECB FX reference cron scheduled');
}

// Projection du journal financier (Lot 5) : idempotente, incrémentale, bornée par transaction.
function startFinancialJournalCron() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const db = require('../db');
      const { projectAll } = require('../services/financial-journal-projectors');
      const report = await db.withTransaction(client => projectAll(client));
      const created = Object.values(report).reduce((n, r) => n + r.created, 0);
      const conflicts = Object.values(report).reduce((n, r) => n + r.conflicts.length, 0);
      if (created > 0 || conflicts > 0) log.info({ created, conflicts }, 'Financial journal projected');
      if (conflicts > 0) log.warn({ conflicts }, 'Financial journal conflicts (source amount changed after journaling)');
    } catch (err) {
      log.error({ err }, 'Financial journal projection failed');
    } finally {
      running = false;
    }
  };
  setTimeout(run, 90 * 1000).unref?.();
  setInterval(run, 15 * 60 * 1000).unref?.();
  log.info({ interval_min: 15, initial_delay_s: 90 }, 'Financial journal projection cron scheduled');
}

function startOperationalCrons() {
  // ZG-1: migré de utils/sms (Africa's Talking, désactivé) → services/cash-reminder-service (WhatsApp)
  const { processCashRelaisReminders, processBackorderReminders } = require('../services/cash-reminder-service');
  const { getRuleNumber } = require('../utils/rules');

  startCashRelaisCron({ processCashRelaisReminders, processBackorderReminders, getRuleNumber });
  startBackorderCron({ processBackorderReminders });
  startSnapshotRetentionCron();
  startConversationPhotoRetentionCron();
  startPickupTokenCleanupCron(); // SEC-1 migration 070
  startJwtRevocationCleanupCron(); // N4 migration 072
  startMobileMoneyReconciliationCron(); // migration 169
  startIncidentSlaEscalationCron(); // HUB-000 F3
  startSignalGenerationCron(); // Control Tower / Action Center health feed
  startPublicFxReferenceCron(); // BCE cotations publiques, EUR pivot, refresh 7j/7
  startOutboxWorkerCron(); // HUB-000 F0 — consommateur durable de l'outbox (reçus d'audit)
  startFinancialJournalCron(); // Lot 5 — projection idempotente du journal financier
  startPurchasingCompletionSweepCron(); // H1 — rattrapage des commandes reçues restées ordered
  startPurchasingRetryCron(); // Lot B — relances d'achat bornees
  if (process.env.KOMERCE_ECONOMIC_SELECTION_AUTO_ENABLED === 'true') startEconomicSelectionCron();
}

function startConversationPhotoRetentionCron() {
  let running=false;
  async function run(){
    if(running)return;
    running=true;
    try{
      const db=require('../db');
      const {purgeExpired}=require('../services/conversation-service');
      const count=await db.withTransaction(q=>purgeExpired(q));
      if(count)log.info({count},'Expired conversation photos purged');
    }catch(err){
      log.error({code:err?.code},'Conversation photo retention failed');
    }finally{running=false}
  }
  setTimeout(run,60*1000).unref?.();
  setInterval(run,60*60*1000).unref?.();
}

function startEconomicSelectionCron() {
  const { sweepSkuRailWithdrawals } = require('../services/economic-sku-rail-selection');
  let cursor = null;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const result = await sweepSkuRailWithdrawals({ cursor });
      cursor = result.cursor;
      if (result.recorded) log.info({ recorded: result.recorded }, 'Economic SKU rail withdrawals recorded');
    } catch (err) {
      log.error({ err }, 'Economic selection sweep failed');
    } finally {
      running = false;
    }
  };
  setTimeout(run, 90 * 1000).unref?.();
  setInterval(run, 5 * 60 * 1000).unref?.();
}

// HUB-000 F3 — SLA incident : composition root uniquement.
// Le cron n'interprète aucune vérité métier et ne ferme aucun incident. Il
// déclenche seulement un scanner borné dont l'idempotence/concurrence est
// protégée en DB par incident-escalation.js (FOR UPDATE SKIP LOCKED + marker).
function startIncidentSlaEscalationCron() {
  const INTERVAL_MS = 5 * 60 * 1000;
  const BATCH_LIMIT = 50;
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { scanOverdueIncidents } = require('../services/incident-escalation');
      const result = await scanOverdueIncidents({ limit: BATCH_LIMIT });
      if (result.escalated_count > 0) {
        log.info({ escalated: result.escalated_count }, 'Incident SLA escalation pass done');
      }
      // Signalements sur commande : attentes terminées closes, retards signalés à la Direction.
      await require('../services/order-report-service').sweep(require('../db'));
    } catch (err) {
      log.error({ err }, 'Incident SLA escalation cron failed');
    } finally {
      running = false;
    }
  };

  setTimeout(run, 60 * 1000);
  setInterval(run, INTERVAL_MS);
  log.info({ interval_min: 5, batch_limit: BATCH_LIMIT }, 'Incident SLA escalation cron scheduled');
}

// HUB-000 F0 — Outbox : sans consommateur, les faits physiques (perte, vol, destruction, dommage) publiés par le Hub
// restent en attente et n'ont aucun reçu d'audit. Composition root uniquement : le worker porte sa propre transaction
// (claim SKIP LOCKED, un événement par agrégat, ACK atomique) ; ici on ne fait que le déclencher, par lot borné.
function startOutboxWorkerCron({ intervalMs = 30 * 1000, concurrency = 10 } = {}) {
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { pollOnce } = require('../services/outbox-worker');
      const { pool } = require('../db');
      const results = await pollOnce(pool, { concurrency });
      if (results.length > 0) {
        log.info({ processed: results.length }, 'Outbox worker pass done');
      }
    } catch (err) {
      log.error({ err }, 'Outbox worker cron failed');
    } finally {
      running = false;
    }
  };

  setTimeout(run, 45 * 1000);
  setInterval(run, intervalMs);
  log.info({ interval_s: intervalMs / 1000, concurrency }, 'Outbox worker cron scheduled');
}

// Mobile Money — callback provider non requis pour progresser : toutes les
// 2 minutes, reprend un lot borné de pending après une courte période de grâce.
// Un lock JS empêche le chevauchement sur une même instance ; l'idempotence DB
// + provider rend le mécanisme sûr si plusieurs instances Railway le lancent.
function startMobileMoneyReconciliationCron() {
  const INTERVAL_MS = 2 * 60 * 1000;
  let running = false;

  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { reconcilePendingMobileMoney } = require('../services/mobile-money-reconciliation');
      const result = await reconcilePendingMobileMoney({ limit: 25 });
      if (result.scanned > 0) {
        log.info(result, 'Mobile Money reconciliation pass done');
      }
    } catch (err) {
      // L'indisponibilité temporaire d'un opérateur ne doit jamais faire tomber
      // le runtime ; la tentative reste pending et sera reprise au tour suivant.
      log.error({ err }, 'Mobile Money reconciliation cron failed');
    } finally {
      running = false;
    }
  };

  setTimeout(run, 60 * 1000);
  setInterval(run, INTERVAL_MS);
  log.info({ interval_min: 2, batch_limit: 25 }, 'Mobile Money reconciliation cron scheduled');
}

// D1 FIX — Rétention economic_snapshots : purge les lignes > 90 jours, toutes les 24h.
// Le debounce (P2-6) réduit le flux d'insertion mais ne nettoie pas l'historique.
function startSnapshotRetentionCron() {
  const RETENTION_DAYS = 90;
  const INTERVAL_MS = 24 * 60 * 60 * 1000;

  const run = async () => {
    try {
      const db = require('../db');
      const { rowCount } = await db.query(
        `DELETE FROM economic_snapshots WHERE created_at < NOW() - INTERVAL '${RETENTION_DAYS} days'`
      );
      if (rowCount > 0) {
        log.info({ deleted: rowCount, retention_days: RETENTION_DAYS }, 'economic_snapshots retention purge done');
      }
    } catch (err) {
      log.error({ err }, 'economic_snapshots retention cron failed');
    }
  };

  // Première exécution 5 min après démarrage (pas au boot immédiat)
  setTimeout(run, 5 * 60 * 1000);
  setInterval(run, INTERVAL_MS);

  log.info({ retention_days: RETENTION_DAYS, interval_h: 24 }, 'Snapshot retention cron scheduled');
}

// SEC-1 — Purge des tokens éphémères pickup (migration 070)
// pickup_print_tokens : TTL 2 min / pickup_reveal_codes : TTL 30 min
// Toutes les 5 minutes, supprime les lignes expirées.
function startPickupTokenCleanupCron() {
  const INTERVAL_MS = 5 * 60 * 1000;

  const run = async () => {
    try {
      const db = require('../db');
      const [r1, r2] = await Promise.all([
        db.query('DELETE FROM pickup_print_tokens WHERE expires_at < NOW()'),
        db.query('DELETE FROM pickup_reveal_codes WHERE expires_at < NOW()'),
      ]);
      const deleted = (r1.rowCount || 0) + (r2.rowCount || 0);
      if (deleted > 0) {
        log.info({ deleted }, 'pickup ephemeral tokens purge done');
      }
    } catch (err) {
      log.error({ err }, 'pickup token cleanup failed');
    }
  };

  // Première exécution 5 min après démarrage
  setTimeout(run, 5 * 60 * 1000);
  setInterval(run, INTERVAL_MS);

  log.info({ interval_min: 5 }, 'Pickup token cleanup cron scheduled');
}

// N4 — Purge des tokens JWT révoqués (migration 072)
// Supprime les lignes dont expires_at < NOW() toutes les heures.
// Les tokens expirés naturellement sont ignorés par jwt.verify — la purge évite
// une table qui grossit sans fin pour des tokens qui ne seraient de toute façon
// plus acceptés par l'authentification.
function startJwtRevocationCleanupCron() {
  const INTERVAL_MS = 60 * 60 * 1000; // 1h

  const run = async () => {
    try {
      const db = require('../db');
      const { rowCount } = await db.query(
        'DELETE FROM revoked_tokens WHERE expires_at < NOW()'
      );
      if (rowCount > 0) {
        log.info({ deleted: rowCount }, 'revoked_tokens cleanup done');
      }
    } catch (err) {
      log.error({ err }, 'revoked_tokens cleanup failed');
    }
  };

  // Première exécution 10 min après démarrage
  setTimeout(run, 10 * 60 * 1000);
  setInterval(run, INTERVAL_MS);

  log.info({ interval_h: 1 }, 'JWT revocation cleanup cron scheduled');
}

// H1 (HB-01) : balayage idempotent des commandes `ordered` entièrement reçues (reprise après redémarrage / rejeu).
function startPurchasingCompletionSweepCron({ intervalMs = 10 * 60 * 1000, initialDelayMs = 120 * 1000 } = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { sweepStalledOrders } = require('../services/purchasing-completion-service');
      const swept = await sweepStalledOrders();
      if (swept.ordered || swept.distributed || swept.errors) log.info(swept, 'Purchasing completion sweep');
    } catch (err) {
      log.error({ err }, 'Purchasing completion sweep failed');
    } finally {
      running = false;
    }
  };
  setTimeout(run, initialDelayMs).unref?.();
  setInterval(run, intervalMs).unref?.();
  log.info({ interval_min: intervalMs / 60000 }, 'Purchasing completion sweep cron scheduled');
}

// Lot B — relances bornees des achats en echec (1/5/15 min puis horaire, echeance calee sur l'expedition).
// Demarre via startOperationalCrons : desactive par KOMERCE_DISABLE_CRONS=true. Passage toutes les 5 min.
function startPurchasingRetryCron({ intervalMs = 5 * 60 * 1000, initialDelayMs = 150 * 1000 } = {}) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { runDueRetries } = require('../services/purchasing-retry-service');
      const res = await runDueRetries();
      if (res.stopped || res.blocked || res.retried || res.errors) log.info(res, 'Purchasing retry pass');
    } catch (err) {
      log.error({ err }, 'Purchasing retry pass failed');
    } finally {
      running = false;
    }
  };
  setTimeout(run, initialDelayMs).unref?.();
  setInterval(run, intervalMs).unref?.();
  log.info({ interval_min: intervalMs / 60000 }, 'Purchasing retry cron scheduled');
}

// V4.1 — Machine d'état panier partagé.
module.exports = {
  startPurchasingCompletionSweepCron,
  startPurchasingRetryCron,
  startOperationalCrons,
  startPublicFxReferenceCron,
  startCashRelaisCron,
  startBackorderCron,
  startIncidentSlaEscalationCron,
  startSignalGenerationCron,
  startOutboxWorkerCron,
  startFinancialJournalCron,
  startMobileMoneyReconciliationCron,
  startSnapshotRetentionCron,
  startPickupTokenCleanupCron,
  startJwtRevocationCleanupCron,
};
