'use strict';
/* Généré depuis V43 R1. */
window.V43StockView=function(E){let tab=E.tab;const esc=E.esc,config={"tabs":["Disponible","Invendus"],"cols":["SKU / lot","État","Action attendue"]};
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-stock-tab="${esc(t)}">${t}</button>`).join('')}</div>`}
function infoRows(rows){return rows.map(([a,b])=>`<div class="field-row"><span>${esc(a)}</span><b>${esc(b??'—')}</b></div>`).join('');}
function businessTable(){const d=config;const t=tabs(d.tabs);return t+panel(tab,E.rows===null?'<p class="note">Lecture indisponible pour ce périmètre.</p>':'<div data-stock-results>'+listTable(d.cols,E.rows)+'</div>')+(E.note?'<p class="domain-note">'+esc(E.note)+'</p>':'');}
function listTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}<th>Action</th></tr></thead><tbody>${rows.map((r,i)=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}<td>${E.canOpen(i)?`<button class="open-row" data-b4-open="${i}">Ouvrir ↗</button>`:'—'}</td></tr>`).join('')}</tbody></table></div>`;};
function searchToolbar(){return `<div class="toolbar"><input id="list-search" type="search" value="${esc(E.search||'')}" maxlength="120" placeholder="Rechercher dans les dossiers…" aria-label="Rechercher dans les dossiers"><span id="match-count" class="muted" aria-live="polite">${esc(E.countLabel||'')}</span></div>`;}

return {list:()=>`<div class="heading"><div class="grow"><h1>${esc("Stock local & invendus")}</h1><div class="sub">${esc("Suivi du stock local et des unités à traiter.")}</div></div><span class="pill">${esc(E.scopeLabel)}</span><span class="pill">Maintenant</span></div>`+(E.rows===null?'':searchToolbar())+businessTable(),detail:()=>panel(esc(E.detailTitle),infoRows(E.detail)),rows:()=>listTable(config.cols,E.rows)};};
