/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */
(function(root){
'use strict';
root.V43PilotReference=function(E){
let role=E.role,market=E.market,page='pilot',period=E.period,drill=null;
const rights=E.rights,visibleMarkets=()=>E.visible,scopeName=()=>E.scopeLabel(),contextKey=()=>'';
const pages={pilot:["Pilotage","Décider des priorités et arbitrer les écarts."]};
const metrics={paid:['Ventes payées',()=>E.metric('paid'),'Commandes créées sur la période, portefeuille inclus','commerce.paid_sales_wallet_included','commerce'],
result:['Résultat économique',()=>E.metric('result'),'Mois en cours · provisoire','eco.period_result','eco'],
cash:['Flux clients documentés',()=>E.metric('cash'),'Sous-total journal · non exhaustif','finance.net_customer_cash','cash'],
alerts:['Exceptions critiques',()=>E.metric('alerts'),'Stock à l’instant · hors période','ops.critical_signals_open','action'],
blocked:['Commandes payées bloquées',()=>E.metric('blocked'),'Stock · à l’instant','ops.blocked_paid_orders','orders'],
delays:['Retards critiques expédition',()=>E.metric('delays'),'Stock · à l’instant','ops.critical_shipping_delays','shipping']};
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
metrics.paid[2]='Commandes créées sur la période, portefeuille inclus';
metrics.cash[0]='Encaissements nets attestés';
metrics.cash[2]='Journal daté · sous-total non exhaustif';
metrics.result[2]=E.resultSub();
for(const k of ['blocked']){if(!E.has(k)){metrics[k][1]=()=> 'Non certifié';metrics[k][2]='Calcul pas encore disponible';}}
function qtable(cols,rows){return `<div class="sheet"><table class="table v4-queue"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map((v,i)=>`<td>${i===r.length-1?v:esc(v)}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${cols.length}">Aucun dossier dans ce périmètre.</td></tr>`}</tbody></table></div>`;}
function compare(){if(market!=='ALL')return '';return panel('Comparatif des marchés autorisés',qtable(['Marché','Devise native','Exceptions critiques','Commandes bloquées','Décision'],visibleMarkets().map(m=>[E.markets[m][0],E.markets[m][1],E.compareAlerts(m),E.NP,E.NP])));}
function pilotV4(){return '<div class="v4-pilot">'+band('Priorités immédiates','Stocks · sans période')+cards(['alerts','blocked','delays'])+'<div class="v4-period-pair"><div>'+band('Flux de la période',period+' · cohorte / journal')+cards(['paid','cash'])+'</div><div>'+band('Résultat économique','Novembre UTC · indépendant')+cards(['result'])+'</div></div>'+panel('Clôture mensuelle',link(E.closureTitle(),E.closureNote(),'eco'))+compare()+'</div>';}
return {heading:()=>`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`,body:()=>pilotV4()};
};
})(typeof window!=='undefined'?window:globalThis);
