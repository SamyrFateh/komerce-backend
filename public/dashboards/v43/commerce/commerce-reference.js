/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */
(function(root){
'use strict';
root.V43CommerceReference=function(E){
let role=E.role,market=E.market,page='commerce',period=E.period,drill=null;
const rights=E.rights,visibleMarkets=()=>E.visible,scopeName=()=>E.scopeLabel(),contextKey=()=>'';
const pages={commerce:["Commerce","Comprendre la demande, les ventes payées et l’assortiment."]};
const metrics={paid:['Ventes payées',()=>E.metric('paid'),'Commandes créées sur la période, portefeuille inclus','commerce.paid_sales_wallet_included','commerce'],
orders:['Commandes créées',()=>E.metric('orders'),'Flux sur la période','commerce.orders_created','orders'],
buyers:['Acheteurs payants',()=>E.metric('buyers'),E.buyersNote(),'clients.paid_buyers','clients'],
pendingPay:['Paiements en attente',()=>E.metric('pendingPay'),'File actuelle','ops.pending_payments','orders']};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function link(title,sub,to){return `<div class="line"><div class="grow"><div class="title">${title}</div><div class="muted">${sub}</div></div>${rights[role].includes(to)?`<button data-km-nav="${to}">Ouvrir →</button>`:'<span class="pill">Lecture seule</span>'}</div>`}
function band(t,d){return `<div class="v4-period"><h2>${t}</h2><span class="muted">${d}</span></div>`;}
function card(k){let m=metrics[k];return `<button class="card" data-km-metric="${k}"><div class="label">${m[0]}</div><div class="value ${k==='alerts'?'warn':''}">${m[1]()}</div><div class="muted">${m[2]}</div></button>`}
function cards(keys){return `<div class="grid">${keys.map(card).join('')}</div>`}
const oldCard=card;
card=k=>oldCard(k).replace('class="card"','class="card v4-kpi"').replace('</button>',`<div class="muted" style="font-size:10px;margin-top:6px">${k==='result'?'Mois UTC':k==='paid'||k==='cash'||k==='orders'?'Flux · '+period:'Stock / état courant'}${E.kpiFreshness()}</div></button>`);
const oldMetricCard=card;
card=k=>oldMetricCard(k).replace('data-km-metric="',`data-kpi="${k}" aria-expanded="${drill?.key===k&&drill?.context===contextKey()}" data-km-metric="`).replace('</button>','<div class="kpi-hint">'+(drill?.key===k&&drill?.context===contextKey()?'Réduire ↑':'Afficher le détail ↓')+'</div></button>');
function simpleTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
metrics.paid[2]='Commandes créées sur la période, portefeuille inclus';
for(const k of ['orders','pendingPay']){if(!E.has(k)){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Calcul pas encore disponible';}}
function commerceV4(){return band('Ventes et demande',period+' · commandes créées')+cards(['paid','orders','buyers'])+band('Points de vigilance','Stocks · maintenant')+cards(['pendingPay'])+panel('Assortiment · ventes lignes',(E.assortment().length?simpleTable(['Produit','Unités vendues','Valeur lignes'],E.assortment()):'<p class="note">Aucune vente sur cette période.</p>'))+panel('Décisions catalogue',link('Prix pays manquant','À vérifier dans le Catalogue','catalog')+link('Remboursements','Suivi dans Finance','orders'));}
return {heading:()=>`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`,body:()=>commerceV4()};
};
})(typeof window!=='undefined'?window:globalThis);
