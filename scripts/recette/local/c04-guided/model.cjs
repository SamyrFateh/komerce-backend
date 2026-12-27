/** @komerce-arch-lite
 * @role c04-guided-model
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Nine GOLDEN_LOCAL products (3 per market, one supplier each), the 14 M06 business steps and the durable campaign journal; no database access, no business write.
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MARKETS=Object.freeze({KM:{currency:'KMF',price:10000},CM:{currency:'XAF',price:15000},CG:{currency:'XAF',price:15000}});
const COST=Object.freeze({amount:20,currency:'AED'}),STOCK=20,BASE_PRICE_KMF=10000;
const ITEMS=Object.freeze({KM:[['LAMP','Lampe de bureau pliable'],['BACKPACK','Sac à dos en toile'],['KETTLE','Bouilloire électrique']],
 CM:[['CLOCK','Horloge murale en bois'],['UMBRELLA','Parapluie automatique'],['MAT','Tapis de sport']],
 CG:[['TRAY','Plateau de service en bambou'],['CUSHION','Coussin de voyage'],['TOOLBOX','Boîte à outils compacte']]});
/** Circuits de la certification Chromium. Le guide partenaires ne joue que l'import ; chaque circuit a ses propres produits, donc sa propre commande. */
const CIRCUITS=Object.freeze({IMPORT:null,
 LOCAL:[{slot:4,code:'NOTEBOOK',name:'Carnet de notes relié',source:'LOCAL_STOCK'}],
 MIXED:[{slot:5,code:'BOTTLE',name:'Gourde isotherme',source:'IMPORT'},{slot:6,code:'APRON',name:'Tablier de cuisine',source:'LOCAL_STOCK'}]});
const err=c=>Object.assign(Error(c),{code:c});const need=(v,c)=>{if(!v)throw err(c);};
const CAMPAIGN=/^[A-Z0-9]{4,10}$/;
function products(campaign,market,circuit='IMPORT'){
 need(CAMPAIGN.test(campaign||''),'C04_CAMPAIGN_ID');need(Object.hasOwn(MARKETS,market),'C04_MARKET');need(Object.hasOwn(CIRCUITS,circuit),'C04_CIRCUIT');
 const list=CIRCUITS[circuit]||ITEMS[market].map(([code,name],i)=>({slot:i+1,code,name,source:'IMPORT'}));
 return list.map(({slot,code,name,source})=>{const tag=['C04',campaign,market,slot].join('-');
  return {tag,slot,source,market,code,name:name+' '+campaign,source_name:'Fixture '+code+' '+tag,supplier:'RECETTE FICTIVE '+tag,supplier_product_id:tag+'-P',supplier_sku:tag+'-S',unit_ref:tag+'-U',
   price:MARKETS[market].price,currency:MARKETS[market].currency,cost:COST.amount,cost_currency:COST.currency,stock:STOCK};});
}
// http : au moins une réponse 2xx observée dans Chromium pour ce motif, dans la campagne et le marché.
const STEPS=Object.freeze([
 {id:'BUYER',n:1,title:'Commande client',role:'client',screen:'Boutique',url:'/boutique/?market={M}',http:/^POST \/api\/orders$/,
  do:["Dans la recherche, tapez le nom du 1er produit ci-dessous, puis ouvrez-le.", "Cliquez « Ajouter au panier » (1 seule fois).", "Recommencez pour les 2 autres produits.", "Dans le panier, cliquez « Commander ».", "Vérifiez le relais indiqué ci-dessous et le paiement « Cash », puis « Confirmer la commande »."],
  expected:'Une seule commande de 3 articles, référence V2, en attente de paiement.'},
 {id:'RELAY_CASH',n:2,title:'Encaissement au relais',role:'relais',screen:'Relais · Comptoir client',url:'/admin',http:/^POST \/api\/admin\/workspaces\/operations\/market\/[A-Z]{2}\/orders\/[^/]+\/confirm-cash$/,
  do:["« Comptoir client » : recherchez la référence de la commande, puis ouvrez-la.", "« Prendre en charge ».", "Cochez « Espèces reçues et comptées ».", "« Confirmer l’encaissement »."],
  expected:'Un seul encaissement confirmé, commande payée.'},
 {id:'PO_PREPARE',n:3,title:'Préparation des 3 commandes fournisseur',role:'direction_hub',screen:'Hub · Achats',url:'/admin',http:/^POST \/api\/purchasing\/po\/prepare$/,
  do:["Ouvrez « Atelier Achats » (onglet « Kanban » s’il n’apparaît pas).", "Sélectionnez la 1re ligne « Achats à préparer » de la commande.", "« Préparer le bon fournisseur ».", "Recommencez pour les 2 autres lignes."],
  expected:'3 PO manuelles distinctes, une par fournisseur, une ligne chacune.'},
 {id:'COMMITMENT',n:4,title:'Engagement et visa Hub',role:'direction_hub',screen:'Hub · Dossier PO',url:'/admin',http:/^POST \/api\/purchasing\/po\/[^/]+\/authorize-commitment$/,min:3,
  do:["« Atelier Achats » : ouvrez la 1re PO.", "« Prendre en charge ».", "Justificatif d’engagement : tapez RECETTE.", "« Autoriser l’engagement ».", "Recommencez pour les 2 autres PO."],expected:'Un visa d’engagement par PO (3/3).'},
 {id:'CJ_NATIVE_PAYMENT_SIMULATION',n:6,title:'Achat fournisseur simulé',role:'direction_hub',screen:'Hub · Dossier PO',url:'/admin',http:/^POST \/api\/purchasing\/po\/[^/]+\/confirm$/,min:3,
  note:'Fournisseur GOLDEN_LOCAL : prouve le parcours natif local, pas une réponse CJ. La preuve CJ_NATIVE reste NOT_PROVEN.',
  do:["« Atelier Achats » : ouvrez la 1re PO, puis « Prendre en charge ».", "« Lancer l’achat ».", "« Attester l’envoi fournisseur simulé ».", "« Confirmer l’achat fournisseur simulé ».", "Recommencez pour les 2 autres PO (onglet « Kanban » pour revenir)."],expected:'Un achat enregistré par PO (3/3), 1 unité à 20 AED, aucun ordre ni paiement externe.'},
 {id:'SUPPLIER_PAYMENT_AUTHORIZATION',n:5,title:'Autorisation de paiement fournisseur',role:'direction_hub',screen:'Hub · Dossier PO',url:'/admin',http:/^POST \/api\/purchasing\/po\/[^/]+\/authorize-payment$/,min:3,
  note:'Le serveur attend la confirmation fournisseur avant cette autorisation : elle se joue après l’étape 6.',
  do:["Ouvrez l’onglet de la 1re PO, puis « Achat · règlement à autoriser ».", "« Prendre en charge ».", "Montant : 20. Justificatif : RECETTE.", "« Autoriser le règlement ».", "Recommencez pour les 2 autres PO."],expected:'Une autorisation de paiement par PO (3/3), aucun paiement externe.'},
 {id:'RECEIVING',n:7,title:'Réception physique au Hub',role:'hub',screen:'Hub · Réception',url:'/admin',http:/^POST (\/api\/admin\/workspaces\/operations\/market\/[A-Z]{2}\/supply\/receipt-checks|\/api\/scans\/hub\/receive|\/api\/hub-station\/stations\/[^/]+\/scan)$/,
  do:["Cliquez « Réception & contrôle » et ouvrez la 1re PO.", "« Prendre en charge ».", "Référence physique : tapez COLIS suivi du numéro de la PO.", "Choisissez « Conforme », puis la preuve « Contrôle visuel attesté » et la référence RECETTE.", "Cochez « Contrôle physique confirmé », puis « Enregistrer la réception ».", "Recommencez pour les 2 autres PO."],expected:'3 unités conformes reçues, rattachées à leur PO.'},
 {id:'DIRECT_COMBOX',n:8,title:'KomBox',codes:true,role:'hub',screen:'Hub · Atelier KomBox',url:'/admin',http:/^POST (\/api\/admin\/workspaces\/operations\/market\/[A-Z]{2}\/boxes\/[^/]+\/close|\/api\/hub-station\/stations\/[^/]+\/scan)$/,
  do:["« Étiquetage » : pour chaque PO, « Prendre en charge » puis « Émettre les étiquettes » (1 seule fois).", "« ← Vue d’ensemble », puis « KOMBOX » : ouvrez la ligne du marché.", "« Créer une KOMBOX », puis « Prendre en charge ».", "« Saisie manuelle de secours » : tapez le code KomBox ci-dessous, « Identifier / activer ».", "Dans la KomBox, « Saisie manuelle de secours » : tapez chaque code article, « Ajouter ».", "Poids : 1.2. Cochez le contrôle final, puis « Fermer & éditer le manifeste »."],expected:'Une KomBox fermée contenant les 3 unités étiquetées.'},
 {id:'SHIPMENT_HANDOVER',n:9,title:'Départ de l’expédition',role:'hub',codes:true,extra:{role:'hub',label:'Ouvrir Expéditions & Douane',url:'/admin/workspaces/shipping-customs?market={M}',reload:true},screen:'Hub · Expédition',url:'/admin',http:/^POST (\/api\/admin\/workspaces\/shipping-customs\/market\/[A-Z]{2}\/international\/[^/]+\/transition|\/api\/hub-station\/stations\/[^/]+\/scan)$/,
  do:["« Départs » : ouvrez la ligne du marché, « Créer une expédition », « Prendre en charge ».", "Tapez le code KomBox, « Ajouter ».", "« ← Vue d’ensemble », « KOMBOX », « Toutes les destinations », « Prendre en charge ».", "« Saisie manuelle de secours » : tapez le code KomBox. Ouvrez « 1 KOMBOX… 1 fermée(s) », puis « Vérifier QR ».", "Cliquez « Ouvrir Expéditions & Douane » dans ce guide, puis « Consulter ».", "« Hub · scanner… » : code KomBox, justificatif RECETTE, « Oui, je confirme le scan », « Enregistrer ».", "« Confirmer : Remis au transitaire » : nom TRANSITAIRE FICTIF, justificatif RECETTE, « Enregistrer »."],expected:'Une expédition contenant la KomBox, au moins « remise au transitaire ».'},
 {id:'FORWARDER',n:10,title:'Transitaire',codes:true,role:'transitaire',screen:'Transitaire · Mon poste',url:'/admin',http:/^POST \/api\/admin\/workspaces\/shipping-customs\/market\/[A-Z]{2}\/international\/[^/]+\/(transition|box-scan|tracking)$/,
  do:["Choisissez le marché en haut à droite, puis ouvrez l’expédition.", "« Prendre en charge ».", "Code KomBox, justificatif RECETTE, case cochée, « Confirmer le scan ».", "« Confirmer la réception du dossier », puis un 2e scan.", "Suivi, conteneur et connaissement : tapez FICTIF, « Enregistrer le suivi ».", "3e scan avec la case « conteneur scellé », puis « Confirmer le départ du dossier ».", "« Confirmer l’arrivée à destination ». Un justificatif RECETTE est demandé à chaque action."],expected:'Expédition arrivée, scans de garde tracés.'},
 {id:'CUSTOMS',n:11,title:'Douane et livraison locale',role:'responsable',screen:'Transport & douane',url:'/admin',http:/^POST \/api\/admin\/workspaces\/shipping-customs\/market\/[A-Z]{2}\//,
  do:["Menu « Douane & logistique locale », choisissez le marché, ouvrez l’expédition.", "Date du jour, valeur CIF 1000, « Créer le dossier douanier ».", "« Prendre en charge », justificatif RECETTE, « Associer le dossier ».", "Droits et taxes : 0, « Constater les droits et taxes ».", "« Enregistrer la mainlevée ».", "Onglet « À acheminer » : ouvrez l’expédition, « Prendre en charge », « Confirmer l’acheminement local »."],expected:'Dossier de douane lié, expédition en livraison locale.'},
 {id:'RELAY_RECEIPT',n:12,title:'Réception au relais',codes:true,role:'relais',screen:'Relais · Réception & tri',url:'/admin',http:/^POST \/api\/admin\/workspaces\/operations\/market\/[A-Z]{2}\/relay-shipments\//,
  do:["« Réception & tri », « Activer le scanner ».", "Tapez le code KomBox, « Valider », puis « Prendre en charge ».", "Tapez chaque code article, « Valider ».", "Référence de preuve : RECETTE, « Confirmer le contrôle de cette KOMBOX »."],expected:'3 unités reçues au relais, commande disponible.'},
 {id:'CLIENT_PICKUP',n:13,title:'Remise au client',role:'relais',extra:{role:'client',label:'Ouvrir la boutique client',url:'/boutique/?market={M}'},codes:true,screen:'Relais · Comptoir client',url:'/admin',http:/^POST \/api\/pickup\/client-session\/[^/]+\/confirm$/,
  do:["Cliquez « Ouvrir la boutique client » : « Mes Commandes », « Afficher mon QR et mon code ». Notez le code.", "Revenez au relais : « Comptoir client », « Remettre », « Préparer la remise ».", "Tapez le code de retrait, « Vérifier le code ».", "« Activer le scanner », tapez chaque code article, « Valider ».", "« Confirmer la remise »."],expected:'Commande remise, 3 unités collectées une seule fois.'},
 {id:'SAV_ORACLE',n:14,title:'Contrôle SAV',role:'relais',screen:'Relais · Retours & SAV',url:'/admin',http:/^GET \/api\/relay\/returns\/eligible$/,
  do:["« Retours & SAV » : tapez la référence de la commande, « Rechercher ».", "Vérifiez que les 3 articles sont dans la liste « Article ».", "N’ouvrez aucun dossier."],expected:'3 articles éligibles, aucun litige créé.'}
]);
STEPS.forEach((x,i)=>{x.seq=i+1;});
/** Étapes propres à la certification Chromium ; le guide partenaires garde ses 14 étapes. */
const CERT_STEPS=Object.freeze([
 {id:'PRICE_PUBLICATION',seq:0.2,title:'Prix décidé et publication',role:'responsable',screen:'Atelier économique · Rentabilité',http:/^POST \/api\/admin\/workspaces\/pricing\/market\/[A-Z]{2}\/products\/[^/]+\/local-price\/activate$/},
 {id:'LOCAL_STOCK',seq:0.5,title:'Stock local reçu et publié',role:'responsable',screen:'Atelier économique · Vue d’ensemble',http:/^PUT \/api\/markets\/[A-Z]{2}\/local-stock\/[^/]+\/exposure$/},
 {id:'LOCAL_RELAY_AVAILABLE',seq:2.5,title:'Réception locale au relais',role:'relais',screen:'Relais · Réception & tri',http:/^POST \/api\/orders\/[^/]+\/local-relay-receipt$/}
]);
/** Parcours d'un circuit : les étapes import disparaissent sans article importé, les étapes locales sans article local. */
function journey(circuit){
 const src=new Set(products('ANY1','KM',circuit).map(p=>p.source));
 return [...CERT_STEPS,...STEPS].sort((a,b)=>a.seq-b.seq).filter(s=>(s.seq<3||s.seq>12||src.has('IMPORT'))&&(!['LOCAL_STOCK','LOCAL_RELAY_AVAILABLE'].includes(s.id)||src.has('LOCAL_STOCK')));
}
const step=id=>{const s=STEPS.find(x=>x.id===id)||CERT_STEPS.find(x=>x.id===id);need(s,'C04_STEP');return s;};
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
/** Append-only journal, hash-chained and fsynced. The state is always recomputed from it: a resume can only re-read. */
function journal(dir,identity){
 fs.mkdirSync(dir,{recursive:true});const file=path.join(dir,'journal.jsonl');
 const read=()=>{let prev='GENESIS';return (fs.existsSync(file)?fs.readFileSync(file,'utf8').split('\n').filter(Boolean):[]).map(l=>{const e=JSON.parse(l),{hash,...body}=e;need(body.prev===prev&&sha(JSON.stringify(body))===hash,'C04_JOURNAL_CORRUPT');prev=hash;return e;});};
 const append=(type,data)=>{const es=read(),body={seq:es.length+1,type,at:new Date().toISOString(),data,prev:es.length?es.at(-1).hash:'GENESIS'},e={...body,hash:sha(JSON.stringify(body))};
  const fd=fs.openSync(file,'a',0o600);try{fs.writeSync(fd,JSON.stringify(e)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return e;};
 const first=read()[0];
 if(first)need(JSON.stringify(first.data)===JSON.stringify(identity),'C04_CAMPAIGN_IDENTITY_DRIFT');else append('CAMPAIGN',identity);
 return {file,read,append};
}
function state(entries){
 const s={bound:{},steps:{},http:[],prepared:{}};
 for(const {type,data:d,at,hash} of entries){
  if(type==='BIND'){const b=s.bound[d.market];need(!b||b.order_id===d.order_id,'C04_ORDER_IDENTITY_DRIFT');s.bound[d.market]=d;}
  else if(type==='HTTP')s.http.push({...d,at});
  else if(type==='PREPARED')s.prepared[d.market+'-'+d.slot]=d;
  else if(type==='TECH')(s.steps[d.market+'/'+d.step]??={}).tech={...d,at,hash};
  else if(type==='HUMAN')(s.steps[d.market+'/'+d.step]??={}).human={...d,at,hash};
 }
 return s;
}
/** Deux validations distinctes : aucune ne remplace l'autre. */
function verdict(x){
 if(!x?.tech)return 'NOT_PROVEN';if(x.tech.verdict!=='PASS')return x.tech.verdict;
 if(!x.human||x.human.tech_hash!==x.tech.hash)return 'NOT_PROVEN';
 return x.human.verdict==='PASS'?'PASS':'FAIL';
}
function summary(s){
 const markets={};let done=0,pos=new Set();
 for(const m of Object.keys(MARKETS)){const v=STEPS.map(t=>({id:t.id,n:t.n,verdict:verdict(s.steps[m+'/'+t.id])}));markets[m]={steps:v,pass:v.filter(x=>x.verdict==='PASS').length,next:v.find(x=>x.verdict!=='PASS')?.id||null,order:s.bound[m]||null};done+=markets[m].pass;
  const po=s.steps[m+'/PO_PREPARE'];if(verdict(po)==='PASS')for(const p of po.tech.pg.po_ids)pos.add(p);}
 return {markets,steps_pass:done,steps_total:STEPS.length*3,po_pass:pos.size,po_total:9,verdict:pos.size===9&&done===STEPS.length*3?'PASS':'NOT_PROVEN'};
}
module.exports={MARKETS,CIRCUITS,COST,STOCK,BASE_PRICE_KMF,STEPS,CERT_STEPS,CAMPAIGN,products,journey,step,journal,state,verdict,summary,sha,need,err};
