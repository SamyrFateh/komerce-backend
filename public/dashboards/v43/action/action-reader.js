/**
 * Lecteurs purs d'Alertes & exceptions V43 : environnement `E` du module extrait (action-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu
 * de la référence attend. Aucune opération métier : libellés par table de correspondance, totaux = ceux du serveur (pagination, summary), valeur absente = « Non projeté ».
 */
(function (root) {
  'use strict';
  const NP = 'Non projeté';
  const SEVERITY = { critical: 'Critique', urgent: 'Urgent', warning: 'À surveiller', info: 'Information' };
  const STATUS = { open: 'Ouvert', acknowledged: 'En cours', snoozed: 'Reporté', resolved: 'Résolu' };
  const OWNER = { admin: 'Direction / admin', hub: 'Responsable Hub', finance: 'Finance', sourcing: 'Sourcing', customs: 'Transitaire', relais: 'Agent relais', purchasing: 'Achats' };
  /** « En retard » = priorité « Critique » de la référence = sévérité serveur `critical` (sélection, aucun seuil recalculé ici). */
  const LATE = ['critical'];
  function make(S, h, label) {
    const rows = (l, hist) => (l ? l.rows : []).map(r => ({ id: r.ref || NP, priority: SEVERITY[r.severity] || NP, market: S.market, motif: r.title || NP, owner: r.owner || '', age: NP, status: hist ? STATUS.resolved : (STATUS[r.status] || NP), late: LATE.includes(r.severity) }));
    const complete = l => !!l && l.total === l.rows.length;
    const env = {
      NP, role: S.role, market: S.market, period: '30 jours', tab: '', scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      owner: o => (o ? OWNER[o] || o : NP),
      post: () => NP,
      rows: () => rows(S.active, false).concat(rows(S.history, true)),
      /** Total affiché : la liste chargée si elle est complète, sinon le total serveur (pagination, onglet En cours) ; sinon « Non projeté » ; sinon « Non projeté ». */
      count: (tab, n) => {
        const a = S.active, hi = S.history;
        if (tab === 'Historique') return complete(hi) ? n : (hi && hi.total != null ? hi.total : NP);
        if (!a) return NP;
        if (complete(a)) return n;
        if (tab === 'En cours') return a.total != null ? a.total : NP;
        return NP;
      }
    };
    return env;
  }
  const api = { make, NP, SEVERITY, STATUS, OWNER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ActionReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
