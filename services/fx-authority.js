/**
 * @komerce-arch
 * @role          fx-authority
 * @domain        market
 * @layer         service
 * @criticality   critical
 * @inputs        amount, from_currency, to_currency, at, client
 * @outputs       converted_amount, legs, rounding
 * @depends       db, services/fx-chain-service.js
 * @used-by       utils/currency.js, services/market-transport-sale-rates.js
 * @db-read       currency_parities, fx_pegs, fx_rate_observations, fx_public_reference_quotes, markets, orders
 * @db-write      none
 * @db-txn        none
 * @doctrine      eur_is_the_pivot, single_conversion_authority, fail_closed, no_float_arithmetic, single_rounding
 * @impact-areas  pricing, transport, orders, payments, finance
 * @version       2026-10
 *
 * UNIQUE autorité de conversion de Komerce. EUR est le pivot : toute conversion X→Y vaut
 *   montant × U(Y) / U(X), où U(c) = unités de c pour 1 EUR, produit de jambes sourcées :
 *     EUR            : 1 (identité)
 *     KMF, XAF       : currency_parities (parité fixe, ancrage garanti)
 *     USD            : fixing officiel EUR/USD BCE daté ; observation manuelle validée conservée en second recours
 *     DJF, AED       : EUR/USD officiel × peg USD→devise daté (fx_pegs)
 *     CNY            : cotation flottante publique EUR/CNY (même pivot EUR, sans faux peg dollar)
 *     toute autre    : refus typé tant que non autorisée (les cours BCE restent collectés et audités)
 * Calcul en rationnel exact (BigInt), UN SEUL arrondi half-even au minor_unit ISO de la devise cible.
 * Chaque conversion retourne les jambes (id, paire, taux, source) à figer dans le snapshot de transaction.
 * `at` absent = heure de la base (jamais l'horloge du process).
 */
'use strict';

const db = require('../db');
const fxChain = require('./fx-chain-service');

// ISO 4217. Une devise absente ici est refusée.
const MINOR_UNITS = Object.freeze({ EUR: 2, USD: 2, AED: 2, CNY: 2, KMF: 0, XAF: 0, DJF: 0 });
const FIXED_PARITY_CURRENCIES = Object.freeze(['KMF', 'XAF']);
const PEGGED_CURRENCIES = Object.freeze(['DJF', 'AED']);

class FxError extends Error {
  constructor(message, code, statusCode) {
    super(message);
    this.name = 'FxError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

// ── Décimal exact ────────────────────────────────────────────────────────────
function parseDecimal(value, label = 'montant') {
  const s = typeof value === 'bigint' ? value.toString() : String(value).trim();
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new FxError(`${label} invalide : « ${s} »`, 'fx_amount_invalid', 422);
  const frac = m[3] || '';
  const n = BigInt(m[2] + frac) * (m[1] === '-' ? -1n : 1n);
  return { n, d: 10n ** BigInt(frac.length) };
}

function roundHalfEven(num, den, minor) {
  const scale = 10n ** BigInt(minor);
  let n = num * scale;
  let d = den;
  if (d < 0n) { n = -n; d = -d; }
  const neg = n < 0n;
  if (neg) n = -n;
  let q = n / d;
  const r2 = (n % d) * 2n;
  if (r2 > d || (r2 === d && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

function formatScaled(q, minor) {
  const neg = q < 0n;
  let s = (neg ? -q : q).toString();
  if (minor > 0) {
    s = s.padStart(minor + 1, '0');
    s = `${s.slice(0, -minor)}.${s.slice(-minor)}`;
  }
  return (neg ? '-' : '') + s;
}

// ── Jambes ───────────────────────────────────────────────────────────────────
function assertSupported(ccy) {
  if (!Object.prototype.hasOwnProperty.call(MINOR_UNITS, ccy)) {
    throw new FxError(`Devise inconnue, aucune parité gouvernée : ${ccy}`, 'fx_currency_unsupported', 422);
  }
}

async function fixedParityLeg(ccy, client) {
  const { rows: [row] } = await client.query(
    'SELECT eur_rate::text AS rate, updated_at FROM currency_parities WHERE currency = $1', [ccy]);
  if (!row) throw new FxError(`Aucune parité fixe enregistrée pour ${ccy} : conversion refusée`, 'fx_rate_unavailable', 503);
  return { kind: 'parity', id: `${ccy}@${row.updated_at ? new Date(row.updated_at).toISOString() : 'unversioned'}`, pair: `EUR/${ccy}`,
    rate: row.rate, source: 'currency_parities' };
}

// Unités de `ccy` pour 1 EUR sous forme de jambes (le produit des taux = U(ccy)).
async function legsPerEur(ccy, ctx) {
  assertSupported(ccy);
  if (ccy === 'EUR') return [];
  if (FIXED_PARITY_CURRENCIES.includes(ccy)) return [await fixedParityLeg(ccy, ctx.client)];
  if (ccy === 'CNY') return [await ctx.publishedQuote(ccy)];
  if (ccy === 'USD' || PEGGED_CURRENCIES.includes(ccy)) {
    const legs = [await ctx.observation()];
    if (ccy !== 'USD') legs.push(await ctx.peg(ccy));
    return legs;
  }
  throw new FxError(`Aucune source de taux gouvernée pour ${ccy} : conversion refusée`, 'fx_currency_unsupported', 422);
}

function makeContext({ at, maxAgeDays, client }) {
  const memo = new Map();
  const once = (k, fn) => { if (!memo.has(k)) memo.set(k, fn()); return memo.get(k); };
  return {
    client,
    observation: () => once('obs', async () => {
      const o = await fxChain.resolveObservation({ at, maxAgeDays, client });
      return { kind: 'observation', id: o.id, pair: 'EUR/USD', rate: o.rate_text, as_of: o.as_of, source: o.source_label };
    }),
    publishedQuote: (quote) => once(`published:${quote}`, async () => {
      const o = await fxChain.resolvePublishedQuote({ quote, at, maxAgeDays, client });
      return { kind: 'observation', id: o.id, pair: `EUR/${quote}`, rate: o.rate_text, as_of: o.as_of, source: o.source_label };
    }),
    peg: (quote) => once(`peg:${quote}`, async () => {
      const p = await fxChain.resolvePeg({ quote, at, client });
      return { kind: 'peg', id: p.id, pair: `USD/${quote}`, rate: p.rate_text, valid_from: p.valid_from, source: p.source_label };
    }),
  };
}

function product(legs) {
  return legs.reduce((acc, leg) => {
    const r = parseDecimal(leg.rate, `taux ${leg.pair}`);
    if (r.n <= 0n) throw new FxError(`Taux ${leg.pair} non positif`, 'fx_rate_unavailable', 503);
    return { n: acc.n * r.n, d: acc.d * r.d };
  }, { n: 1n, d: 1n });
}

/**
 * Convertit `amount` de `from` vers `to` via le pivot EUR.
 * @param {object} p
 * @param {string|number} p.amount  montant décimal exact (chaîne recommandée) ; refus si non numérique
 * @param {string} p.from @param {string} p.to
 * @param {boolean} [p.round=true] false = pleine précision (12 décimales, projection de compatibilité)
 * @returns {{amount:number, amount_text:string, from, to, pivot:'EUR', legs:object[], rounding:object}}
 */
async function convertMany({ amounts, from, to, at = null, client = db, maxAgeDays = fxChain.DEFAULT_MAX_AGE_DAYS, round = true }) {
  const f = String(from || '').trim().toUpperCase();
  const t = String(to || '').trim().toUpperCase();
  assertSupported(f);
  assertSupported(t);
  if(!Array.isArray(amounts))throw new FxError('Liste de montants invalide','fx_amount_invalid',422);
  const values=amounts.map(amount=>parseDecimal(amount));
  if(!values.length)return [];
  const minor = round ? MINOR_UNITS[t] : 12;
  let legsFrom = [];
  let legsTo = [];
  if (f !== t) {
    const ctx = makeContext({ at, maxAgeDays, client });
    legsFrom = await legsPerEur(f, ctx);
    legsTo = await legsPerEur(t, ctx);
  }
  const uFrom = product(legsFrom);
  const uTo = product(legsTo);
  const legs=[...legsFrom.map(l=>({...l,side:'from'})),...legsTo.map(l=>({...l,side:'to'}))];
  return values.map(a=>{
    const num=a.n*uTo.n*uFrom.d;
    const den=a.d*uTo.d*uFrom.n;
    const text=formatScaled(roundHalfEven(num,den,minor),minor);
    return {amount:Number(text),amount_text:text,from:f,to:t,pivot:'EUR',
      legs:legs.map(l=>({...l})),rounding:{mode:'half_even',minor_unit:minor,currency:t}};
  });
}

async function convert({amount,...options}){
  const [result]=await convertMany({...options,amounts:[amount]});
  return result;
}

/**
 * Prorata exact : amount × numerator / denominator, arrondi half-even à `minor` décimales (un seul arrondi).
 * Sert aux remboursements : part d'un montant déjà converti et encaissé, SANS nouvelle conversion de devise.
 */
function prorate(amount, numerator, denominator, minor) {
  const a = parseDecimal(amount);
  const n = parseDecimal(numerator, 'numérateur');
  const d = parseDecimal(denominator, 'dénominateur');
  if (d.n <= 0n) throw new FxError('Dénominateur de prorata non positif', 'fx_amount_invalid', 422);
  const q = roundHalfEven(a.n * n.n * d.d, a.d * n.d * d.n, minor);
  return Number(formatScaled(q, minor));
}

/** Unités de `ccy` pour 1 EUR (nombre, compatibilité getCurrencyParity) — parités fixes uniquement. */
async function fixedUnitsPerEur(ccy, client = db) {
  const c = String(ccy || '').trim().toUpperCase();
  assertSupported(c);
  if (c === 'EUR') return 1;
  if (!FIXED_PARITY_CURRENCIES.includes(c)) {
    throw new FxError(`${c} : devise sans parité fixe (flottante ou à peg) — utiliser convert()`, 'fx_currency_unsupported', 422);
  }
  return Number((await fixedParityLeg(c, client)).rate);
}

/**
 * Correspondance « montant KMF -> montant dans la monnaie du marché » pour l'affichage (XAF au CM/CG).
 * Les faits restent en KMF ; null aux Comores. Conversion impossible : table vide, l'écran affiche « — ».
 */
async function localAmountProjection(client, marketCode, payload) {
  const code = String(marketCode || '').toUpperCase();
  const currency = (await client.query('SELECT currency FROM markets WHERE code = $1', [code]))?.rows?.[0]?.currency;
  if (!currency || currency === 'KMF') return null;
  const values = new Set();
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === 'object') visit(value);
      else if (key.endsWith('_kmf') && value !== null && value !== '' && Number.isFinite(Number(value))) values.add(String(value));
    }
  })(payload);
  const list = [...values];
  try {
    const [unit] = await convertMany({ client, amounts: ['1000000'], from: currency, to: 'KMF' });
    const converted = await convertMany({ client, amounts: list, from: 'KMF', to: currency });
    return { currency, kmf_per_unit: Number(unit.amount_text) / 1000000, amounts: Object.fromEntries(list.map((value, i) => [value, converted[i].amount_text])) };
  } catch (error) {
    if (!(error instanceof FxError)) throw error;
    return { currency, amounts: {} };
  }
}

/** Même réponse, accompagnée de sa projection locale quand le marché n'est pas en KMF. */
async function withLocalAmounts(client, marketCode, payload) {
  const projection = await localAmountProjection(client, marketCode, payload);
  return projection ? { ...payload, local_currency_projection: projection } : payload;
}

/**
 * Libellés des messages et documents : montant KMF (base technique) écrit dans la devise du marché
 * de la commande ou du marché donné. Ne lève jamais (un message ne doit pas échouer pour cela) ;
 * sans marché connu, le montant reste en KMF (commandes historiques des Comores).
 */
async function marketMoney(client, { orderId = null, marketId = null } = {}, amounts = []) {
  const ledger = value => `${Number(value || 0).toLocaleString('fr-FR')} KMF`;
  try {
    if (!orderId && !marketId) return ledger;
    const result = orderId
      ? await client.query('SELECT m.currency FROM orders o JOIN markets m ON m.id = o.market_id WHERE o.id = $1', [orderId])
      : await client.query('SELECT currency FROM markets WHERE id = $1', [marketId]);
    const currency = result?.rows?.[0]?.currency;
    if (!currency || currency === 'KMF') return ledger;
    const list = [...new Set(amounts.map(value => String(Number(value || 0))))];
    const converted = await convertMany({ client, amounts: list, from: 'KMF', to: currency });
    const local = new Map(list.map((value, i) => [value, `${Number(converted[i].amount_text).toLocaleString('fr-FR')} ${currency}`]));
    return value => local.get(String(Number(value || 0))) || ledger(value);
  } catch (_) {
    return ledger;
  }
}

module.exports = { marketMoney, localAmountProjection, withLocalAmounts, convert, convertMany, prorate, fixedUnitsPerEur, FxError, MINOR_UNITS, roundHalfEven, parseDecimal };
