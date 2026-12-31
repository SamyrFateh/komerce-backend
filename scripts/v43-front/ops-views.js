/**
 * Rendu Supervision des opérations V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (ops-reference.js, généré par
 * scripts/v43-front-build.js, provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de ops-reader.js. Ici : refus par rôle et par
 * marché, sélecteur de marché, état du détail. Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43OpsReader || require('./ops-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = '<div class="note" data-projection="non-projete">Non disponible : la lecture de la chaîne n’est pas fournie par le serveur pour ce marché.</div>';
  /** Instancie le module extrait sur l'état courant ; `filter` = { phase, health } du détail en cours. */
  function instance(s, filter) {
    const E = R().make(s, { esc }, s.market === 'ALL' ? 'Tous les marchés' : s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    const ref = root.V43OpsReference(E);
    E.phases = () => ref.phases();
    ref.select(filter.phase, filter.health);
    return { E, ref };
  }
  function canOpenOrder(s,reference){
    return typeof reference==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(reference)&&
      s.caps?.destinations?.includes('orders')&&
      (s.caps.role==='admin'&&s.caps.central===true||s.caps.role==='market_operator'&&s.caps.markets?.some(m=>m.market_code===s.market&&['dashboard.market.read','operations.read'].every(k=>m.capabilities?.includes(k))))&&
      s.drill?.rows?.filter(row=>row.ref===reference).length===1;
  }
  function bindOrderLinks(el,s){
    const detail=el.querySelector('.ops52-detail');
    if(!detail)return;
    for(const row of detail.querySelectorAll('tbody tr')){
      const cell=row.firstElementChild;
      const reference=cell?.textContent.trim();
      // The generated reference has a mock inline navigation command.
      // Remove only that command and bind the actual projected reference.
      row.querySelectorAll('[data-km-click]').forEach(button=>button.remove());
      if(!canOpenOrder(s,reference))continue;
      const button=el.ownerDocument.createElement('button');
      button.type='button';button.className='link km-record-identity';button.dataset.opsOrderRef=reference;
      button.textContent=reference;button.setAttribute('aria-label','Ouvrir la commande '+reference);
      cell.replaceChildren(button);
    }
    const cells=s.chain?.census?.cells;
    const empty=s.drill?.total===0||!!s.chain&&!Object.values(cells||{}).some(c=>Object.values(c||{}).some(n=>n>0));
    if(empty){
      const note=el.ownerDocument.createElement('p');note.setAttribute('role','status');note.textContent='Aucune commande à cette étape.';
      detail.append(note);const table=detail.querySelector('.sheet');if(table)table.hidden=true;
    }
    else if(s.drill?.total==null){
      const note=el.ownerDocument.createElement('p');note.setAttribute('role','status');
      note.textContent='Détail non disponible. Actualisez le périmètre avant de conclure à une file vide.';
      detail.append(note);
      const table=detail.querySelector('.sheet');if(table)table.hidden=true;
    }
  }
  function render(el, s, filter) {
    const { E, ref } = instance(s, filter);
    let heading = ref.heading();
    if (s.scopes.length > 1) heading = heading.replace(/<span class="pill">[^<]*<\/span>/, '<label class="pill">Marché <select id="market">' + s.scopes.map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc(c === 'ALL' ? 'Tous les marchés' : 'Marché ' + c) + '</option>').join('') + '</select></label>');
    heading = heading.replace('<h1>Opérations</h1>', '<h1>Chaîne opérationnelle</h1>');
    el.innerHTML = heading + (s.chain ? ref.body() : '<div class="panel"><h2>Où en sont les commandes ?</h2>' + NP + '</div>');
    // V44 uses the native horizontal six-phase supervision, not a second register.
    if (root.location && new URLSearchParams(root.location.search).get('v44_shell') === '1') {
      const flow = el.querySelector('.ops52-flow');
      if (flow) flow.dataset.v44PostLoad = '';
      bindOrderLinks(el,s);
    }
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    const d = s.drill;
    if (slot) slot.innerHTML = d && d.rows ? '<p class="muted" data-ops-shown>Lignes affichées : ' + esc(d.rows.length) + ' sur ' + esc(d.total == null ? 'Non disponible' : d.total) + ' (première page du serveur).</p>' : '';
    return E;
  }
  const api = { render, instance, canOpenOrder, bindOrderLinks };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43OpsViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
