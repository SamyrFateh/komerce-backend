/**
 * Environnement `E` du rendu ECO extrait de la référence (eco-reference.js) : LECTURES PURES de l'état de l'adaptateur V13 (eco-adapter.js).
 * Chaque lecteur remplace, au même point d'appel, une fonction de calcul de la maquette (profit, totals, allocationLedger, shipStats, ...).
 * Aucun calcul de coût, de marge, de FX ou de consolidation : renommage, sélection et mise en forme des montants déjà projetés par le serveur.
 * Un champ sans lecteur serveur vaut null et s'affiche « Non disponible » (jamais zéro, jamais « conforme »). Seule exception de présentation,
 * nommée : la largeur des barres de budget (rapport d'affichage de deux montants serveur ; aucun pourcentage n'est fourni par le serveur).
 */
(function (root) {
  'use strict';
  const NP = '<span class="muted" data-projection="non-projete">Non disponible</span>';
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /** Montant projeté par le serveur, avec sa devise d'affichage (valueOf : les comparaisons d'affichage du rendu restent valides). */
  class Amt { constructor(v, cur, note) { this.v = v; this.cur = cur; this.note = note; } valueOf() { return this.v; } toString() { return String(this.v); } }
  const amt = (v, cur, note) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? new Amt(n, cur || 'EUR', note) : null; };
  const numFmt = (v, d) => { const n = Number(v); return Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: d }).format(n) : null; };
  const cash = a => { try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: a.cur, maximumFractionDigits: a.cur === 'EUR' ? 2 : 0 }).format(a.v); } catch (e) { return numFmt(a.v, 2) + ' ' + a.cur; } };
  const money = a => (a == null ? NP : esc(cash(a instanceof Amt ? a : new Amt(Number(a), 'EUR'))) + (a.note ? ' <span class="muted">· ' + esc(a.note) + '</span>' : ''));
  const RAIL = { SEA_STANDARD: 'Maritime', AIR_STANDARD: 'Aérien' };
  const RAILS = ['Tous', 'Maritime', 'Aérien'];
  /** Montant d'activité converti par le serveur (adaptateur : { kmf, shown }) ; taux indisponible = KMF + mention. */
  const conv = (c, cur) => (!c ? null : c.shown != null ? amt(c.shown, cur) : amt(c.kmf, 'KMF', 'taux indisponible'));

  function make(s, tab, ui) {
    const centers = s.centers || [], scopes = s.scopes || [];
    const r = s.result, a = s.activity, cur = r && r.currency, billing = s.billing || {};
    const st = ui || {};
    st.scope = s.scope; st.period = String(s.period).slice(0, 7); st.shipment = st.ship || null; st.message = ''; st.rail = st.rail || 'Tous'; st.range = st.range || 'mois'; st.ruleCenter = st.ruleCenter || 'LOG';
    st.tab = s.scope !== 'GROUP' && tab === 'Activité du Hub' ? 'Activité' : tab;
    const coefValue = a && a.coefficient && a.coefficient.value != null ? Number(a.coefficient.value) : null;
    const ships = a ? (a.shipments || []).map(x => ({ ref: x.reference, scope: s.scope, rail: RAIL[x.rail] || x.rail || '—', kg: nz(x.weightKg), volume: null, n: nz(x.received), boxes: nz(x.boxes), purchase: conv(x.purchase, cur), transport: conv(x.transport, cur) })) : [];
    const serverPost = name => { for (const c of centers) for (const p of c.posts || []) if (p.label === name) return p; return null; };
    const nonePost = { budget: null, commit: null, actual: null, available: null };
    const xafHtml = code => { const x = billing[code] && billing[code].xaf; return x == null || numFmt(x, 0) == null ? NP : esc(numFmt(x, 0)) + ' XAF'; };
    const E = {
      NP, state: st, profile: s.role === 'admin' ? 'admin' : s.scope, scopes, ruleVersion: s.rules ? s.rules.version : '',
      ruleDefs: s.rules ? Object.fromEntries(s.rules.rules.map(x => [x.post, [x.mode, x.target, x.basis, x.source]])) : {},
      money, eur: money, num: v => (v == null ? NP : esc(numFmt(v, 3))), unit: (v, u) => (v == null ? NP : esc(numFmt(v, 3)) + ' ' + u), text: (v, u) => (v == null ? 'Non disponible' : numFmt(v, 3) + ' ' + u),
      neg: v => (v == null ? null : new Amt(-v.v, v.cur, v.note)),
      restrictMarkets: ref => ref.filter(m => scopes.includes(m[0])),
      // Barres : rapport d'affichage de deux montants serveur (aucun pourcentage fourni) ; solde absent = barre vide.
      barWidths: t => { const b = t.budget && Number(t.budget); if (!b) return [0, 0]; const w1 = Math.max(0, Math.min(100, Number(t.actual || 0) / b * 100)); return [w1, Math.max(0, Math.min(100 - w1, Number(t.commit || 0) / b * 100))]; },
      // Totaux : centre (code), poste (objet du catalogue de la référence) ou Hub ; sans argument = agrégat hors marchandises (non fourni par le serveur).
      totals: (code, post, mode) => {
        if (mode === 'hub') { const h = s.hub; return h ? { budget: amt(h.budget && h.budget.recordedEur), commit: amt(h.commitments && h.commitments.recordedEur), actual: amt(h.balance && h.balance.actualEur), available: amt(h.balance && h.balance.availableEur) } : nonePost; }
        if (post) { const p = serverPost(post.name); if (!p) return nonePost; const k = p.commitments.length === 1 ? p.commitments[0].remainingEur : null;
          return { budget: amt(p.budget && p.budget.eur), commit: amt(k), actual: amt(p.balance && p.balance.actualEur), available: amt(p.balance && p.balance.availableEur) }; }
        const c = code && centers.find(x => x.code === code && x.provisioned);
        return c ? { budget: amt(c.budget && c.budget.recordedEur), commit: amt(c.commitments && c.commitments.recordedEur), actual: amt(c.balance && c.balance.actualEur), available: amt(c.balance && c.balance.availableEur) } : nonePost;
      },
      postRows: p => { const sp = serverPost(p.name); return sp ? [{ scope: s.scope, budget: amt(sp.budget && sp.budget.eur), commit: amt(sp.commitments.length === 1 ? sp.commitments[0].remainingEur : null), actual: amt(sp.balance && sp.balance.actualEur), ref: null, events: [], readonly: false }] : []; },
      // Résultat de période (serveur : result.display) et activité.
      profit: () => ({ sales: r ? amt(r.netSales, cur) : null, purchase: null, shipVar: null, otherVar: null, fixed: r ? amt(r.structure, cur) : null, variable: r ? amt(r.variableCost, cur) : null, contribution: r ? amt(r.contribution, cur) : null,
        result: r ? amt(r.result, cur) : null, coef: coefValue, ss: ships, stock: null, count: a ? nz(a.closed) : null, kg: a ? nz(a.weightKg) : null, n: a ? nz(a.received) : null, boxes: a ? nz(a.boxes) : null }),
      coverage: () => (r && r.coveragePercent != null ? Number(r.coveragePercent) : null),
      coverageLabel: () => (r && r.coveragePercent != null ? esc(Math.round(Number(r.coveragePercent))) + ' %' : NP),
      rangeProfit: () => ({ total: st.range === 'mois' ? E.profit() : { sales: null, purchase: null, shipVar: null, otherVar: null, fixed: null, variable: null, contribution: null, result: null, stock: null } }),
      rangeCoefficient: () => (st.range === 'mois' ? coefValue : null),
      coefValues: () => (coefValue == null ? [] : [{ period: st.period, coef: coefValue }]), coefSeries: () => (coefValue == null ? [[], [], []] : [[coefValue], [], []]),
      shipments: () => ships,
      shipStats: key => {
        const none = { count: null, kg: null, volume: null, n: null, boxes: null, purchase: null, log: null, perKg: null, coef: null, subtotal: null, partialCoefficient: null };
        if (!a) return none;
        if (key == null || key === 'Tous') return { ...none, count: nz(a.closed), kg: nz(a.weightKg), n: nz(a.received), boxes: nz(a.boxes), purchase: conv(a.purchase, cur), log: conv(a.transport || a.transportSubtotal, cur), coef: coefValue };
        if (RAILS.includes(key)) return { ...none, count: ships.filter(x => x.rail === key).length };
        const x = ships.find(y => y.ref === key); return x ? { ...none, count: 1, kg: x.kg, n: x.n, boxes: x.boxes, purchase: x.purchase, log: x.transport } : none;
      },
      sourceAmounts: sh => ['Marchandises', 'Fret', 'Douane'].map(name => ({ name, rows: [], amount: null, expected: name === 'Marchandises' ? sh.purchase : null })),
      shipAllocation: () => ({ allocated: null, lines: [], ledger: [] }),
      allocation: () => ({ imputed: null, pending: null, period: null }),
      otherCharges: () => null, documentedEffort: () => null, centralShare: () => null, pending: () => null,
      // Hub et refacturation (relevé serveur par marché ; admin seul).
      hubRows: () => (s.hub ? s.hub.posts.map(p => ({ name: p.label, center: p.center, actual: amt(p.balance && p.balance.actualEur) })) : []),
      hubBase: () => amt(billing[s.scope] && billing[s.scope].eur), hubAttributed: () => null, hubUnallocated: () => null,
      billingEur: code => amt(billing[code] && billing[code].eur),
      xaf: code => xafHtml(code), xafCell: code => xafHtml(code),
      issued: () => (s.canBilling ? esc(Object.keys(billing).filter(c => billing[c] && billing[c].invoice).length) : NP),
    };
    return E;
  }
  const nz = v => (v === undefined || v === '' ? null : v);
  const api = { make, NP, esc, money, amt, conv };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43EcoReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
