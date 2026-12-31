/**
 * @komerce-arch
 * @role          market-autonomy-network-delegation-ui
 * @domain        market-autonomy
 * @layer         ui-workspace
 * @criticality   medium
 * @inputs        authenticated user, server admin context, market-delegation network read model
 * @outputs       network roster controls (relais + prestataires), suspend/activate mutations
 * @depends       /api/admin/dashboard/context, /api/market-delegation/markets/:marketCode/network/relais, /api/market-delegation/markets/:marketCode/network/providers
 * @used-by       /dashboards/canonical/market-autonomy.html
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      ui_never_grants_more_than_server_actor_capabilities, server_scope_is_authority
 * @impact-areas  admin-dashboard, market-autonomy, market-delegation, network
 * @version       2026-09
 */
'use strict';

/**
 * Suit exactement le patron déjà établi par market-team.js (même IIFE,
 * mêmes helpers el()/request(), même section montée dans #market-autonomy-root
 * une fois que .kmc-workspace est prêt, même observer de remount, même
 * doctrine "pas de droit reconstruit côté client — 403 = section absente,
 * jamais grisée"). Capacités vérifiées dans le code serveur avant écriture
 * de ce fichier (jamais supposées) :
 *   - GET  network/relais                              → network.read
 *   - POST network/relais                               → network.create
 *   - PUT  network/relais/:id                            → network.update
 *   - POST network/relais/:id/suspend                    → network.suspend
 *   - POST network/relais/:id/activate                   → network.update
 *   - GET  network/relais-agents, POST network/relais/:id/agents → network.read / network.update (admin : autorité centrale)
 *   - GET/POST/PUT/suspend/activate network/providers     → provider.manage (capacité unique)
 */
(function bootMarketNetwork(global) {
  function createInstance(root, { embedded = false, selectedMarket = null, requestImpl = null, providersOnly = false } = {}) {

  let mounting = false;

  function el(tag, className, value) {
    const node = global.document.createElement(tag);
    if (className) node.className = className;
    if (value != null) node.textContent = String(value);
    return node;
  }

  async function request(url, options = {}) {
    if(requestImpl)return requestImpl(url,options);
    const response = await global.fetch(url, {
      method: options.method || 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(options.body == null ? {} : { 'Content-Type': 'application/json' }),
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || `HTTP ${response.status}`);
      error.status = response.status;
      error.code = body.code || null;
      throw error;
    }
    return body;
  }

  function marketFromContext(context) {
    const contract = global.KomerceAdminContext;
    if (!contract || typeof contract.resolveExplicitMarket !== 'function') {
      throw new Error('CANONICAL_MARKET_CONTEXT_UNAVAILABLE');
    }
    const search = embedded && selectedMarket != null
      ? '?market=' + encodeURIComponent(selectedMarket)
      : global.location.search;
    return contract.resolveExplicitMarket(context, search).marketCode;
  }

  function pill(value, active = false) {
    return el('span', `kmc-team-pill${active ? ' is-active' : ''}`, value);
  }

  async function resolveMarketCode() {
    // Only trust a market marked after a successful server-side network.read GET
    // from the authorized, market-scoped minimal shell.
    if (!embedded && root.dataset.networkOnlyMarket) return root.dataset.networkOnlyMarket;
    const context = await request('/api/admin/dashboard/context');
    return marketFromContext(context);
  }

  // ── Relais ──────────────────────────────────────────────────────────

  const counted = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

  function renderRelaisCreateForm(marketCode, canCreate, refresh, islandOptions = [], existing = null) {
    if (!canCreate) return null;
    const card = el('article', 'kmc-team-invite');
    card.appendChild(el('strong', '', existing?'Modifier le relais':'Ajouter un relais'));
    card.appendChild(el('p', 'kmc-team-help', existing?'Vérifiez les coordonnées avant de modifier.':'Un relais nouvellement créé est actif immédiatement — vérifiez les coordonnées avant de valider.'));

    const fields = [
      ['name', 'Nom du relais', true],
      ['agent_name', 'Agent responsable', true],
      ['phone', 'Téléphone', true],
      ['address', 'Adresse', true],
      ...(islandOptions.length ? [] : [['zone', 'Ville / zone', true]]),
    ];
    const inputs = {};
    const grid = el('div', 'kmc-team-capabilities');
    fields.forEach(([key, label, required]) => {
      const wrap = el('label', 'kmc-team-capability');
      wrap.style.display = 'grid';
      wrap.style.gridTemplateColumns = '1fr';
      const span = el('span', '', label + (required ? ' *' : ''));
      const input = global.document.createElement('input');
      input.type = 'text';
      input.className = 'kmc-team-input';
      input.required = !!required;
      if(existing)input.value=existing[key]??'';
      inputs[key] = input;
      wrap.appendChild(span);
      wrap.appendChild(input);
      grid.appendChild(wrap);
    });
    // Marché insulaire : île obligatoire, valeurs admises par le routage (island_routing, source serveur).
    let islandSelect = null;
    if (islandOptions.length) {
      const wrap = el('label', 'kmc-team-capability');
      wrap.style.display = 'grid';
      wrap.style.gridTemplateColumns = '1fr';
      wrap.appendChild(el('span', '', 'Île *'));
      islandSelect = global.document.createElement('select');
      islandSelect.className = 'kmc-team-input';
      islandSelect.required = true;
      islandSelect.dataset.islandSelect = '';
      const placeholder = el('option', '', 'Choisir une île');
      placeholder.value = '';
      islandSelect.appendChild(placeholder);
      islandOptions.forEach((code) => {
        const option = el('option', '', code);
        option.value = code;
        islandSelect.appendChild(option);
      });
      if(existing)islandSelect.value=existing.island_code??'';
      wrap.appendChild(islandSelect);
      grid.appendChild(wrap);
    }
    card.appendChild(grid);

    const submit = el('button', 'kmc-workspace-action', existing?'Enregistrer les modifications':'Créer le relais');
    submit.type = 'button';
    card.appendChild(submit);

    const result = el('div', 'kmc-team-invite-result');
    result.hidden = true;
    card.appendChild(result);

    submit.addEventListener('click', async () => {
      if (!inputs.name.value.trim() || !inputs.agent_name.value.trim() || !inputs.phone.value.trim() || !inputs.address.value.trim()) {
        result.hidden = false;
        result.textContent = 'Nom, agent, téléphone et adresse sont obligatoires.';
        return;
      }
      if (!islandSelect && !inputs.zone.value.trim()) { result.hidden=false; result.textContent='La ville ou zone de livraison est obligatoire.'; return; }
      if (islandSelect && !islandSelect.value) {
        result.hidden = false;
        result.textContent = 'L’île du relais est obligatoire.';
        return;
      }
      submit.disabled = true;
      submit.textContent = existing?'Modification…':'Création…';
      result.hidden = true;
      try {
        await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais`+(existing?'/'+encodeURIComponent(existing.id):''), {
          method: existing?'PUT':'POST',
          body: {
            name: inputs.name.value.trim(),
            agent_name: inputs.agent_name.value.trim(),
            phone: inputs.phone.value.trim(),
            address: inputs.address.value.trim(),
            ...(islandSelect ? { island_code: islandSelect.value } : { zone: inputs.zone.value.trim() }),
          },
        });
        await refresh();
      } catch (error) {
        result.hidden = false;
        result.textContent = `${error.message}${error.code ? ` · ${error.code}` : ''}`;
        submit.disabled = false;
        submit.textContent = existing?'Enregistrer les modifications':'Créer le relais';
      }
    });

    return card;
  }

  function renderRelaisItem(relais, marketCode, canUpdate, canSuspend, refresh, agents = [], islandOptions = [], canInvite = false) {
    const card = el('article', 'kmc-team-member');
    const head = el('div', 'kmc-team-member-head');
    const copy = el('div', 'kmc-team-member-copy');
    copy.appendChild(el('strong', '', relais.name));
    copy.appendChild(el('small', '', `${relais.agent_name || ''} · ${relais.phone || ''} · ${relais.address || ''}`));
    head.appendChild(copy);
    head.appendChild(pill(relais.is_active ? 'Actif' : 'Suspendu', relais.is_active));
    card.appendChild(head);

    if(canUpdate){const edit=el('details');edit.appendChild(el('summary','','Modifier les coordonnées'));edit.appendChild(renderRelaisCreateForm(marketCode,true,refresh,islandOptions,relais));card.appendChild(edit);}
    if (relais.is_active && canInvite && requestImpl) {
      const form=el('details');form.appendChild(el('summary','','Inviter un nouvel agent relais'));
      const inputs={};
      for(const [key,label,type] of [['full_name','Nom complet','text'],['email','Email professionnel','email'],['phone','Téléphone (facultatif)','tel']]){
        const wrap=el('label','kmc-team-capability',label),input=global.document.createElement('input');
        input.type=type;input.className='kmc-team-input';wrap.appendChild(input);form.appendChild(wrap);inputs[key]=input;
      }
      const submit=el('button','kmc-workspace-action','Créer et inviter'),status=el('p','kmc-team-help');
      submit.type='button';status.setAttribute('role','status');
      submit.addEventListener('click',async()=>{
        const body=Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value.trim()]));
        if(!body.full_name||!body.email||!global.confirm('Créer uniquement un agent pour le relais '+relais.name+' ? Le destinataire choisira son mot de passe.'))return;
        submit.disabled=true;
        try{
          const result=await request('/api/market-delegation/markets/'+encodeURIComponent(marketCode)+'/network/relais/'+encodeURIComponent(relais.id)+'/agents/invite',{method:'POST',body});
          global.alert(result.invitation_sent===true?'Identité créée et invitation confiée au service email. Réception non prouvée.':'Identité créée. Envoi de l’invitation non confirmé ; faire vérifier par l’Admin, sans recréer le compte.');
          await refresh();
        }catch(e){status.textContent=e.message;submit.disabled=false;}
      });
      form.appendChild(submit);form.appendChild(status);card.appendChild(form);
    }
    if (relais.is_active && canUpdate && agents.length) {
      const row = el('div', 'kmc-team-form-row');
      const select = global.document.createElement('select');
      select.className = 'kmc-team-input';
      select.dataset.agentSelect = '';
      const placeholder = el('option', '', 'Rattacher un agent relais…');
      placeholder.value = '';
      select.appendChild(placeholder);
      agents.forEach((a) => {
        const option = el('option', '', `${a.full_name || a.email}${a.relais_id === relais.id ? ' (rattaché)' : ''}`);
        option.value = a.id;
        select.appendChild(option);
      });
      const assign = el('button', 'kmc-workspace-action is-secondary', 'Rattacher');
      assign.type = 'button';
      assign.addEventListener('click', async () => {
        if (!select.value) return;
        assign.disabled = true;
        try {
          await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais/${encodeURIComponent(relais.id)}/agents`, { method: 'POST', body: { user_id: select.value } });
          await refresh();
        } catch (error) {
          global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`);
          assign.disabled = false;
        }
      });
      row.appendChild(select);
      row.appendChild(assign);
      card.appendChild(row);
    }

    if ((relais.is_active && canSuspend) || (!relais.is_active && canUpdate)) {
      const action = el(
        'button',
        'kmc-workspace-action is-secondary',
        relais.is_active ? 'Suspendre' : 'Réactiver'
      );
      action.type = 'button';
      action.addEventListener('click', async () => {
        action.disabled = true;
        try {
          const endpoint = relais.is_active ? 'suspend' : 'activate';
          await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais/${encodeURIComponent(relais.id)}/${endpoint}`, { method: 'POST' });
          await refresh();
        } catch (error) {
          global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`);
          action.disabled = false;
        }
      });
      card.appendChild(action);
    }
    return card;
  }

  // ── Prestataires ────────────────────────────────────────────────────

  function renderProviderCreateForm(marketCode, canManage, refresh, existing = null) {
    if (!canManage) return null;
    const card = el('article', 'kmc-team-invite');
    card.appendChild(el('strong', '', existing?'Modifier le prestataire':'Ajouter un prestataire'));

    const row = el('div', 'kmc-team-form-row');
    const name = global.document.createElement('input');
    name.type = 'text';
    name.className = 'kmc-team-input';
    const phone = global.document.createElement('input');
    phone.type = 'text';
    phone.className = 'kmc-team-input';
    if(existing){name.value=existing.name??'';phone.value=existing.phone??'';}
    for (const [text, input] of [['Nom du prestataire', name], ['Téléphone', phone]]) {
      const field = el('label', 'kmc-team-capability');
      field.style.display = 'grid';
      field.style.gridTemplateColumns = '1fr';
      field.append(el('span', '', text), input);
      row.appendChild(field);
    }
    card.appendChild(row);

    const submit = el('button', 'kmc-workspace-action', existing?'Enregistrer les modifications':'Ajouter');
    submit.type = 'button';
    card.appendChild(submit);

    const result = el('div', 'kmc-team-invite-result');
    result.hidden = true;
    card.appendChild(result);

    submit.addEventListener('click', async () => {
      if (!name.value.trim() || !phone.value.trim()) {
        result.hidden = false;
        result.textContent = 'Nom et téléphone sont obligatoires.';
        return;
      }
      submit.disabled = true;
      submit.textContent = existing?'Modification…':'Ajout…';
      result.hidden = true;
      try {
        await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers`+(existing?'/'+encodeURIComponent(existing.id):''), {
          method: existing?'PUT':'POST',
          body: { name: name.value.trim(), phone: phone.value.trim() },
        });
        await refresh();
      } catch (error) {
        result.hidden = false;
        result.textContent = `${error.message}${error.code ? ` · ${error.code}` : ''}`;
        submit.disabled = false;
        submit.textContent = existing?'Enregistrer les modifications':'Ajouter';
      }
    });

    return card;
  }

  const PROVIDER_STATUS_LABEL = Object.freeze({
    pending: 'En attente d’activation',
    active: 'Actif',
    suspended: 'Suspendu',
  });

  function renderProviderItem(provider, marketCode, canManage, refresh) {
    const card = el('article', 'kmc-team-member');
    const head = el('div', 'kmc-team-member-head');
    const copy = el('div', 'kmc-team-member-copy');
    copy.appendChild(el('strong', '', provider.name));
    copy.appendChild(el('small', '', provider.phone || ''));
    head.appendChild(copy);
    head.appendChild(pill(PROVIDER_STATUS_LABEL[provider.status] || provider.status, provider.status === 'active'));
    card.appendChild(head);

    if (canManage) {
      const edit=el('details');edit.appendChild(el('summary','','Modifier les coordonnées'));edit.appendChild(renderProviderCreateForm(marketCode,true,refresh,provider));card.appendChild(edit);
      const actions = el('div', 'kmc-team-actions');
      if (provider.status !== 'active') {
        const activate = el('button', 'kmc-workspace-action is-secondary', 'Activer');
        activate.type = 'button';
        activate.addEventListener('click', async () => {
          activate.disabled = true;
          try {
            await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers/${encodeURIComponent(provider.id)}/activate`, { method: 'POST' });
            await refresh();
          } catch (error) {
            global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`);
            activate.disabled = false;
          }
        });
        actions.appendChild(activate);
      }
      if (provider.status !== 'suspended') {
        const suspend = el('button', 'kmc-workspace-action is-secondary', 'Suspendre');
        suspend.type = 'button';
        suspend.addEventListener('click', async () => {
          suspend.disabled = true;
          try {
            await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers/${encodeURIComponent(provider.id)}/suspend`, { method: 'POST' });
            await refresh();
          } catch (error) {
            global.alert(`${error.message}${error.code ? ` · ${error.code}` : ''}`);
            suspend.disabled = false;
          }
        });
        actions.appendChild(suspend);
      }
      card.appendChild(actions);
    }
    return card;
  }

  // ── Montage ─────────────────────────────────────────────────────────

  async function mountNetwork() {
    if (mounting || root.querySelector('[data-market-network]') || !root.classList.contains('kmc-workspace')) return;
    mounting = true;
    try {
      const marketCode = await resolveMarketCode();
      if (!marketCode) return;

      let relaisData = null;
      let relaisError = providersOnly ? 'absent' : null;
      if(!providersOnly)try {
        relaisData = await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais`);
      } catch (error) {
        if (error.status === 403) relaisError = 'absent';
        else relaisError = error;
      }

      let providersData = null;
      let providersError = null;
      try {
        providersData = await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/providers`);
      } catch (error) {
        if (error.status === 403) providersError = 'absent';
        else providersError = error;
      }

      // Ni relais ni prestataires visibles pour cet acteur : aucune section,
      // jamais une section grisée (doctrine).
      if (relaisError === 'absent' && providersError === 'absent') return;

      const section = el('section', 'kmc-section kmc-team-section');
      section.id = 'market-network';
      section.dataset.marketNetwork = '';
      section.appendChild(el('h2', 'kmc-section-title', providersOnly?'Prestataires':'Réseau local'));
      section.appendChild(el('p', 'kmc-workspace-note', providersOnly?'Prestataires rattachés à ce marché.':'Relais et prestataires rattachés à ce marché. Un relais suspendu reste dans l’historique mais ne reçoit plus de nouvelles affectations.'));

      const refresh = async () => {
        section.remove();
        await mountNetwork();
      };

      // Grammaire V44 (gestion) : registre (relais, prestataires) + un seul atelier actif (creation), marche herite.
      const V = global.KomerceV44Interaction;
      const bench = el('div', 'kmc-market-workbench');
      bench.dataset.v44Grammar = 'gestion';
      const registry = el('div', 'kmc-market-registry');
      const atelier = V.createAtelier({ title: `Atelier · réseau local (${marketCode})`, emptyText: 'Choisissez une action dans le registre pour ouvrir son atelier ici.' });
      bench.append(registry, atelier.element);
      const opener = (label, id, build) => {
        const bar = el('div', 'kmc-market-actions');
        bar.appendChild(V.actionButton(label, () => { atelier.open(id, build); }));
        return bar;
      };

      if (relaisData) {
        const canCreate = (relaisData.actor_capabilities || []).includes('network.create');
        const canUpdate = (relaisData.actor_capabilities || []).includes('network.update');
        const canSuspend = (relaisData.actor_capabilities || []).includes('network.suspend');

        const summary = el('div', 'kmc-team-summary');
        summary.appendChild(pill('Relais', true));
        summary.appendChild(pill(counted((relaisData.relais || []).filter(r => r.is_active).length, 'actif')));
        summary.appendChild(pill(counted((relaisData.relais || []).filter(r => !r.is_active).length, 'suspendu')));
        const buildRelais = () => renderRelaisCreateForm(marketCode, canCreate, refresh, relaisData.island_options || []);
        const relaisRegistry = registry;
        relaisRegistry.appendChild(summary);
        if (canCreate) relaisRegistry.appendChild(opener('+ Ajouter un relais', 'relais', buildRelais));

        let agents = [];
        if (canUpdate) {
          try {
            agents = (await request(`/api/market-delegation/markets/${encodeURIComponent(marketCode)}/network/relais-agents`)).agents || [];
          } catch (_) { agents = []; }
        }

        const list = el('div', 'kmc-team-list');
        if (!(relaisData.relais || []).length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun relais dans ce marché.'));
        (relaisData.relais || []).forEach(r => list.appendChild(renderRelaisItem(r, marketCode, canUpdate, canSuspend, refresh, agents, relaisData.island_options || [],relaisData.can_invite_agent===true)));
        relaisRegistry.appendChild(list);
      } else if (relaisError && relaisError !== 'absent') {
        section.appendChild(el('div', 'kmc-team-empty', `${relaisError.message}${relaisError.code ? ` · ${relaisError.code}` : ''}`));
      }

      if (providersData) {
        const canManage = (providersData.actor_capabilities || []).includes('provider.manage');

        const summary = el('div', 'kmc-team-summary');
        summary.id = 'market-providers';
        summary.dataset.marketProviders = '';
        summary.appendChild(pill('Prestataires', true));
        summary.appendChild(pill(counted((providersData.providers || []).filter(p => p.status === 'active').length, 'actif')));
        summary.appendChild(pill(`${(providersData.providers || []).filter(p => p.status === 'pending').length} en attente`));
        const buildProvider = () => renderProviderCreateForm(marketCode, canManage, refresh);
        const provRegistry = registry;
        provRegistry.appendChild(summary);
        if (canManage) provRegistry.appendChild(opener('+ Ajouter un prestataire', 'provider', buildProvider));

        const list = el('div', 'kmc-team-list');
        if (!(providersData.providers || []).length) list.appendChild(el('div', 'kmc-team-empty', 'Aucun prestataire dans ce marché.'));
        (providersData.providers || []).forEach(p => list.appendChild(renderProviderItem(p, marketCode, canManage, refresh)));
        provRegistry.appendChild(list);
      } else if (providersError && providersError !== 'absent') {
        section.appendChild(el('div', 'kmc-team-empty', `${providersError.message}${providersError.code ? ` · ${providersError.code}` : ''}`));
      }

      section.appendChild(bench);
      root.appendChild(section);
    } finally {
      mounting = false;
    }
  }

  if (!embedded) {
    const observer = new MutationObserver(() => { void mountNetwork(); });
    observer.observe(root, { childList: true, attributes: true, attributeFilter: ['class'] });
    void mountNetwork();
  }
  return Object.freeze({ mount: mountNetwork });
  }

  global.KomerceMarketNetwork = Object.freeze({
    mount: ({ root, marketCode = null, requestImpl = null, providersOnly = false } = {}) => {
      if (!root) throw new Error('market-network_root_missing');
      return createInstance(root, { embedded: true, selectedMarket: marketCode, requestImpl, providersOnly }).mount();
    },
  });
  const standalone = global.document && global.document.getElementById('market-autonomy-root');
  if (standalone) createInstance(standalone);
})(window);
