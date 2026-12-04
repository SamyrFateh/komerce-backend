/**
 * @komerce-arch
 * @role          economic-engine-finance
 * @domain        economic-engine
 * @layer         route
 * @criticality   high
 * @inputs        runtime_context, request_or_service_payload
 * @outputs       response_or_domain_result, side_effects
 * @depends       db.js, middleware/auth.js, services/*
 * @used-by       bootstrap/api-routes.js
 * @db-read       exchange_rates, markets, orders, relais, users
 * @db-write      none
 * @db-txn        resolve_before_behavior_change
 * @doctrine      resolve_before_behavior_change
 * @impact-areas  economic-engine
 * @version       2026-06
 */

/**
 * KOMERCE — Comptabilité & Export Finance v2.0 (nettoyé)
 *
 * ⚠️  GET /summary déplacé vers /api/dashboard/finance (v11.0)
 *
 * GET /api/finance/export          → export CSV transactions du mois (query: month, year)
 * GET /api/finance/stripe-proofs   → liste PaymentIntents Stripe confirmés (query: month, year)
 * GET /api/finance/report          → rapport PDF mensuel synthèse
 *
 * Toutes les routes sont protégées : admin uniquement.
 */

'use strict';

const express    = require('express');
const router     = express.Router();
const stripe     = require('stripe')(process.env.STRIPE_SECRET_KEY);
const db         = require('../db');
const PDFDocument = require('pdfkit');
const { authenticate, requireRole } = require('../middleware/auth');
const { getRates } = require('../utils/rates');

const adminOnly = [authenticate, requireRole(['admin'])];

// ── Helpers ───────────────────────────────────────────────────────────────────

function sanitizePeriod(month, year) {
  const now   = new Date();
  const m     = Math.max(1, Math.min(12, parseInt(month) || (now.getMonth() + 1)));
  const y     = Math.max(2024, Math.min(2099, parseInt(year) || now.getFullYear()));
  const debut = new Date(y, m - 1, 1);
  const fin   = new Date(y, m, 1);
  return { m, y, debut, fin, label: `${String(m).padStart(2, '0')}-${y}` };
}

function csvEscape(val, numeric = false) {
  let s = String(val ?? '');
  if (!(numeric && /^-?\d+(?:\.\d+)?$/.test(s)) &&
      (/^[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]*[=+\-@＝＋－＠]/u.test(s) || /^[\t\r\n]/.test(s))) s="'"+s;
  return '"'+s.replace(/"/g,'""')+'"';
}

function csvRow(...cols) {
  return cols.map((v,i)=>csvEscape(v,[5,6,7,8,9,14,15].includes(i))).join(',') + '\r\n';
}

// V43 explicitly requests the historical group-wide commercial reports.
// An omitted scope retains the legacy contract; a market filter is never ignored.
function commercialExportPeriod(query){
  if(Object.hasOwn(query,'market')||Object.hasOwn(query,'market_id')||Object.hasOwn(query,'marketId')||
     (query.scope!==undefined&&query.scope!=='global'))return null;
  if(query.scope===undefined)return {...sanitizePeriod(query.month,query.year),explicitGlobal:false};
  if(typeof query.month!=='string'||!/^(?:[1-9]|1[0-2])$/.test(query.month)||
    typeof query.year!=='string'||!/^20(?:2[4-9]|[3-9][0-9])$/.test(query.year))return null;
  const p=sanitizePeriod(query.month,query.year);
  return {...p,debut:new Date(Date.UTC(p.y,p.m-1,1)),fin:new Date(Date.UTC(p.y,p.m,1)),explicitGlobal:true,label:'groupe-'+p.label};
}

// ── GET /api/finance/summary → DÉPLACÉ vers /api/dashboard/finance ────────────
router.get('/summary', ...adminOnly, (req, res) => {
  res.status(301).json({
    error: 'Endpoint déplacé',
    redirect: '/api/dashboard/finance',
    message: 'Utilisez GET /api/dashboard/finance?period=30 à la place',
  });
});


// ── GET /api/finance/export ───────────────────────────────────────────────────
// Export CSV de toutes les transactions du mois avec taux de change figés.
// Query params : ?month=3&year=2026

router.get('/export', ...adminOnly, async (req, res, next) => {
  try {
    const period=commercialExportPeriod(req.query);
    if(!period)return res.status(400).json({error:'invalid_export_scope_or_period'});
    const {debut,fin,label,explicitGlobal}=period;
    res.set('Cache-Control','private, no-store');

    const { rows } = await db.query(`
      SELECT
        o.reference,
        o.created_at,
        o.status,
        o.payment_mode,
        o.payment_status,
        o.total_kmf,
        o.total_eur,
        o.cost_real_kmf,
        o.cost_estimated_kmf,
        o.margin_real_pct,
        o.order_occasion,
        u.full_name   AS client_name,
        u.phone       AS client_phone,
        r.name        AS relais_name,
        -- Taux figé à la commande : montant KMF d'origine / montant EUR encaissé (fx_snapshot, migration 315).
        -- Plus de jointure sur exchange_rates (journal en lecture seule, non alimenté) ; AED non figé par commande.
        ROUND(o.total_kmf::numeric / NULLIF(o.total_eur::numeric, 0), 6) AS taux_eur_kmf,
        NULL::numeric AS taux_aed_kmf
      FROM orders o
      LEFT JOIN users         u  ON u.id  = o.user_id
      LEFT JOIN relais        r  ON r.id  = o.relais_id
      WHERE o.created_at >= $1
        AND o.created_at <  $2
        AND o.status != 'cancelled'
        ${explicitGlobal?'AND o.simulation_scope IS NULL':''}
      ORDER BY o.created_at ASC, o.id ASC
    `, [debut, fin]);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="komerce-export-${label}.csv"`);

    // BOM UTF-8 pour Excel
    res.write('\uFEFF');

    // En-têtes
    res.write(csvRow(
      'Référence', 'Date', 'Statut', 'Mode paiement', 'Statut paiement',
      'Total KMF', 'Total EUR', 'Coût réel KMF', 'Coût estimé KMF',
      'Marge réelle %', 'Occasion', 'Client', 'Téléphone', 'Relais',
      'Taux EUR/KMF', 'Taux AED/KMF'
    ));

    for (const o of rows) {
      res.write(csvRow(
        o.reference,
        new Date(o.created_at).toLocaleDateString('fr-FR'),
        o.status,
        o.payment_mode,
        o.payment_status,
        o.total_kmf,
        o.total_eur,
        o.cost_real_kmf   ?? '',
        o.cost_estimated_kmf ?? '',
        o.margin_real_pct ?? '',
        o.order_occasion  ?? '',
        o.client_name     ?? '',
        o.client_phone    ?? '',
        o.relais_name     ?? '',
        o.taux_eur_kmf    ?? '',
        o.taux_aed_kmf    ?? ''
      ));
    }

    res.end();

  } catch(err) { next(err); }
});

// ── GET /api/finance/stripe-proofs ───────────────────────────────────────────
// Retourne la liste des PaymentIntents Stripe confirmés sur le mois.
// Inclut le rapprochement avec la commande Komerce correspondante.
// Query params : ?month=3&year=2026&page=1&limit=25 (maximum 50)

router.get('/stripe-proofs', ...adminOnly, async (req, res, next) => {
  try {
    const scoped = req.query.market !== undefined;
    if (Object.hasOwn(req.query, 'market_id') || Object.hasOwn(req.query, 'marketId')) return res.status(400).json({error:'client_market_id_forbidden'});
    if(scoped && (typeof req.query.market !== 'string' || !/^[A-Z]{2}$/.test(req.query.market) ||
      typeof req.query.month!=='string'||!/^(?:[1-9]|1[0-2])$/.test(req.query.month)||
      typeof req.query.year!=='string'||!/^20(?:2[4-9]|[3-9][0-9])$/.test(req.query.year))) return res.status(400).json({error:'invalid_market_or_period'});
    const period = sanitizePeriod(req.query.month, req.query.year);
    const {m,y}=period;
    const debut=scoped?new Date(Date.UTC(y,m-1,1)):period.debut;
    const fin=scoped?new Date(Date.UTC(y,m,1)):period.fin;
    res.set('Cache-Control','private, no-store');

    // Pagination bornée avant tout accès au PSP, y compris sans query params.
    const positiveInteger = (value, fallback) => {
      if (value === undefined) return fallback;
      if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
      const n = Number(value);
      return Number.isSafeInteger(n) && n > 0 ? n : null;
    };
    const page = positiveInteger(req.query.page, 1);
    const requestedLimit = positiveInteger(req.query.limit, 25);
    if (page === null || page > 1000000 || requestedLimit === null) {
      return res.status(400).json({ error: 'invalid_pagination' });
    }
    const limit = Math.min(requestedLimit, 50);
    const offset = (page - 1) * limit;

    let market=null;
    if(scoped){
      const {rows}=await db.query('SELECT id, code FROM markets WHERE code=$1 AND is_active=TRUE LIMIT 1',[req.query.market]);
      if(rows.length!==1)return res.status(404).json({error:'market_not_found'});
      market=rows[0];
    }
    const marketFilter=market?' AND o.market_id = $3 AND o.simulation_scope IS NULL':'';
    const params=market?[debut,fin,market.id]:[debut,fin];
    const scope=market?{market:market.code,period_basis:'order_created_at_utc',amount_basis:'stored_order_amounts'}:{};
    // Totaux du mois calculés en SQL, indépendants de la page enrichie.
    const { rows: [totals] } = await db.query(`
      SELECT COUNT(*) AS total_count, COALESCE(SUM(o.total_eur), 0) AS total_eur${market?', COALESCE(SUM(o.total_kmf), 0) AS total_kmf':''}
      FROM orders o
      WHERE o.payment_mode = 'stripe_eur'
        AND o.payment_status = 'paid'
        AND o.created_at >= $1
        AND o.created_at < $2${marketFilter}
    `, params);
    const totalCount = Number(totals.total_count);
    const totalEur = Number(totals.total_eur);
    const pagination = { page, limit, total_count: totalCount, total_pages: Math.ceil(totalCount / limit) };
    if (totalCount === 0) {
      return res.json({ ...scope, month: m, year: y, count: 0, total_eur: 0, total_kmf: 0, ...pagination, transactions: [] });
    }

    // Récupérer uniquement les commandes de la page courante.
    const { rows: orders } = await db.query(`
      SELECT
        o.reference,
        o.stripe_payment_id,
        o.total_eur,
        o.total_kmf,
        o.created_at${market?'':', u.full_name AS client_name, u.email AS client_email'}
      FROM orders o
      ${market?'':'LEFT JOIN users u ON u.id = o.user_id'}
      WHERE o.payment_mode    = 'stripe_eur'
        AND o.payment_status  = 'paid'
        AND o.created_at     >= $1
        AND o.created_at      < $2${marketFilter}
      ORDER BY o.created_at DESC, o.id DESC
      LIMIT $${params.length+1} OFFSET $${params.length+2}
    `, [...params, limit, offset]);

    // Enrichir avec les détails Stripe si la clé est configurée
    const transactions = [];
    for (const order of orders) {
      const tx = {
        komerce_reference:  order.reference,
        stripe_payment_id:  order.stripe_payment_id,
        amount_eur:         parseFloat(order.total_eur),
        // parseFloat, pas parseInt : orders.total_kmf est numeric(14,2)
        // depuis la migration 213 (chantier currency debt). parseInt
        // tronquait les centimes dans cet export de rapprochement comptable
        // Stripe — séquelle de l'époque où la colonne était integer.
        amount_kmf:         parseFloat(order.total_kmf),
        created_at:         order.created_at,
        client_name:        order.client_name,
        client_email:       order.client_email,
        stripe_dashboard_url: order.stripe_payment_id
          ? `https://dashboard.stripe.com/payments/${order.stripe_payment_id}`
          : null,
      };

      // Récupérer les détails Stripe si possible
      if (order.stripe_payment_id && process.env.STRIPE_SECRET_KEY) {
        try {
          const intent = await stripe.paymentIntents.retrieve(order.stripe_payment_id);
          tx.stripe_status        = intent.status;
          tx.stripe_amount_eur    = market && intent.currency!=='eur'?null:intent.amount / 100;
          if(market && intent.currency!=='eur')tx.stripe_error='PSP_CURRENCY_MISMATCH';
          tx.stripe_created       = new Date(intent.created * 1000).toISOString();
          if(!market){
            tx.stripe_receipt_email = intent.receipt_email;
            tx.stripe_last4 = intent.payment_method ? (await stripe.paymentMethods.retrieve(intent.payment_method))?.card?.last4 : null;
          }
        } catch (stripeErr) {
          tx.stripe_error = market?'PSP_READ_FAILED':stripeErr.message;
        }
      }

      if(market){
        const {komerce_reference,amount_eur,amount_kmf,created_at,stripe_status,stripe_amount_eur,stripe_error}=tx;
        transactions.push({komerce_reference,amount_eur,amount_kmf,created_at,stripe_status:stripe_status??null,stripe_amount_eur:stripe_amount_eur??null,stripe_error:stripe_error??null});
      }else transactions.push(tx);
    }

    const totalKmf = market?Number(totals.total_kmf):Math.round(totalEur * (await getRates()).eur_kmf);

    res.json({
      ...scope,
      month:        m,
      year:         y,
      count:        transactions.length,
      total_eur:    parseFloat(totalEur.toFixed(2)),
      total_kmf:    totalKmf,
      ...pagination,
      transactions,
    });

  } catch(err) { next(err); }
});

// ── GET /api/finance/report ───────────────────────────────────────────────────
// Rapport PDF mensuel : synthèse CA, marges, flux devises.
// Query params : ?month=3&year=2026

router.get('/report', ...adminOnly, async (req, res, next) => {
  try {
    const period=commercialExportPeriod(req.query);
    if(!period)return res.status(400).json({error:'invalid_export_scope_or_period'});
    const {debut,fin,label,explicitGlobal}=period;
    const rates = explicitGlobal?null:await getRates();
    res.set('Cache-Control','private, no-store');

    // Données agrégées du mois
    const { rows: [kpi] } = await db.query(`
      SELECT
        COUNT(*)                                                        AS nb_commandes,
        COUNT(*) FILTER (WHERE payment_mode = 'cash_relais')           AS nb_cash,
        COUNT(*) FILTER (WHERE payment_mode = 'stripe_eur')            AS nb_stripe,
        COALESCE(SUM(total_kmf) FILTER (WHERE status != 'cancelled'), 0)  AS ca_kmf,
        COALESCE(SUM(total_eur) FILTER (WHERE status != 'cancelled'), 0)  AS ca_eur,
        COALESCE(SUM(total_kmf) FILTER (
          WHERE payment_mode = 'cash_relais' AND status != 'cancelled'), 0) AS ca_cash_kmf,
        COALESCE(SUM(total_eur) FILTER (
          WHERE payment_mode = 'stripe_eur' AND status != 'cancelled'), 0)  AS ca_stripe_eur,
        COALESCE(SUM(cost_real_kmf) FILTER (
          WHERE cost_real_kmf IS NOT NULL AND status != 'cancelled'), 0)     AS couts_reels_kmf,
        COALESCE(AVG(margin_real_pct) FILTER (
          WHERE margin_real_pct IS NOT NULL), 0)                         AS marge_moy_pct,
        COUNT(*) FILTER (WHERE status = 'cancelled')                   AS nb_annulations,
        COUNT(*) FILTER (WHERE status = 'collected')                   AS nb_livrees
      FROM orders
      WHERE created_at >= $1 AND created_at < $2
      ${explicitGlobal?'AND simulation_scope IS NULL':''}
    `, [debut, fin]);

    const moisLabel = debut.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', ...(explicitGlobal?{timeZone:'UTC'}:{}) });
    const marge_kmf = parseFloat(kpi.ca_kmf) - parseFloat(kpi.couts_reels_kmf);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="komerce-rapport-${label}.pdf"`);

    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    doc.pipe(res);

    const bleu = '#1a3a5c';
    const or   = '#e8a020';
    const vert = '#16a34a';

    // ── En-tête ───────────────────────────────────────────────────────────────
    doc.rect(0, 0, doc.page.width, 80).fill(bleu);
    doc.fillColor('white')
      .fontSize(22).font('Helvetica-Bold')
      .text('KOMERCE', 50, 22)
      .fontSize(11).font('Helvetica')
      .text(`${explicitGlobal?'Synthèse commerciale groupe':'Rapport financier'} — ${moisLabel}`, 50, 50);
    doc.fillColor(or).circle(doc.page.width - 60, 40, 22).fill();
    doc.fillColor('white').fontSize(9).font('Helvetica-Bold')
      .text('KMF', doc.page.width - 72, 36);

    doc.moveDown(4);
    if(explicitGlobal)doc.fillColor('#333').fontSize(9).text('Tous marchés · commandes créées durant le mois UTC · hors simulation. Indicateurs historiques des commandes, pas une clôture ni un résultat ECO. Coûts renseignés uniquement.');

    // ── KPIs principaux ───────────────────────────────────────────────────────
    doc.fillColor(bleu).fontSize(13).font('Helvetica-Bold').text('Synthèse du mois', 50);
    doc.moveDown(0.4);

    const kpiData = [
      ['Commandes', kpi.nb_commandes],
      ['Livrées', kpi.nb_livrees],
      ['Annulations', kpi.nb_annulations],
      ['CA total', `${parseInt(kpi.ca_kmf).toLocaleString('fr')} KMF`],
      ['dont Espèces', `${parseInt(kpi.ca_cash_kmf).toLocaleString('fr')} KMF`],
      ['dont Stripe', `${parseFloat(kpi.ca_stripe_eur).toFixed(0)} EUR`],
      ['Coûts réels', `${parseInt(kpi.couts_reels_kmf).toLocaleString('fr')} KMF`],
      ['CA - coûts renseignés', `${marge_kmf > 0 ? '+' : ''}${Math.round(marge_kmf).toLocaleString('fr')} KMF`],
      ['Marge moy. %', `${parseFloat(kpi.marge_moy_pct).toFixed(1)}%`],
    ];

    doc.font('Helvetica').fontSize(9).fillColor('#333');
    const colW = 240;
    let x = 50, yy = doc.y;

    kpiData.forEach(([label, val], i) => {
      if (i > 0 && i % 2 === 0) { x = 50; yy += 22; }
      else if (i > 0) x = 50 + colW;
      doc.rect(x, yy, colW - 10, 18).fillAndStroke('#f8fafc', '#e2e8f0');
      doc.fillColor('#666').text(label, x + 8, yy + 4, { width: 100 });
      doc.fillColor(bleu).font('Helvetica-Bold')
        .text(String(val), x + 110, yy + 4, { width: 120, align: 'right' });
      doc.font('Helvetica');
    });

    doc.y = yy + 30;
    doc.moveDown();

    // ── Taux de change ────────────────────────────────────────────────────────
    if(explicitGlobal){
      doc.fillColor('#333').font('Helvetica').fontSize(9).text('Montants historiques des commandes. Aucun taux courant appliqué ; consulter ECO et le journal pour les preuves économiques et financières.');
    }else{
      doc.fillColor(bleu).fontSize(13).font('Helvetica-Bold').text('Taux indicatifs courants (non appliqués aux montants historiques)');
      doc.moveDown(0.4);
      doc.font('Helvetica').fontSize(9).fillColor('#333');
      doc.text(`1 EUR = ${rates.eur_kmf} KMF  ·  1 AED = ${rates.toJSON().aed_kmf ?? 'n/d (aucune observation approuvée)'} KMF`, { indent: 10 });
    }
    doc.moveDown();

    // ── Pied de page ──────────────────────────────────────────────────────────
    doc.moveDown(3);
    doc.moveTo(50, doc.y).lineTo(doc.page.width - 50, doc.y).strokeColor('#e2e8f0').stroke();
    doc.moveDown(0.5);
    doc.fillColor('#aaa').fontSize(7).font('Helvetica')
      .text(
        `Généré le ${new Date().toLocaleDateString('fr-FR')} · Komerce · Document confidentiel`,
        { align: 'center' }
      );

    doc.end();

  } catch(err) { next(err); }
});

module.exports = router;
