'use strict';
/* Généré depuis V43 R1. */
window.V43RecordsView=function(E){let tab=E.tab;const esc=E.esc;
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function table(cols,rows){return `<table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r,i)=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}${E.list&&E.canOpen(i)?`<td><button class="open-row" data-record-row="${i}">Ouvrir ↗</button></td>`:E.list?'<td>—</td>':''}</tr>`).join('')}</tbody></table>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-record-tab="${esc(t)}">${t}</button>`).join('')}</div>`}
function infoRows(rows){return rows.map(([a,b])=>`<div class="field-row"><span>${esc(a)}</span><b>${esc(b??'—')}</b></div>`).join('');}
const headings={orders:()=>`<div class="heading"><div class="grow"><h1>${esc("Commandes")}</h1><div class="sub">${esc("Retrouver un dossier, comprendre son état et ses prochaines actions.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`,clients:()=>`<div class="heading"><div class="grow"><h1>${esc("Clients")}</h1><div class="sub">${esc("Identifier les comptes et leurs commandes, sans confondre compte et acheteur payé.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`};
return {heading:headings[E.id],panel,table,tabs,infoRows,labels:{"orders":["Synthèse","Articles","Paiements","Traçabilité"],"clients":["Synthèse","Commandes","Historique"]}};};
