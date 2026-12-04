/* Généré depuis V43 R1 gelée : B5. Ne pas éditer. */
(function(root){'use strict';
root.V43B5Reference=function(E){
const esc=E.esc;let tab=E.tab;
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function link(title,sub,to){return `<div class="line"><div class="grow"><div class="title">${title}</div><div class="muted">${sub}</div></div>${E.allowed(to)?`<button data-km-nav="${to}">Ouvrir →</button>`:'<span class="pill">Lecture seule</span>'}</div>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-b5-tab="${t}">${t}</button>`).join('')}</div>`}
function simpleTable(cols,rows){return `<div class="sheet"><table class="table"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;}
function l5Settings(){const rows=E.configRows;return tabs(E.central?['Marchés','Politiques et paiements','Devises']:['Marché','Politiques et paiements'])+(tab==='Marchés'||tab==='Marché'?panel('Référentiel marché · lecture',(rows===null?E.notProjected():simpleTable(['Code','Libellé','Date d’ouverture'],rows))+link('Marchés & responsables','Mandats et cycle de vie','markets')):tab==='Devises'?panel('Référentiel de devises',link('Prix & économie','Autorité FX et règles économiques','eco')):panel('Politiques de caisse et moyens de paiement','<p>Les politiques et plafonds sont consultés dans leurs espaces propriétaires. Aucun changement de configuration depuis cette vue.</p>'+link('Finance','Garde et rapprochements','cash')+link('Marchés','Préparation et mandat','markets')));}
const kmSettingsBase=l5Settings;
l5Settings=function(){if(!E.central)return kmSettingsBase();return panel('Politiques et paiements','<p>Référentiels centraux et politiques autorisées. Les décisions et montants restent dans leurs espaces propriétaires.</p>'+link('Marchés','Mandats, configuration et cycle de vie','markets')+link('Finance','Politiques de caisse, plafonds et paiements','cash')+link('Prix & économie','Référentiel de devises et autorité FX','eco'));};
return {heading:()=>`<div class="heading"><div><h1>${esc(E.title)}</h1><div class="sub">${esc(E.subtitle)}</div></div></div>`,body:()=>l5Settings(),tab:()=>tab};
};
})(typeof window!=='undefined'?window:globalThis);
