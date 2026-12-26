/* Généré par scripts/v43-front-build.js depuis la référence gelée V43 R1 (statements repris par nom, transformations bornées : voir provenance.json). Ne pas éditer à la main. */
(function(root){
'use strict';
root.V43ActionReference=function(E){
let role=E.role,market=E.market,page='action',period=E.period,tab=E.tab||'';
const scopeName=()=>E.scopeLabel();
const pages={action:["Alertes & exceptions","Exceptions attribuées, prochaine action et preuve de clôture."]};
const esc=v=>String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function tabs(items){if(!tab||!items.includes(tab))tab=items[0];return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-tab="${t}">${t}</button>`).join('')}</div>`}
function qtable(cols,rows){return `<div class="sheet"><table class="table v4-queue"><thead><tr>${cols.map(c=>`<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${rows.length?rows.map(r=>`<tr>${r.map((v,i)=>`<td>${i===r.length-1?v:esc(v)}</td>`).join('')}</tr>`).join(''):`<tr><td colspan="${cols.length}">Aucun dossier dans ce périmètre.</td></tr>`}</tbody></table></div>`;}
const isSupervisor=()=>role==='admin';
const ownerName=o=>E.owner(o);
function exButton(e){return `<button class="open-row" data-v43-signal="${esc(e.id)}">Ouvrir ↗</button>`;}
function exContent(){let ts=isSupervisor()?['En cours','Déléguées','En retard','Historique']:['Mes exceptions','Historique'];let t=tabs(ts);if(tab==="En retard"||tab==="Déléguées")return t+panel(tab,'<p class="note" data-projection="non-projete">Non disponible : aucun indicateur serveur pour ce filtre.</p>');let a=E.rows().filter(e=>tab==='Historique'?['Résolu','Clos'].includes(e.status):!['Résolu','Clos'].includes(e.status));return t+panel(`${E.count(tab,a.length)} exception(s) · ${tab}`,qtable(['Réf.','Priorité','Marché','Motif','Propriétaire','Âge','État','Poste','Action'],a.map(e=>[e.id,e.priority,e.market,e.motif,ownerName(e.owner),e.age,e.status,E.post(e),exButton(e)])));}
return {heading:()=>`<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}</span></div>`,body:()=>exContent(),tab:()=>tab};
};
})(typeof window!=='undefined'?window:globalThis);
