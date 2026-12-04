/* Généré depuis V43 R1 gelée : B5. Ne pas éditer. */
(function(root){'use strict';
root.V43B5Reference=function(E){
const esc=E.esc;let tab=E.tab;
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function link(title,sub,to){return `<div class="line"><div class="grow"><div class="title">${title}</div><div class="muted">${sub}</div></div>${E.allowed(to)?`<button data-km-nav="${to}">Ouvrir →</button>`:'<span class="pill">Lecture seule</span>'}</div>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-b5-tab="${t}">${t}</button>`).join('')}</div>`}
function simpleTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
function l5Docs(){const groups=[['hub','Hub','PO, réception, KomBox et départ'],['relay','Relais','Réception, tri et remise'],['shipping','Transport','Manifestes et transit'],['sourcing','Sourcing','Sources et imports'],['catalog','Catalogue','Corrections globales et prix pays'],['eco','Économie','Centres de coûts et refacturation'],['cash','Finance','Journal et garde'],['markets','Marchés','Équipes, accès et réseau']];return panel('Procédures par responsabilité','<p><button type="button" class="link" data-b5-doc-guide>Consulter les procédures Komerce</button></p>'+groups.filter(x=>E.allowed(x[0])).map(([k,l,d])=>link(l,d,k)).join(''))+(E.central?panel('Recette guidée · staging uniquement','<p>Accès réservé à l’administration. Le cockpit Golden E2E existant reste la référence ; aucune recette n’est lancée depuis cette page.</p><button class="link" data-b5-golden>Accès au cockpit de recette</button>'):'');}
return {heading:()=>`<div class="heading"><div><h1>${esc(E.title)}</h1><div class="sub">${esc(E.subtitle)}</div></div></div>`,body:()=>l5Docs(),tab:()=>tab};
};
})(typeof window!=='undefined'?window:globalThis);
