/* Généré depuis V43 R1 gelée : B5. Ne pas éditer. */
(function(root){'use strict';
root.V43B5Reference=function(E){
const esc=E.esc;let tab=E.tab;
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function link(title,sub,to){return `<div class="line"><div class="grow"><div class="title">${title}</div><div class="muted">${sub}</div></div>${E.allowed(to)?`<button data-km-nav="${to}">Ouvrir →</button>`:'<span class="pill">Lecture seule</span>'}</div>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-b5-tab="${t}">${t}</button>`).join('')}</div>`}
function simpleTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
function l5ProvidersPage(){const rows=E.networkRows;if(!E.central)return panel('Fournisseurs',link('Sourcing','Sources et fournisseurs · gestion contextuelle','sourcing'));return tabs(['Réseau & relais','Fournisseurs','Transport','Certifications'])+(tab==='Réseau & relais'?panel('Réseau des marchés',(rows===null?E.notProjected():simpleTable(['Relais','Marché','Adresse','État'],rows))+link('Marchés & responsables','Créer, modifier et affecter les relais dans le dossier propriétaire','markets')):tab==='Fournisseurs'?panel('Fournisseurs et connecteurs',link('Sourcing Live','Sources, demandes et configuration','sourcing')):tab==='Transport'?panel('Transport et douane',link('Expéditions & douane','Dossiers, preuves et transporteurs','shipping')):panel('Certifications des prestataires', '<p>Registre des preuves documentées et décision runtime, en lecture seule.</p>'+(E.certificationRows===null?E.notProjected():simpleTable(['Prestataire','Capacité','Preuve','Décision runtime'],E.certificationRows))+'<p class="muted">Décisions du registre serveur /api/admin/providers/capabilities.</p>'));}
return {heading:()=>`<div class="heading"><div><h1>${esc(E.title)}</h1><div class="sub">${esc(E.subtitle)}</div></div></div>`,body:()=>l5ProvidersPage(),tab:()=>tab};
};
})(typeof window!=='undefined'?window:globalThis);
