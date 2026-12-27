/** Adapte le contexte V43 aux deux contrôleurs canoniques Sourcing. */
(function (root) {
  'use strict';
  const API = '/api/admin/workspaces/sourcing';
  const CAPS = '/api/market-delegation/session/capabilities';
  const ENTRY = '/dashboards/v43/sourcing/tools-legacy.html';
  const OLD_ENTRY = '/dashboards/v43/sourcing/tools.html';
  const credentialWrite = /\/credentials(?:\/(?:rotate|revoke))?$/;

  function canOperate(caps) {
    return ['admin', 'sourcing'].includes(caps?.role)
      && caps.destinations?.includes('sourcing') && caps.sourcingWrite === true;
  }

  async function loadAuthority(fetch) {
    const response = await fetch(CAPS, { credentials: 'same-origin', cache: 'no-store' });
    return response.ok ? response.json() : null;
  }

  const LOCK = 'v43:sourcing:operation';
  const WORKSPACE = '';
  const COCKPIT = '/import-cockpit';
  const ref = value => typeof value === 'string' && /^[a-z0-9_:-]{1,128}$/i.test(value);
  const own = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);
  const at = (value, path) => path.split('.').reduce((node, key) => node?.[key], value);
  const same = (left, right) => left === right
    || (typeof right === 'number' && typeof left === 'string' && left !== '' && Number(left) === right);
  const row = (read, collection, key, id, checks = {}) => ({ read, collection, key, id, checks });
  const sourceRow = (id, checks) => row(COCKPIT, 'source_controls', 'source_ref', id, checks);
  const runRow = (id, source, pipeline) => /^KIR-\d{6,}$/.test(id || '')
    ? row('/import-runs/' + id, null, 'run_ref', id, { ...(source ? { source_ref: source } : {}), ...(pipeline ? { 'diagnostics.pipeline_status': pipeline } : {}) })
    : null;

  // Reproduit uniquement les normalisations documentées des writers.
  const squash = value => String(value ?? '').replace(/\s+/g, ' ').trim();
  const withFields = (proof, submitted) => ({ ...proof, submitted });
  const selectedFields = (body, normalizers) => Object.fromEntries(
    Object.entries(normalizers).filter(([field]) => own(body, field))
      .map(([field, normalize]) => [field, normalize(body[field])])
  );
  const sameEntry = (left, right) => Boolean(left?.id && right?.id
    && ['id', 'actor', 'action', 'target', 'state'].every(key => left[key] === right[key]));

  // Chaque entrée décrit la projection canonique à relire avant de rendre le succès au contrôleur.
  function operationFor(method, path) {
    const [family, id, verb, leaf] = path.slice(API.length + 1).split('/').map(decodeURIComponent);
    const key = [method, family, id, verb, leaf].filter(Boolean).join(' ');
    const isPost = method === 'POST';
    if (isPost && family === 'offer-continuity' && ref(id) && typeof verb === 'string' && verb.trim() && verb.length <= 300 && !['.','..'].includes(verb)) {
      const read = '/offer-continuity/' + encodeURIComponent(id) + '/' + encodeURIComponent(verb);
      if (leaf === 'policy') return { kind: 'offer_continuity', target: id, action: 'configure_offer_continuity_policy', proof: (r, body) =>
        same(r.max_age_ms, body.max_age_ms) && same(r.renew_before_ms, body.renew_before_ms) && row(read, null, 'product_ref', id, { sku: verb, 'policy.max_age_ms': body.max_age_ms, 'policy.renew_before_ms': body.renew_before_ms }) };
      if (leaf === 'approve') return { kind: 'offer_continuity', target: id, action: 'approve_supplier_offer', proof: (r, body) =>
        r.approved === true && /^[a-f0-9]{64}$/.test(body.review_token || '') && row(read, null, 'product_ref', id, { sku: verb, approved_current_observation: true, review_token: body.review_token }) };
      return null;
    }
    if (key === 'POST imports' || key === 'POST import-runs replay') {
      return { kind: 'import', action: key === 'POST imports' ? 'import_catalog' : 'replay_import',
        proof: result => [
          row(WORKSPACE, 'imports', 'import_ref', result.import_ref),
          ...(result.run_ref ? [row('/import-runs/' + encodeURIComponent(result.run_ref), null,
            'run_ref', result.run_ref, { import_ref: result.import_ref })] : []),
        ] };
    }
    if (key === 'POST sources') {
      return { kind: 'source', action: 'create_source',
        proof: result => sourceRow(result.source_ref, { archived: false }) };
    }
    if (family === 'sources' && id === 'requests' && !leaf) {
      const action = { POST: 'request_source_connector', PATCH: 'update_source_request', DELETE: 'delete_source_request' }[method];
      if (!action || (isPost ? Boolean(verb) : !ref(verb))) return null;
      return { kind: 'request', target: verb, action, proof: (result, body) => {
        const proof = row(COCKPIT, 'source_requests', 'request_ref', verb || result.request_ref);
        if (method === 'DELETE') return { ...proof, absent: true };
        const normalizeReference = value => squash(value) || null;
        return withFields(proof, isPost ? {
          provider_name: squash(body.provider_name),
          requested_label: squash(body.requested_label) || squash(body.provider_name),
          reference_url: normalizeReference(body.reference_url),
        } : selectedFields(body, { requested_label: squash, reference_url: normalizeReference }));
      } };
    }
    if (family === 'sources' && ref(id)) {
      const actions = {
        archive: ['archive_source', () => sourceRow(id, { archived: true, autopilot_enabled: false })],
        restore: ['restore_source', () => sourceRow(id, { archived: false })],
        'test-connection': ['test_source_connection', r => r.tested_at && sourceRow(id, { 'connection.tested_at': r.tested_at, 'connection.test_status': r.ok ? 'ok' : 'failed' })],
        prepare: ['prepare_source', r => [
          sourceRow(id, { autopilot_enabled: false, production_runtime_certified: true,
            'capabilities.discovery': true, 'capabilities.sync': true, 'capabilities.import': true, 'capabilities.production': true }),
          ...(r.certification_run ? [runRow(r.certification_run.run_ref, id)] : []),
        ]],
        activate: ['activate_source_autopilot', r => [
          sourceRow(id, { autopilot_enabled: true }),
          ...[r.certification_run, r.first_run].filter(run => run?.run_ref).map(run => runRow(run.run_ref, id)),
        ]],
        deactivate: ['deactivate_source_autopilot', () => sourceRow(id, { autopilot_enabled: false })],
        'import-now': ['import_source_now', r => runRow(r.run_ref, id, r.pipeline_status)],
      };
      if (method === 'PATCH' && !verb) return { kind: 'source', target: id, action: 'update_source',
        proof: (result, body) => ({
          ...withFields(sourceRow(id), { display_name: squash(body.label) || null }),
          receiptFields: { display_name: result.label },
        }) };
      if (!isPost) return null;
      if (verb === 'capabilities' && ['discovery', 'sync', 'import', 'production'].includes(leaf)) {
        return { kind: 'source', target: id, action: 'set_provider_capability',
          proof: (r, body) => r.capability === leaf && r.enabled === body.enabled
            && sourceRow(id, { ['capabilities.' + leaf]: body.enabled }) };
      }
      if (verb === 'credentials') {
        if (leaf === 'test') return { kind: 'source', target: id, action: 'test_source_connection', proof: actions['test-connection'][1] };
        const action = leaf ? { rotate: 'rotate_credentials', revoke: 'revoke_credentials' }[leaf] : 'configure_credentials';
        if (!action) return null;
        return { kind: 'credential', target: id, action, proof: r => {
          const status = leaf === 'rotate' ? r.status : r;
          if (!status || (leaf === 'rotate' && r.rotated !== true)) return null;
          if (leaf !== 'revoke' && !status.activated_at) return null;
          return row('/sources/' + encodeURIComponent(id) + '/credentials/status', 'result', 'source_ref', id,
            { activated_at: status.activated_at, credential_status: status.credential_status });
        } };
      }
      if (!leaf && own(actions, verb)) return { kind: 'source', target: id, action: actions[verb][0], proof: actions[verb][1] };
    }
    if (isPost && family === 'candidates' && ref(id) && !leaf) {
      const candidate = checks => row('?candidate_ref=' + encodeURIComponent(id), 'candidates', 'candidate_ref', id, checks);
      const actions = {
        update: ['update_candidate', (_, body) => withFields(candidate(), body)],
        scan: ['scan_candidate', r => r.scan_at && candidate({ scan_at: r.scan_at, state: r.state })],
        'resolve-category': ['resolve_candidate_category', (r, body) => candidate({
          komerce_category: body.category_key, state: r.state, 'scan_result.sourcing_decision': r.scan?.decision,
        })],
        'confirm-boutique-category': ['confirm_candidate_boutique_category', (r, body) => candidate({
          'commercial_taxonomy_review.status': 'CONFIRMED',
          'commercial_taxonomy_review.category': body.category,
          'commercial_taxonomy_review.subcategory': body.subcategory,
          ...(r.draft_created ? { state: 'imported_to_catalog' } : {}),
        })],
        promote: ['promote_candidate', r => ref(r.product_ref) && candidate({ product_ref: r.product_ref, state: 'imported_to_catalog' })],
        watchlist: ['watchlist_candidate', () => candidate({ state: 'watchlist' })],
        reject: ['reject_candidate', (_, body) => withFields(candidate({ state: 'rejected' }), { rejected_reason: String(body.reason || '').trim() || null })],
      };
      if (own(actions, verb)) return { kind: 'candidate', target: id, action: actions[verb][0], proof: actions[verb][1] };
    }
    if (isPost && family === 'suppliers' && ref(id) && !leaf && ['products', 'markets', 'imports'].includes(verb)) {
      const action = { products: 'attach_supplier_product', markets: 'set_supplier_markets', imports: 'import_supplier_products' }[verb];
      return { kind: 'supplier', target: id, action, proof: (r, body) => verb === 'products'
        ? row('/suppliers/' + encodeURIComponent(id), 'offers', 'product_ref', body.product_ref)
        : verb === 'imports' ? row(WORKSPACE, 'imports', 'import_ref', r.import_ref) : row('/suppliers', 'suppliers', 'supplier_id', id) };
    }
    if (isPost && family === 'suppliers' && !leaf) {
      const action = id ? { update: 'update_supplier', activate: 'activate_supplier', deactivate: 'deactivate_supplier' }[verb] : 'create_supplier';
      const normalize = { name: squash, platform: value => squash(value).toLowerCase(), contact_name: value => squash(value) || null,
        contact_phone: value => squash(value) || null, contact_email: value => squash(value) || null,
        notes: value => String(value ?? '').trim() || null, lead_time_days: value => Number(value) };
      if (action && (!id || ref(id))) return { kind: 'supplier', target: id, action, proof: (r, body) => {
        const proof = row('/suppliers', 'suppliers', 'supplier_id', id || r.supplier_id);
        if (verb === 'activate' || verb === 'deactivate') return { ...proof, checks: { is_active: verb === 'activate' } };
        return withFields(proof, selectedFields(body, normalize));
      } };
    }
    if (isPost && family === 'products' && ref(id) && verb === 'update' && !leaf) {
      return { kind: 'product', target: id, action: 'update_sourcing_product', proof: (result, body) => ({
        ...withFields(row(WORKSPACE, 'portfolio.products', 'product_ref', id), {
          ...body,
          ...(own(body, 'weight_g') && { weight_g: Number(body.weight_g) > 0 ? Math.round((Number(body.weight_g) / 1000) * 100) * 10 : null }),
        }),
        receiptFields: result.product,
      }) };
    }
    return null;
  }

  function mutationJournal(storage) {
    return {
      get: () => JSON.parse(storage.getItem(LOCK) || 'null'),
      save: entry => storage.setItem(LOCK, JSON.stringify(entry)),
      clear: () => storage.removeItem(LOCK),
    };
  }

  async function loadActor(fetch, role) {
    const response = await fetch(API + '/operation-actor', { credentials: 'same-origin', cache: 'no-store' });
    const data = response.ok ? await response.json() : null;
    return data?.role === role && ref(data.actor) ? data.actor : null;
  }

  async function observe(fetch, origin, actor, proofs) {
    for (const proof of proofs) {
      const response = await fetch(origin + API + proof.read, {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-Sourcing-Actor': actor },
      });
      if (!response.ok) return false;
      const payload = await response.json();
      const items = proof.collection ? at(payload, proof.collection) : payload;
      const current = Array.isArray(items) ? items.find(item => item[proof.key] === proof.id)
        : items?.[proof.key] === proof.id ? items : null;
      if (proof.absent) {
        if (!Array.isArray(items) || current) return false;
      } else if (!current || !Object.entries(proof.checks).every(([key, value]) => same(at(current, key), value))) {
        return false;
      }
    }
    return true;
  }

  // Refus décidés avant toute écriture et tout appel fournisseur : rien à rapprocher.
  const REFUSED_BEFORE_WRITE = new Set(['sourcing_actor_changed', 'sourcing_global_access_denied', 'HUB_TASK_LEASE_REQUIRED',
    'HUB_TASK_INVALID', 'sourcing_source_not_certified', 'sourcing_source_connection_untested', 'sourcing_source_activation_blocked',
    'sourcing_source_lifecycle_disabled', 'sourcing_autopilot_runtime_disabled', 'provider_capability_policy_off',
    'provider_preproduction_capability_policy_off', 'sourcing_autopull_unavailable', 'sourcing_connector_not_ready',
    'sourcing_credentials_not_valid', 'sourcing_source_already_exists',
    'supplier_id_invalid', 'supplier_not_found', 'supplier_system_immutable', 'supplier_field_too_long', 'supplier_email_invalid',
    'supplier_lead_time_invalid', 'supplier_name_required', 'supplier_name_exists', 'supplier_name_locked', 'supplier_update_empty',
    'supplier_platform_manual_only', 'supplier_not_managed_here', 'supplier_inactive', 'supplier_product_required', 'supplier_product_not_found', 'supplier_product_linked',
    'supplier_markets_invalid', 'supplier_local_manual_only', 'supplier_import_size', 'SUPPLIER_HAS_OPEN_ENGAGEMENTS', 'SUPPLIER_SOLE_SOURCE_OF_SELLABLE_PRODUCTS']);
  const refusal = (error, status) => Response.json({ error }, { status });

  function scopedFetch(fetch, origin, user, journal, locks, notify = () => {}) {
    let transientProof;
    const exclusive = callback => locks.request(LOCK, { ifAvailable: true }, lock => lock ? callback() : null);
    const busy = () => refusal('Une opération Sourcing est en cours ou son résultat reste à vérifier.', 409);
    const unverified = () => refusal('Résultat non vérifié. Relisez la preuve du geste avant toute nouvelle écriture.', 502);

    async function reconcile(entry, proofs) {
      if (!proofs?.length || !await observe(fetch, origin, user.actor, proofs)) return false;
      if (!sameEntry(journal.get(), entry)) return false;
      journal.clear();
      transientProof = null;
      notify(null);
      return true;
    }

    async function request(url, options = {}) {
      const target = new URL(url, origin);
      const method = (options.method || 'GET').toUpperCase();
      if (target.origin !== origin || (target.pathname !== API && !target.pathname.startsWith(API + '/'))) {
        return refusal('Adresse Sourcing indisponible.', 403);
      }
      if (method === 'GET') return fetch(target.href, { ...options, credentials: 'same-origin', cache: 'no-store' });
      if (user.role !== 'admin' && credentialWrite.test(target.pathname)) {
        return refusal('Gestion des identifiants réservée à l’administration.', 403);
      }
      if (!locks || !journal) return refusal('Protection inter-onglets indisponible.', 503);
      const operation = operationFor(method, target.pathname);
      if (!operation || target.search) return refusal('Geste Sourcing sans contrat de vérification.', 400);
      try {
        return await exclusive(async () => {
          if (journal.get()) return busy();
          transientProof = null;
          if (await loadActor(fetch, user.role) !== user.actor || !user.actor) {
            return refusal('Session Sourcing différente ou habilitation révoquée.', 403);
          }
          const body = JSON.parse(options.body || '{}');
          const entry = { id: root.crypto.randomUUID(), actor: user.actor, kind: operation.kind, action: operation.action,
            target: operation.target || null, state: 'prepared', started: new Date().toISOString() };
          journal.save(entry);
          try {
            const headers = new Headers(options.headers);
            headers.set('X-Sourcing-Actor', user.actor);
            const response = await fetch(target.href, { ...options, headers, credentials: 'same-origin', cache: 'no-store' });
            const receipt = await response.clone().json().catch(() => null);
            if (!response.ok) {
              // Ces codes proviennent des gardes exécutées avant le writer.
              if (REFUSED_BEFORE_WRITE.has(receipt?.code)) {
                if (sameEntry(journal.get(), entry)) journal.clear();
                return response;
              }
              entry.status = response.status;
              const run = runRow(receipt?.details?.run_ref, operation.target);
              if (run) entry.resultRef = run.id;
              entry.state = 'uncertain';
              journal.save(entry);
              notify(entry);
              return response;
            }
            if (receipt?.ok !== true || receipt.action !== operation.action || !receipt.result) throw Error();
            const result = receipt.result;
            const key = { source: 'source_ref', credential: 'source_ref', request: 'request_ref',
              supplier: 'supplier_id', candidate: 'candidate_ref' }[operation.kind];
            if (operation.target && key && own(result, key) && result[key] !== operation.target) throw Error();
            const proofs = [operation.proof(result, body)].flat();
            if (proofs.some(proof => !proof || !ref(proof.id))) throw Error();
            const canPersist = proofs.every(proof => !proof.submitted)
              && !['confirm_candidate_boutique_category', 'resolve_candidate_category'].includes(operation.action);
            for (const proof of proofs) {
              for (const [field, expected] of Object.entries(proof.submitted || {})) {
                if (expected === undefined || !same((proof.receiptFields || result)[field], expected)) throw Error();
                proof.checks[field] = expected;
              }
              delete proof.submitted;
              delete proof.receiptFields;
              if (Object.values(proof.checks).includes(undefined)) throw Error();
            }
            entry.target ||= proofs[0].id;
            entry.resultRef = proofs.find(proof => proof.key === 'run_ref')?.id || null;
            entry.state = 'acknowledged';
            if (canPersist) entry.proofs = proofs;
            journal.save(entry);
            transientProof = { entry, proofs };
            if (await reconcile(entry, proofs)) return response;
          } catch {
            // Le serveur peut avoir exécuté le geste avant une déconnexion ou un rechargement.
          }
          if (entry.state === 'prepared') entry.state = 'uncertain';
          journal.save(entry);
          notify(entry);
          return unverified();
        }) || busy();
      } catch {
        return unverified();
      }
    }

    request.recheck = async (displayedId) => {
      if (!locks || !journal) return false;
      try {
        return Boolean(await exclusive(async () => {
          const entry = journal.get();
          if (!sameEntry(entry, transientProof?.entry)) transientProof = null;
          if (!entry?.id || entry.state !== 'acknowledged' || entry.actor !== user.actor
            || (displayedId !== undefined && displayedId !== entry.id)
            || await loadActor(fetch, user.role) !== user.actor) return false;
          return reconcile(entry, entry.proofs || transientProof?.proofs);
        }));
      } catch { return false; }
    };
    // Le serveur a répondu par un refus (4xx) à un geste sur une source : le résultat est connu, pas perdu.
    // L'opérateur relit l'état puis libère le poste ; rien n'est réémis. Une réponse perdue reste bloquée.
    request.canRelease = entry => Boolean(entry && entry.actor === user.actor && entry.kind === 'source' && entry.target
      && entry.state === 'uncertain' && entry.status >= 400 && entry.status < 500);
    request.release = async displayedId => {
      if (!locks || !journal) return false;
      try {
        return Boolean(await exclusive(async () => {
          const entry = journal.get();
          if (!request.canRelease(entry) || entry.id !== displayedId || await loadActor(fetch, user.role) !== user.actor) return false;
          return reconcile(entry, [sourceRow(entry.target)]);
        }));
      } catch { return false; }
    };
    return request;
  }

  function toolDestination(href, origin) {
    const target = new URL(href, origin);
    if (target.origin !== origin) return null;
    if (['/admin/import-runtime', '/admin/workspaces/sourcing', OLD_ENTRY].includes(target.pathname)) {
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
      const actor = await loadActor(fetch, caps.role);
      if (!actor) { deny(); return; }
      const user = { role: caps.role, actor };
      const journal = mutationJournal(win.localStorage);
      const warning = doc.createElement('p');
      warning.setAttribute('role', 'status');
      const detail = doc.createElement('span');
      const recheck = doc.createElement('button');
      recheck.type = 'button';
      recheck.textContent = 'Relire la preuve serveur';
      warning.append(detail, recheck);
      host.before(warning);
      const notify = entry => {
        recheck.dataset.operationId = entry?.id || '';
        warning.hidden = !entry;
        if (!entry) return;
        const ownEntry = entry.actor === actor;
        detail.textContent = ownEntry
          ? `Geste ${entry.action}${entry.target ? ' · ' + entry.target : ''}${entry.resultRef && entry.resultRef !== entry.target ? ' · ' + entry.resultRef : ''} à vérifier. `
          : 'Une opération Sourcing reste à vérifier avec le compte qui l’a lancée. ';
        recheck.hidden = !ownEntry || entry.state !== 'acknowledged';
        if (ownEntry && recheck.hidden) detail.textContent += 'Conservez cette référence et faites vérifier le geste dans le dossier serveur avant toute reprise.';
      };
      const request = scopedFetch(fetch, origin, user, journal, win.navigator.locks, notify);
      recheck.addEventListener('click', async () => {
        if (!await request.recheck(recheck.dataset.operationId)) detail.textContent += ' La preuve exacte reste indisponible.';
      });
      win.addEventListener('storage', event => { if (event.key === LOCK) notify(journal.get()); });
      notify(journal.get());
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
  else { root.KomerceSourcingOperationTools = { canOperate, scopedFetch, mutationJournal }; if (root.document.getElementById('sourcing-tools')) void mount(root, root.document); }
})(typeof window !== 'undefined' ? window : globalThis);
