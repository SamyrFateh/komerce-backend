/**
 * Rendu Pilotage V43 : colle d'affichage. Le CORPS de la page vient du module extrait de la référence (pilot-reference.js, généré par scripts/v43-front-build.js,
 * provenance hachée) ; les valeurs viennent de l'adaptateur par les lecteurs purs de pilot-reader.js. Ici : refus par rôle et par marché, sélecteur de marché,
 * et « Autres actions » (ce qui sort de la maquette : horloges de décision du serveur). Aucun calcul, aucun geste d'écriture.
 */
(function (root) {
  'use strict';
  const R = () => root.V43PilotReader || require('./pilot-reader.js');
  const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NPT = '<div class="note" data-projection="non-projete">Non disponible : la lecture du pilotage n’est pas fournie par le serveur pour ce marché.</div>';
  const v = x => (x == null ? 'Non disponible' : esc(x));
  /** Jour lu dans le fuseau de la journée commerciale ; une valeur illisible reste visible telle quelle. */
  const day = (at, timeZone) => { const d = new Date(at ?? NaN); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('fr-FR', { timeZone: timeZone && !/^\d{4}-\d\d-\d\d$/.test(at) ? timeZone : 'UTC' }) : v(at); };
  function instance(s) {
    const E = R().make(s, { esc }, s.scope && s.scope.name ? s.scope.name : 'Marché ' + s.market);
    return { E, ref: root.V43PilotReference(E) };
  }
  function others(s) {
    if (!s.clocks) return '';
    const f = s.clocks.flow || {}, e = s.clocks.economic || {};
    return '<details><summary>Autres actions</summary><section class="panel"><h2>Horloges de décision</h2><div class="sheet"><table class="table"><tbody>'
      + '<tr><td>Flux : fenêtre</td><td data-pilot-flow>' + day(f.from, f.timezone) + ' → ' + day(f.to, f.timezone) + '</td></tr><tr><td>Flux : fuseau</td><td>' + v(f.timezone) + '</td></tr>'
      + '<tr><td>Résultat économique : début de période </td><td data-pilot-eco>' + day(e.period_start, f.timezone) + '</td></tr></tbody></table></div></section></details>';
  }
  // V44 Direction uses the same validated GET projection; the frozen V43
  // reference remains unchanged outside the V44 shell.
  // Display only: remove redundant KMF fractional zeroes, never round or
  // coerce the projected amount. The canonical reader keeps the full value.
  const compactKmf=value=>typeof value==='string'?value.replace(/,([0-9]+) KMF$/,(all,fraction)=>{
    const significant=fraction.replace(/0+$/,'');return (significant?','+significant:'')+' KMF';
  }):value;
  function direction(s,E) {
    const rights=new Set(s.caps?.destinations||[]);
    const jump=(page,label)=>rights.has(page)?'<button type="button" class="link" data-km-nav="'+esc(page)+'">'+esc(label)+'</button>':'';
    const panel=(name,body)=>'<section class="panel"><h2>'+esc(name)+'</h2>'+body+'</section>';
    const destinations={action:'Voir les alertes',orders:'Voir les commandes',ops:'Voir la chaîne',commerce:'Voir les ventes',cash:'Voir la finance',eco:'Voir le résultat économique'};
    const card=(label,value,note,page)=>'<div class="card v4-kpi"><div class="label">'+esc(label)+'</div><div class="value">'+esc(compactKmf(value))+'</div><div class="muted">'+esc(note)+'</div>'+jump(page,destinations[page]||'Consulter')+'</div>';
    const band=(name,note)=>'<div class="v4-period"><h2>'+esc(name)+'</h2><span class="muted">'+esc(note)+'</span></div>';
    const money=(entry)=>entry?.value==null||!entry.unit?'Non disponible':compactKmf(R().fmt(entry.value,entry.unit));
    const count=(entry)=>entry?.value==null?'Non disponible':entry.value;
    const table=(headers,rows)=>'<div class="sheet km-business-register"><table class="table km-business-table"><thead><tr>'+headers.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map((cell,i)=>'<td data-label="'+esc(headers[i])+'">'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
    const marketOperator=s.role==='market_operator';
    const title=marketOperator?(s.market==='ALL'?'Mes marchés':'Mon marché'):(s.market==='ALL'?'Pilotage global':'Pilotage du marché');
    const scope=s.market==='ALL'?'Tous les marchés autorisés':(s.scope?.name||'Marché '+s.market)+(s.scope?.currency?' · '+s.scope.currency:'');
    const heading='<div class="heading" data-v44-pilot-heading><div class="grow"><h1>'+esc(title)+'</h1><div class="sub">'+esc(scope)+'</div></div></div>';
    if(s.market==='ALL'){
      const rows=(s.comparison||[]).map(row=>[
        '<button type="button" class="link" data-pilot-market="'+esc(row.code)+'">'+esc(row.name||'Marché '+row.code)+'</button>',
        esc(row.currency||'Non disponible'),esc(money(row.paid)),esc(count(row.alerts)),esc(count(row.delays)),esc(row.blocked??'Non disponible'),
        esc(row.generatedAt?R().utc(row.generatedAt):'Non disponible')
      ]);
      const economic=(s.comparison||[]).map(row=>[esc(row.name||'Marché '+row.code),esc(row.result?.month?String(row.result.month).slice(0,7):'Non disponible'),esc(money(row.result)),esc({PROVISIONAL:'provisoire',NOT_RECONCILED:'non rapproché',MARKET_RESULT_NOT_RECONCILED:'non rapproché',FINAL:'définitif'}[row.result?.status]||'Non disponible')]);
      return heading+'<p class="muted" data-v44-pilot-scope-note>Exceptions et retards : stocks courants, ventes : période sélectionnée.</p>'+
        panel('Comparatif des marchés · '+s.period,table(['Marché','Devise native','Ventes payées','Exceptions critiques','Retards critiques','Payées bloquées','Lu le'],rows))+
        panel('Résultat économique mensuel · par marché',table(['Marché','Mois','Résultat natif','État du rapprochement'],economic))+
        '<p class="muted">Les montants restent dans leur devise native ; aucun total multidevise. Flux de caisse et détail des coûts accessibles par marché.</p>'+
        panel('Accès aux lecteurs',jump('action','Alertes')+' '+jump('orders','Commandes')+' '+jump('ops','Chaîne opérationnelle')+' '+jump('commerce','Commerce')+' '+jump('eco',marketOperator?'Atelier économique':'Finance & économie'));
    }
    return heading+(s.kpis?band('Priorités immédiates','Stocks · état courant')+
      '<div class="grid">'+card('Exceptions critiques',E.metric('alerts'),'Stock · instantané'+E.kpiFreshness(),'action')+card('Retards critiques expédition',E.metric('delays'),'Stock · instantané'+E.kpiFreshness(),'ops')+'</div>'+
      '<p class="muted" data-v44-pilot-scope-note>Commandes payées bloquées : <strong>'+esc(s.blocked??'Non disponible')+'</strong> · stock courant. '+jump('orders','Voir les commandes')+'</p>'+
      band('Flux de la période',s.period)+'<div class="grid">'+card('Ventes payées',E.metric('paid'),'Commandes créées sur la période, portefeuille inclus','commerce')+card('Encaissements nets attestés',E.metric('cash'),'Journal daté · sous-total non exhaustif','cash')+'</div>'+
      band('Résultat économique','Mois en cours, quelle que soit la période choisie')+'<div class="grid">'+card('Résultat économique',E.metric('result'),E.resultSub(),'eco')+'</div>'+
      '<section class="panel v44-pilot-closure"><h2>Clôture mensuelle · '+esc(E.closureTitle())+'</h2><p class="muted">'+esc(E.closureNote())+'</p>'+jump('eco','Consulter la clôture')+'</section>'
      :'<div class="panel">'+NPT+'</div>');
  }
  function render(el, s) {
    const { E, ref } = instance(s);
    if(['admin','market_operator'].includes(s.role)&&root.parent!==root&&root.location&&new URLSearchParams(root.location.search).get('v44_shell')==='1'){
      el.dataset.v44PilotPost='';
      el.innerHTML=direction(s,E);
      const slot=el.ownerDocument?.getElementById('other-actions');if(slot)slot.innerHTML=others(s).replace('<details><summary>Autres actions</summary>','').replace('</details>','').replace('Horloges de décision','Périodes et provenance');
      return E;
    }
    let heading = ref.heading();
    const pills = [...heading.matchAll(/<span class="pill">[^<]*<\/span>/g)];
    if (s.scopes.length > 1 && pills[0]) heading = heading.replace(pills[0][0], '<label class="pill">Marché <select id="market">' + ['ALL', ...s.scopes].map(c => '<option value="' + esc(c) + '"' + (c === s.market ? ' selected' : '') + '>' + esc(c === 'ALL' ? 'Tous les marchés autorisés' : 'Marché ' + c) + '</option>').join('') + '</select></label>');
    el.innerHTML = heading + (s.market === 'ALL'
      ? '<div class="note" data-projection="non-projete">Indicateurs consolidés : Non disponible. Le comparatif présente uniquement les lectures autorisées par marché.</div>' + ref.body()
      : s.kpis ? ref.body() : '<div class="panel"><h2>Pilotage</h2>' + NPT + '</div>');
    const slot = el.ownerDocument && el.ownerDocument.getElementById('other-actions');
    if (slot) slot.innerHTML = others(s);
    return E;
  }
  const api = { render, instance, others, direction };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43PilotViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
