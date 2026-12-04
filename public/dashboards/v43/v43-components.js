/* Généré depuis V43 R1 gelée. Ne pas éditer. */
(function(root){'use strict';
function panel(title,body){return `<section class="panel"><h2>${title}</h2>${body}</section>`}
function tabs(items,tab){return `<div class="tabs">${items.map(t=>`<button class="${tab===t?'on':''}" data-tab="${t}">${t}</button>`).join('')}</div>`}
const FINANCE_TABS=Object.freeze(['Synthèse','À valider','Garde cash','PSP','Rapprochements','Factures internes Hub','Clôtures & exports']);
function financeFlux(central){return panel('Flux financiers',"<div class=\"line\"><div class=\"grow\"><b>Garde cash</b><div class=\"muted\">Encaissements, dépôts et garde</div></div><button data-tab=\"Garde cash\">Ouvrir</button></div>"+(central?"<div class=\"line\"><div class=\"grow\"><b>Transactions PSP</b><div class=\"muted\">Captures et rapprochements</div></div><button data-tab=\"PSP\">Ouvrir</button></div>":"")+"<div class=\"line\"><div class=\"grow\"><b>Règlements fournisseurs et remboursements</b></div><button data-tab=\"À valider\">Ouvrir</button></div>"+(central?"<div class=\"line\"><div class=\"grow\"><b>Factures internes Hub</b><div class=\"muted\">Base analytique ECO, distincte du journal et du règlement</div></div><button data-tab=\"Factures internes Hub\">Ouvrir</button></div>":""));}
const api={panel,tabs,financeFlux,FINANCE_TABS};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V43Components=api;
})(typeof window!=='undefined'?window:globalThis);
