'use strict';
/* Généré depuis V43 R1. */
window.V43RecordsView=function(E){let tab=E.tab;const esc=E.esc;
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function table(cols,rows){return `<table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r,i)=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-record-tab="${esc(t)}">${t}</button>`).join('')}</div>`}
function infoRows(rows){return rows.map(([a,b])=>`<div class="field-row"><span>${esc(a)}</span><b>${esc(b??'—')}</b></div>`).join('');}
const headings={orders:()=>`<div class="heading"><div class="grow"><h1>${esc("Commandes")}</h1><div class="sub">${esc("Retrouver un dossier, comprendre son état et ses prochaines actions.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`,clients:()=>`<div class="heading"><div class="grow"><h1>${esc("Clients")}</h1><div class="sub">${esc("Identifier les comptes et leurs commandes, sans confondre compte et acheteur payé.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`};
function listTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}<th>Action</th></tr></thead><tbody>${rows.map((r,i)=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}<td>${E.canOpen(i)?`<button class="open-row" data-b4-open="${i}">Ouvrir ↗</button>`:'—'}</td></tr>`).join('')}</tbody></table></div>`;};
function searchToolbar(){return `<div class="toolbar"><input id="list-search" type="search" value="${esc(E.search||'')}" maxlength="120" placeholder="Rechercher dans les dossiers…" aria-label="Rechercher dans les dossiers"><span id="match-count" class="muted" aria-live="polite">${esc(E.countLabel||'')}</span></div>`;}

return {heading:headings[E.id],panel,table,tabs,infoRows,listTable,searchToolbar,clientConfig:{"tabs":["Comptes","Activité récente"],"cols":["Compte","État","Dernière activité"]},labels:{"orders":["Synthèse","Articles","Paiements","Traçabilité"],"clients":["Synthèse","Commandes","Historique"]}};};
