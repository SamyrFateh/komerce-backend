/** Adapte le contexte V43 aux deux contrôleurs canoniques Sourcing. */
(function (root) {
  'use strict';
  const API = '/api/admin/workspaces/sourcing';
  const CAPS = '/api/market-delegation/session/capabilities';
  const ENTRY = '/dashboards/v43/sourcing/tools.html';
  const credentialWrite = /\/credentials(?:\/(?:rotate|revoke))?$/;

  function canOperate(caps) {
    return ['admin', 'sourcing'].includes(caps?.role)
      && caps.destinations?.includes('sourcing') && caps.sourcingWrite === true;
  }

  async function loadAuthority(fetch) {
    const response = await fetch(CAPS, { credentials: 'same-origin', cache: 'no-store' });
    return response.ok ? response.json() : null;
  }

  const LOCK = 'v43:sourcing:mutation-uncertain';

  function mutationJournal(storage) {
    let locked = false;
    return {
      isLocked: () => locked || storage?.getItem(LOCK) === '1',
      mark: () => { locked = true; storage?.setItem(LOCK, '1'); },
      clear: () => { storage?.removeItem(LOCK); locked = false; },
    };
  }

  function scopedFetch(fetch, origin, role, journal = mutationJournal()) {
    let pending = false;
    const refusal = (error, status) => new Response(JSON.stringify({ error }), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    return async (url, options = {}) => {
      const target = new URL(url, origin);
      const method = (options.method || 'GET').toUpperCase();
      if (target.origin !== origin || (target.pathname !== API && !target.pathname.startsWith(API + '/'))) {
        return refusal('Adresse Sourcing indisponible.', 403);
      }
      if (method === 'GET') return fetch(target.href, { ...options, credentials: 'same-origin', cache: 'no-store' });
      if (role !== 'admin' && credentialWrite.test(target.pathname)) {
        return refusal('Gestion des identifiants réservée à l’administration.', 403);
      }
      if (pending || journal.isLocked()) return refusal(journal.isLocked() && !pending
        ? 'Résultat précédent incertain. Vérifiez la source ou le passage avant de reprendre.'
        : 'Une opération Sourcing est déjà en cours.', 409);
      pending = true;
      try {
        const caps = await loadAuthority(fetch);
        if (!canOperate(caps) || caps.role !== role) return refusal('Autorité Sourcing indisponible ou révoquée.', 403);
        let response;
        try {
          journal.mark();
          response = await fetch(target.href, { ...options, credentials: 'same-origin', cache: 'no-store' });
          const receipt = response.ok ? await response.clone().json().catch(() => null) : null;
          if ((response.status < 500 && response.status !== 408 && !response.ok) || receipt?.ok === true) {
            journal.clear();
            return response;
          }
        } catch {
          // L'écriture peut avoir atteint le serveur avant la perte de réponse.
        }
        return refusal('Résultat incertain. Vérifiez le passage ou la source avant toute reprise.', 502);
      } finally {
        pending = false;
      }
    };
  }

  function toolDestination(href, origin) {
    const target = new URL(href, origin);
    if (target.origin !== origin) return null;
    if (['/admin/import-runtime', '/admin/workspaces/sourcing'].includes(target.pathname)) {
      return ENTRY + target.search + target.hash;
    }
    return null;
  }

  async function mount(win, doc) {
    const host = doc.getElementById('sourcing-tools');
    const deny = () => {
      host.replaceChildren();
      const p = doc.createElement('p');
      p.setAttribute('role', 'alert');
      p.textContent = 'Accès aux actions Sourcing indisponible.';
      host.appendChild(p);
    };
    try {
      const fetch = win.fetch.bind(win);
      const caps = await loadAuthority(fetch);
      if (!canOperate(caps)) { deny(); return; }
      const origin = win.location.origin;
      const user = { role: caps.role };
      const journal = mutationJournal(win.sessionStorage);
      if (journal.isLocked()) {
        const warning = doc.createElement('p');
        warning.setAttribute('role','status');
        warning.textContent = 'Une opération peut avoir abouti. Relisez la source, le candidat ou le passage avant de reprendre. ';
        const resume = doc.createElement('button');
        resume.type = 'button';
        resume.textContent = 'Reprendre après vérification';
        resume.addEventListener('click', () => {
          if (!win.confirm('Avez-vous vérifié le résultat de la demande précédente auprès du serveur ?')) return;
          journal.clear();
          warning.remove();
        });
        warning.appendChild(resume);
        host.before(warning);
      }
      const request = scopedFetch(fetch, origin, user.role, journal);
      const search = new URLSearchParams(win.location.search);
      const navigate = href => win.location.assign(toolDestination(href, origin) || href);
      host.addEventListener('click', event => {
        const link = event.target.closest?.('a[href]');
        if (!link || link.hasAttribute('data-cockpit-nav') || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const next = toolDestination(link.href, origin);
        if (next) { event.preventDefault(); navigate(next); }
      });
      if (search.has('mode') || search.has('candidate_ref') || search.has('tab')) {
        await win.KomerceCanonicalSourcingWorkspace.mount({
          root: host, document: doc, ui: win.KomerceCanonicalUI,
          fetch: request, user, embedded: true, locationSearch: win.location.search, navigate,
        });
      } else {
        await win.KomerceCanonicalImportRuntime.mount({ root: host, user, fetch: request, entryPath: ENTRY });
      }
    } catch {
      deny();
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { canOperate, scopedFetch, toolDestination, mutationJournal };
  else void mount(root, root.document);
})(typeof window !== 'undefined' ? window : globalThis);
