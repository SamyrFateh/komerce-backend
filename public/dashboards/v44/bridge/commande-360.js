(function(){
'use strict';
var $=function(id){return document.getElementById(id)},state={market:'',origin:'hub',phase:0,reference:'',caps:null};
const hub=[
['Boutique','Client','Le client choisit ses articles et confirme sa commande cash relais.','Une commande V2 existe, les lignes sont importées et rattachées au marché.','Client → Relais : la commande attend l’encaissement.','/boutique/?market={M}'],
['Encaisser','Relais','Le relais vérifie la commande et confirme les espèces reçues.','Encaissement unique, règlement lié à la commande.','Relais → Hub Achats : les articles importés peuvent être préparés.','/admin'],
['Préparer les achats','Hub · Achats','Le Hub crée les bons fournisseurs correspondant aux lignes.','Une PO par fournisseur / ligne attendue, sans doublon.','Achats → Direction Hub : les engagements sont soumis au visa.','/admin'],
['Viser les engagements','Direction Hub','La direction autorise les engagements.','Visa et justification rattachés à chaque PO.','Direction → Achats : exécution fournisseur autorisée selon les règles.','/admin'],
['Confirmer le fournisseur','Hub · Achats','Le Hub effectue la simulation d’achat fournisseur autorisée en local.','Exécution fournisseur suivie, sans paiement réel ni appel externe en mode local.','Achats → Finance / Direction : autorisation du règlement fournisseur.','/admin'],
['Autoriser le règlement','Direction Hub / Finance','Le responsable autorise le règlement fournisseur selon la chaîne native.','Autorisation tracée pour chaque PO.','Fournisseur → Réception Hub : les unités sont attendues.','/admin'],
['Réceptionner','Hub · Réception','Le Hub contrôle physiquement les articles fournisseur.','Quantités, conformité, unités et PO concordent.','Réception → Atelier KomBox : les unités sont prêtes à étiqueter.','/admin'],
['Constituer la KomBox','Hub · KomBox','Étiqueter, scanner les unités, peser et fermer la KomBox.','Unités exactes identifiées ; fermeture, poids et manifeste conservés.','KomBox → Expédition : transfert à la chaîne transport.','/admin'],
['Remettre au transitaire','Hub · Expédition','Créer le dossier d’expédition, attacher la KomBox et confirmer le départ.','Expédition liée à la commande, remise attestée.','Hub → Transitaire : prise en charge documentée.','/admin'],
['Acheminer','Transitaire','Effectuer les scans de garde et suivre l’acheminement international.','Historique de scans, tracking et arrivée.','Transitaire → Douane : présentation de l’expédition.','/admin'],
['Dédouaner','Direction / Douane','Enregistrer les documents, les contrôles et la mainlevée.','Mainlevée et livraison locale liées à l’expédition.','Douane → Relais : livraison autorisée.','/admin'],
['Réceptionner au relais','Relais','Scanner la KomBox et confirmer les unités reçues.','Réception conforme de chaque unité ; commande disponible.','Relais → Client : notification / disponibilité retrait.','/admin'],
['Remettre au client','Relais + Client','Vérifier le code client, scanner chaque unité et confirmer la remise.','Retrait unique, unités attendues collectées, sans double remise.','Relais → Client : commande remise, retour/SAV possible.','/admin'],
['Contrôler le SAV','Relais · SAV','Vérifier l’éligibilité des articles sans créer de litige.','Éligibilité des articles vérifiée, aucune demande SAV inventée.','Commande → Historique : traçabilité complète.','/admin']];
const local=[
['Boutique','Client','Le client commande un article réellement disponible en stock local.','Commande V2 avec source de fulfillment LOCAL_STOCK et marché cohérent.','Client → Réservation de stock : affectation des unités disponibles.','/boutique/?market={M}'],
['Encaisser','Relais','Le relais confirme le paiement cash, ou la modalité réellement prévue.','Paiement validé une fois, commande liée au marché.','Relais → Stock local : préparation autorisée.','/admin'],
['Réserver le stock','Stock local','Réserver la quantité nécessaire à la commande sans dépasser la disponibilité.','Allocation liée à la ligne, pas de double réservation.','Stock local → Préparateur du marché.','/admin'],
['Préparer le retrait','Relais / Logistique locale','Préparer les unités et, si nécessaire, les acheminer vers le relais choisi.','Unités exactes, emplacement et disponibilité attestés.','Préparation → Relais : réception ou mise à disposition.','/admin'],
['Remettre au client','Relais + Client','Vérifier le code de retrait et confirmer la remise des unités.','Décrément exact du stock, remise unique et commande clôturée.','Relais → Client : l’achat est remis.','/admin'],
['Retours et SAV','Relais · SAV','Vérifier l’éligibilité des articles et la traçabilité.','Contrôle d’éligibilité et historique sans dossier fictif.','Commande → Historique : chaîne locale terminée.','/admin']];

var titles=['Responsable de marché','Moteur ECO','Passer la commande','Parcours Local / Hub','Retrait et SAV'];
var descriptions=[
'Le responsable de marché prépare le cadre opérationnel : habilitations, équipes, relais, fournisseurs, offre commerciale et périmètre du marché.',
'Le moteur ECO est configuré avant la première commande : centres de coûts, postes, budgets, engagements, charges, politique, simulation et ouverture effective quand elle est autorisée.',
'Le client ouvre la boutique réelle, choisit ses articles et passe une commande. La référence V2 devient le fil rouge de la recette.',
'L’origine de chaque ligne détermine les métiers impliqués. Une commande mixte garde une seule référence et deux branches de traitement.',
'Les unités sont remises au client, le retrait est vérifié puis le contrôle SAV clôt la lecture du parcours.'
];
var items=[
['Vérifier le marché et son responsable','Contrôler les habilitations et le périmètre KM/CM/CG','Contrôler l’organisation, les équipes, les relais et l’offre disponible'],
['Vérifier centres de coûts et postes','Vérifier budgets, engagements, charges et politique ECO','Exécuter la simulation native en lecture seule et vérifier la décision d’ouverture'],
['Ouvrir la boutique du marché','Choisir les articles locaux et/ou importés selon la disponibilité réelle','Confirmer le panier puis relever la référence V2 de la commande'],
['Identifier les lignes et leurs origines','Suivre chaque préparation, réception, transfert et scan natif','Rapprocher les branches de la même commande avant le retrait'],
['Vérifier la réception au relais','Vérifier le code client, les unités et la remise effective','Consulter le SAV sans créer de litige de démonstration']
];
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function go(path){var a=document.createElement('a');a.href=path;a.target='_blank';a.rel='noopener';a.click()}
function eligible(m){if(!state.caps)return false;var c=state.caps;if(c.role==='admin'&&c.central===true)return true;return c.role==='market_operator'&&Array.isArray(c.markets)&&c.markets.some(function(x){return x.market_code===m&&Array.isArray(x.capabilities)&&x.capabilities.includes('operations.read')})}
function marketCodes(c){return [...new Set((c.markets||[]).filter(function(x){return /^[A-Z]{2}$/.test(x.market_code)&&eligible(x.market_code)}).map(function(x){return x.market_code}))]}
function ecoAllowed(){var c=state.caps;if(!c)return false;if(c.role==='admin'&&c.central===true)return true;return (c.markets||[]).some(function(x){return x.market_code===state.market&&(x.capabilities||[]).includes('pricing.read')})}
function stages(){
var m=encodeURIComponent(state.market), prep=[
[titles[0],'Responsable de marché',descriptions[0],items[0].join(' · '),'Marché → ECO','/admin#page=pilot&market='+m],
[titles[1],'Responsable marché / ECO',descriptions[1],items[1].join(' · '),'ECO → Boutique','/admin/workspaces/pricing?market='+m]];
var flow=state.origin==='local'?local:state.origin==='mixte'?[...hub.slice(0,2),...local.slice(2,4).map(x=>['Local · '+x[0],...x.slice(1)]),...hub.slice(2,12).map(x=>['Hub · '+x[0],...x.slice(1)]),...hub.slice(12)]:hub;
return prep.concat(flow);
}
// Only project destinations already granted by the session. No role impersonation.
function stageDestination(x){
var name=x[0].replace(/^(Local|Hub) · /,'');
return ({'Responsable de marché':'pilot','Moteur ECO':'eco','Encaisser':'cash','Préparer les achats':'hub','Viser les engagements':'hub','Confirmer le fournisseur':'hub','Autoriser le règlement':'cash','Réceptionner':'hub','Constituer la KomBox':'hub','Remettre au transitaire':'shipping','Acheminer':'shipping','Dédouaner':'shipping','Réceptionner au relais':'relay','Remettre au client':'relay','Contrôler le SAV':'relay','Réserver le stock':'stock','Préparer le retrait':'stock','Retours et SAV':'relay'})[name];
}
function stageUrl(x){
var m=encodeURIComponent(state.market),d=stageDestination(x);
if(x[0]==='Boutique')return x[5].replace('{M}',m);
if(!d||!state.caps.destinations.includes(d))return '';
if(d==='eco')return ecoAllowed()?x[5]:'';
return '/admin#page='+d+'&market='+m;
}
function observationUrl(){return '/dashboards/v43/orders/index.html?observe='+encodeURIComponent(state.reference)+'&market='+encodeURIComponent(state.market)}
let proofEpoch=0;
function clearProof(){proofEpoch++;state.reference='';$('referenceBadge').textContent='Aucune commande associée';$('proof').textContent='';$('observeLink').hidden=true;}
async function verifyReference(){
 const ref=$('orderRef').value.trim().toUpperCase(),market=state.market;
 clearProof();const epoch=proofEpoch;
 if(!eligible(market)||!new RegExp('^'+market+'-[A-Z0-9_-]{3,76}$').test(ref)){$('proof').textContent='Référence V2 du marché autorisé attendue.';return;}
 $('proof').textContent='Lecture serveur en cours…';
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
 try{
 const r=await fetch('/api/admin/entities/orders/'+encodeURIComponent(ref),{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal});
 if(!r.ok)throw Error('Lecture indisponible ('+r.status+').');
 const data=await r.json();if(epoch!==proofEpoch||market!==state.market||!eligible(market))return;
 if(data.order?.reference!==ref||data.order?.market?.code!==market)throw Error('Contexte de commande non confirmé.');
 state.reference=ref;$('referenceBadge').textContent=ref+' · identité confirmée';
 $('proof').textContent='État serveur : '+String(data.order.status||'non fourni')+' · règlement : '+String(data.order.payment?.status||'non fourni')+'. Aucune étape certifiée.';
 $('observeLink').href=observationUrl();$('observeLink').hidden=false;
 }catch(e){if(epoch===proofEpoch)$('proof').textContent='Commande non vérifiée. '+e.message;}finally{clearTimeout(timer);}
}
function phaseInfo(){
var a=stages(),p=state.phase,x=a[p],m=encodeURIComponent(state.market),url=stageUrl(x);
var action=!url?'<p class="notice">Ce poste relève d’un autre acteur ou n’est pas autorisé pour votre session. Consultez la recette détaillée.</p>': '<a class="action primary" target="_blank" rel="noopener" href="'+esc(url)+'">'+(url==='/admin'?'Ouvrir mon poste autorisé':'Ouvrir l’écran concerné')+' ↗</a>';
return '<div class="step-progress"><span style="width:'+Math.round((p+1)/a.length*100)+'%"></span></div><div class="eyebrow">INTERVENTION '+(p+1)+' / '+a.length+'</div><h2>'+esc(x[0])+'</h2><span class="roles">'+esc(x[1])+'</span><div class="split"><div class="tile"><h3>Ce que je fais</h3><p>'+esc(x[2])+'</p></div><div class="tile"><h3>Ce que Komerce doit prouver</h3><p>'+esc(x[3])+'</p></div></div><div class="tile transfer"><h3>Transmission entre métiers</h3><p>'+esc(x[4])+'</p></div><p class="muted">Exploration uniquement : aucun statut PASS. Ce guide n’ajoute pas d’articles au panier.</p><div class="actions">'+action+'<a class="action" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?market='+m+'">Consulter les commandes ↗</a><a class="action" target="_blank" rel="noopener" href="/dashboards/v43/orders/index.html?parcours=commande&market='+m+'">Recette détaillée et observations ↗</a></div><div class="actions"><button id="prev" '+(p===0?'disabled':'')+'>← Précédent</button><button id="next" '+(p===a.length-1?'disabled':'')+'>Intervention suivante →</button></div><p>Prochaine intervention : '+esc(a[p+1]?.[0]||'Fin de l’exploration')+'</p>';
}
function render(){
if(!eligible(state.market))return;
document.querySelectorAll('[data-circuit]').forEach(function(b){b.disabled=false;b.setAttribute('aria-pressed',String(b.dataset.circuit===state.origin));});
$('detail').hidden=false;$('dossier').hidden=false;
$('phases').innerHTML=stages().map(function(t,i){return '<button data-phase="'+i+'" class="'+(i===state.phase?'active':'')+'" aria-current="'+(i===state.phase?'step':'false')+'"><small>Étape '+(i+1)+'</small><b>'+esc(t[0])+'</b></button>'}).join('');
$('detail').innerHTML=phaseInfo();$('returnPost').href='/admin#page=pilot&market='+encodeURIComponent(state.market);$('journeyProgress').textContent=(state.phase+1)+' / '+stages().length+' interventions · exploration';
$('phases').querySelectorAll('button').forEach(function(b){b.addEventListener('click',function(){state.phase=+b.dataset.phase;render()})});
var prev=$('prev');if(prev)prev.addEventListener('click',function(){state.phase=Math.max(0,state.phase-1);render()});
var n=$('next');if(n)n.addEventListener('click',function(){state.phase=Math.min(stages().length-1,state.phase+1);render()});
}
document.querySelectorAll('[data-circuit]').forEach(function(b){b.addEventListener('click',function(){if($('origin').disabled)return;$('origin').value=b.dataset.circuit;$('origin').dispatchEvent(new Event('change'));})});
$('retry').addEventListener('click',load);
$('origin').addEventListener('change',function(){state.origin=this.value;state.phase=0;render()});
$('market').addEventListener('change',function(){state.market=this.value;state.phase=0;clearProof();$('orderRef').value='';render()});
$('keepRef').addEventListener('click',verifyReference);
$('orderRef').addEventListener('input',clearProof);
async function load(){
clearProof();
document.querySelectorAll('[data-circuit]').forEach(function(b){b.disabled=true;});state.caps=null;state.market='';$('error').textContent='';$('retry').hidden=true;$('market').disabled=true;$('origin').disabled=true;$('keepRef').disabled=true;$('detail').hidden=true;$('dossier').hidden=true;$('phases').replaceChildren();$('market').replaceChildren(new Option('Vérification en cours…',''));$('scope').textContent='Chargement des autorisations serveur…';
var controller=new AbortController(),timer=setTimeout(function(){controller.abort()},10000);
try{var r=await fetch('/api/market-delegation/session/capabilities',{credentials:'same-origin',cache:'no-store',signal:controller.signal});if(r.status===401)throw Error('Session expirée : reconnectez-vous depuis le poste V44.');if(!r.ok)throw Error('Accès à la session impossible ('+r.status+').');var c=await r.json();state.caps=c;var codes=marketCodes(c);if(!codes.length||!Array.isArray(c.destinations)||!c.destinations.includes('orders'))throw Error('Aucun marché autorisé pour le parcours.');var requested=new URLSearchParams(location.search).get('market');if(requested&&!codes.includes(requested))throw Error('Marché demandé non autorisé. Retournez au poste V44.');state.market=requested||codes[0];$('market').replaceChildren(...codes.map(function(m){return new Option(({KM:'Comores · KMF',CM:'Cameroun · XAF',CG:'Congo · XAF'})[m]||m,m)}));$('market').value=state.market;$('market').disabled=codes.length===1;$('origin').disabled=false;$('keepRef').disabled=false;$('scope').textContent='Marchés autorisés : '+codes.join(', ')+' · lecture et navigation uniquement';render();}catch(e){document.querySelectorAll('[data-circuit]').forEach(function(b){b.disabled=true;});state.caps=null;state.market='';$('error').textContent=e.name==='AbortError'?'Le serveur ne répond pas. Réessayez.':e.message;$('scope').textContent='Autorisations non vérifiées.';$('retry').hidden=false;}finally{clearTimeout(timer)}
}
load();
})();
