'use strict';
/* Généré depuis V43 R1. */
window.V43StockView=function(E){let tab=E.tab;const esc=E.esc,config={"tabs":["Disponible","Invendus"],"cols":["SKU / lot","État","Action attendue"]};
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function table(cols,rows){return `<table class="table"><thead><tr>${cols.map(c=>`<th>${c}</th>`).join('')}</tr></thead><tbody>${rows.map((r,i)=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-stock-tab="${esc(t)}">${t}</button>`).join('')}</div>`}
function businessTable(){const d=config;const t=tabs(d.tabs);return t+panel(tab,E.rows===null?'<p class="note">Lecture indisponible pour ce périmètre.</p>':table(d.cols,E.rows))+(E.note?'<p class="domain-note">'+esc(E.note)+'</p>':'');}
return `<div class="heading"><div class="grow"><h1>${esc("Stock local & invendus")}</h1><div class="sub">${esc("Suivi du stock local et des unités à traiter.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`+businessTable();};
