/**
 * @komerce-arch-lite
 * @role          canonical-v44-postes-composition
 * @domain        admin-dashboard
 * @layer         ui
 * @owner         backend-core
 * @purpose       Recomposition V44 des postes natifs (Agent Hub, Direction Hub, Transitaire, Relais, Finance, Sourcing, Direction Groupe) : registre / file a gauche, atelier actif unique a droite, grammaire par famille (gestion, operations, pilotage). Affichage seulement : les noeuds natifs sont deplaces, jamais clones ; aucune route, aucun droit, aucune regle metier.
 * @impact-areas  admin-dashboard, ergonomie
 * @version       2026-12
 */
(function (global) {
  'use strict';
  const doc = global.document;
  const V = () => global.KomerceV44Interaction;
  const $ = (root, sel) => root.querySelector(sel);
  const $$ = (root, sel) => Array.from(root.querySelectorAll(sel));
  const kids = (root, sel) => Array.from(root.children).filter(n => n.matches(sel));
  const present = list => list.filter(Boolean);
  const titleOf = slot => {
    const open = Array.from(slot.querySelectorAll('h2,h3')).find(h => !h.closest('[hidden]') && h.textContent.trim());
    return open ? open.textContent.trim() : '';
  };

  // Chaque composeur : ancre native -> { family, title, left, right, triggers }.
  const COMPOSERS = [
    { // Relais : poste d'execution (file = compteurs de travail, atelier = reception / encaissement / remise)
      id: 'relais', anchor: '.kmc-relay-execution-jumpbar', host: a => a.parentElement,
      build: ws => ({
        family: 'operations', title: 'Atelier', triggers: '.kmc-relay-execution-jump',
        left: present([$(ws, ':scope > .kmc-relay-next'), $(ws, ':scope > .kmc-relay-execution-jumpbar'), $(ws, ':scope > .kmc-relay-space-search')]),
        right: $$(ws, ':scope > [id^="relay-execution-"]'),
      }),
    },
    { // Hub (Agent Hub, Direction Hub) : file = tableau des PO par etape, scanner avant filtres, atelier = dossier ouvert
      id: 'hub', anchor: '.kmc-hub-po-visual', host: a => a,
      build: ws => ({
        family: 'operations', title: 'Atelier', triggers: '.kmc-hub-po-v8-tabs button,.kmc-hub-po-v8-tabs a,.kmc-hub-po-v8-chrome button',
        left: present([$(ws, ':scope > .kmc-hub-po-v8-topline'), $(ws, ':scope > .kmc-hub-po-v8-tabs'), $(ws, ':scope > .kmc-hub-scanner-host'), $(ws, ':scope > .kmc-hub-po-v8-chrome'), $(ws, ':scope > .kmc-hub-po-v8-board'), $(ws, ':scope > .kmc-hub-po-v8-footnote')]),
        right: present([$(ws, ':scope > .kmc-hub-po-v8-panels')]),
      }),
    },
    { // Transitaire : file = expeditions confiees + parcours, atelier = scan et confirmation du transit
      id: 'transitaire', anchor: '.kmc-transit-v42', host: a => a.parentElement,
      build: ws => ({
        family: 'operations', title: 'Atelier', triggers: '.kmc-journey-tab',
        left: present([$(ws, ':scope > .kmc-hub-journey'), $(ws, ':scope > .kmc-transit-v42-card'), $(ws, ':scope > .kmc-journey-panel')]),
        right: present([$(ws, '.kmc-transit-v42 > .kmc-hub-scanner-host'), ...kids(ws, 'section.kmc-section')]),
      }),
    },
    { // Finance (Comptabilite) : registre = lectures (journal, garde, cash non encaisse), atelier = sections d'action (declaration, controle)
      id: 'finance', anchor: '.kmc-workspace-tabs ~ .kmc-operations-workspace', host: a => a,
      build: ws => {
        const sections = kids(ws, 'section.kmc-section');
        const acts = s => s.querySelector('button.kmc-workspace-action,textarea');
        const right = sections.filter(acts);
        if (!right.length) return null;
        return {
          family: 'gestion', title: 'Atelier', triggers: '.kmc-workspace-tab',
          left: present([$(ws, ':scope > .kmc-workspace-decision-overview'), ...sections.filter(s => !right.includes(s))]),
          right,
        };
      },
    },
    { // Sourcing : registre = candidats / exceptions, atelier = lancer un import (manuel, CSV)
      id: 'sourcing', anchor: '.kmc-sourcing-tabs', host: a => a.parentElement,
      build: ws => ({
        family: 'gestion', title: 'Atelier', triggers: '',
        left: present([$(ws, ':scope > .kmc-workspace-metrics'), $(ws, ':scope > #kmc-sourcing-panel-candidates')]),
        right: present([$(ws, ':scope > #kmc-sourcing-panel-imports')]),
      }),
    },
    { // Direction Groupe : synthese a gauche, detail et arbitrage par marche a droite
      id: 'groupe', anchor: '#pilotage-clocks,#pilotage-flow-health,#pilotage-markets', host: a => a.parentElement,
      build: ws => ({
        family: 'pilotage', title: 'Détail et arbitrage', triggers: '', fixedTitle: true,
        left: present([$(ws, ':scope > .kmc-purpose-box'),
          $(ws, ':scope > #pilotage-flow-health'), $(ws, ':scope > #pilotage-clocks'), $(ws, ':scope > #pilotage-value-chain')]),
        right: present([$(ws, ':scope > #pilotage-markets'), $(ws, ':scope > #pilotage-access')]),
      }),
    },
  ];

  // Scanner : la ligne d'etat « aucun scan recu » suit l'etat reel (is-on) ; affichage seulement, le comportement natif (bascule, saisie, validation) n'est pas touche.
  function syncScanners() {
    $$(doc, '[data-hub-scanner]').forEach(s => {
      if (s.__v44Sync) return;
      s.__v44Sync = true;
      const sync = () => {
        const box = $(s, '.kmc-hub-scanner-last'), st = $(s, '[data-hub-scanner-status]');
        if (!box || !st || box.classList.contains('is-ok') || box.classList.contains('is-error')) return;
        const t = s.classList.contains('is-on') ? 'Prêt — aucun scan reçu.' : 'Scanner désactivé — aucun scan reçu.';
        if (st.textContent !== t) st.textContent = t;
      };
      if (global.MutationObserver) new global.MutationObserver(sync).observe(s, { attributes: true, attributeFilter: ['class'] });
      sync();
    });
  }

  function compose() {
    syncScanners();
    if (V() && V().restoreDrafts) V().restoreDrafts(doc);
    const v = V();
    if (!v || !v.bench || !doc) return;
    for (const c of COMPOSERS) {
      const anchor = doc.querySelector(c.anchor);
      if (!anchor || anchor.closest('[data-v44-bench]')) continue;
      const host = c.host(anchor);
      // page native reconstruite (donnees reelles chargees apres coup) : le banc a disparu avec les anciens noeuds -> recomposer au lieu de rester sur le marqueur perime
      if (host && host.dataset.v44Composed && !host.querySelector(':scope > [data-v44-bench]')) delete host.dataset.v44Composed;
      if (!host || host.dataset.v44Composed) continue;
      const spec = c.build(host);
      if (!spec || !spec.right.length) continue;
      const first = [...spec.left, ...spec.right].find(n => n.parentNode === host) || spec.left[0] || spec.right[0];
      const b = v.bench({ family: spec.family, title: spec.title, left: spec.left, right: spec.right, triggers: spec.triggers,
        headingOf: spec.fixedTitle ? null : titleOf });
      b.element.setAttribute('data-v44-poste', c.id);
      // les nœuds deplaces dans le registre gardent leur contexte de hierarchie : l'encadre « A quoi sert cet ecran ? » (app.js) retrouve son ancre
      if (host.hasAttribute('data-dashboard-hierarchy')) b.registry.setAttribute('data-dashboard-hierarchy', host.getAttribute('data-dashboard-hierarchy'));
      host.dataset.v44Composed = c.id;
      // Canon V44 : le banc de travail suit les zones communes du dashboard.
      const hero = host.querySelector(':scope > [data-dashboard-role="hero"]');
      const attention = host.querySelector(':scope > [data-dashboard-role="attention"]');
      if (hero) {
        const children = Array.from(host.children);
        const boundary = attention && children.indexOf(attention) > children.indexOf(hero) ? attention : hero;
        host.insertBefore(b.element, boundary.nextSibling);
      } else {
        host.insertBefore(b.element, first && first.parentNode === host ? first : null);
      }
      if (v.restoreDrafts) v.restoreDrafts(doc);
    }
  }

  let queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    Promise.resolve().then(() => { queued = false; try { compose(); } catch (e) { if (global.console) global.console.error('[v44-postes]', e); } });
  }
  if (doc && global.MutationObserver) {
    new global.MutationObserver(schedule).observe(doc.body || doc.documentElement, { childList: true, subtree: true });
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', schedule); else schedule();
  }
  global.KomerceV44Postes = Object.freeze({ compose });
})(typeof window !== 'undefined' ? window : globalThis);
