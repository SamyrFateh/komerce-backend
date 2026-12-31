/**
 * Lecteurs purs d'Alertes & exceptions V43 : environnement `E` du module extrait (action-reference.js). Ils PROJETTENT l'état de l'adaptateur vers les noms que le rendu
 * de la référence attend. Aucune opération métier : libellés par table de correspondance, totaux = ceux du serveur (pagination, summary), valeur absente = « Non disponible ».
 */
(function (root) {
  'use strict';
  const NP = 'Non disponible';
  const SEVERITY = { critical: 'Critique', urgent: 'Urgent', warning: 'À surveiller', info: 'Information' };
  const STATUS = { open: 'Ouvert', acknowledged: 'En cours', snoozed: 'Reporté', resolved: 'Résolu' };
  const OWNER = { admin: 'Direction / admin', market_operator: 'Responsable du pays', agent_hub: 'Agent Hub', agent_relais: 'Agent relais', hub: 'Responsable Hub', finance: 'Finance', sourcing: 'Sourcing', customs: 'Transitaire', relais: 'Agent relais', purchasing: 'Achats' };
  const age = at => { const h = (Date.now() - Date.parse(at)) / 36e5; return !Number.isFinite(h) || h < 0 ? NP : h < 1 ? 'moins d’une heure' : h < 48 ? Math.floor(h) + ' h' : Math.floor(h / 24) + ' j'; };
  /** Nom du pays en clair ; un code inconnu reste affiché tel quel. */
  const late = at => { const h = (Date.now() - Date.parse(at)) / 36e5; return !Number.isFinite(h) || h < 0 ? '' : ' · retard ' + (h < 1 ? 'de moins d’une heure' : h < 48 ? Math.floor(h) + ' h' : Math.floor(h / 24) + ' j'); };
  const place = code => { if (!/^[A-Z]{2}$/.test(code || '')) return code; const known = root.KomercePays?.NAMES[code]; if (known) return known; try { return new Intl.DisplayNames(['fr'], { type: 'region', fallback: 'code' }).of(code) || code; } catch { return code; } };
  function make(S, h, label) {
    const rows = (l, hist) => (l ? l.rows : []).map(r => ({ id: r.ref || NP, priority: SEVERITY[r.severity] || NP, market: place(r.market || S.market), motif: r.title || NP, owner: r.owner || '', age: age(r.createdAt), overdue: !hist && r.overdue === true, status: hist ? STATUS.resolved : (STATUS[r.status] || NP) + (r.overdue === true ? late(r.dueAt) : '') }));
    const complete = l => !!l && l.total === l.rows.length;
    const env = {
      NP, role: S.role, market: S.market, period: '30 jours', tab: '', scopeLabel: () => h.esc(label) + (S.scope && S.scope.currency ? ' · ' + h.esc(S.scope.currency) : ''),
      owner: o => (o ? OWNER[o] || o : NP),
      post: () => NP,
      /** Le responsable d'un pays suit ses retards ; un agent n'a que sa file. */
      tabs: () => S.agent ? ['Mes exceptions', 'Historique'] : ['Mes exceptions', 'En retard', 'Historique'],
      /** L'échéance et le retard sont calculés par le serveur. */
      inTab: (tab, e) => tab !== 'En retard' || e.overdue === true,
      rows: () => rows(S.active, false).concat(rows(S.history, true)),
      /** Total affiché : la liste chargée si elle est complète, sinon le total serveur (pagination, onglet En cours) ; sinon « Non disponible » ; sinon « Non disponible ». */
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
  const api = { make, place, NP, SEVERITY, STATUS, OWNER };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43ActionReader = api;
})(typeof window !== 'undefined' ? window : globalThis);
