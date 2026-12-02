/**
 * @komerce-arch
 * @role          economic-cost-reference-service
 * @domain        economic-engine
 * @layer         service
 * @criticality   high
 * @inputs        authenticated_actor, explicit_scope, family_id, post_metadata, reason
 * @outputs       cost_post_reference, idempotent_replay, audit_record
 * @depends       db.js, services/economic-cost-write-authority.js, services/market-structure-charge-reference.js, services/market-delegation-service.js
 * @used-by       routes/admin-pricing-workspace.js, services/market-provisioning-service.js, services/economic-cost-post-actual-service.js
 * @db-read       markets, users, pricing_global_access_grants, market_operating_assignments, assignment_memberships, membership_capabilities, assignment_capability_ceiling, economic_cost_centers, economic_cost_families, economic_cost_resources, economic_cost_posts
 * @db-write      economic_cost_centers, economic_cost_families, economic_cost_resources, economic_cost_posts
 * @db-write-via:market-structure-charge-reference charges
 * @db-write-via:market-delegation-service market_delegation_audit
 * @db-txn        service_owned_transaction
 * @doctrine      exact_scope, reference_is_not_realized_cost, no_duplicate_authority, audit_creation
 * @impact-areas  economic-engine, finance
 * @version       2026-11
 */
'use strict';
const db=require('../db');
const costAuthority=require('./economic-cost-write-authority');
const {insertStructureReference}=require('./market-structure-charge-reference');
const {audit,resolveAuthorization}=require('./market-delegation-service');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fail(code,status,message){return Object.assign(new Error(message),{code,status});}
const invalid=field=>fail('economic_reference_invalid',400,field+' invalide');
function str(x,min,max,field){if(typeof x!=='string'||x.trim().length<min||x.trim().length>max)throw invalid(field);return x.trim();}
function ref(x,field){if(typeof x!=='string'||!UUID.test(x))throw invalid(field);return x.toLowerCase();}
function parsePost(raw){
  if(!raw||(raw.marketCode!==null&&(typeof raw.marketCode!=='string'||!/^[A-Z]{2}$/.test(raw.marketCode))))throw invalid('Périmètre');
  const code=str(raw.code,2,64,'Code');
  if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(code))throw invalid('Code');
  if(!['FIXED','VARIABLE','MIXED'].includes(raw.economicNature))throw invalid('Nature');
  if(!['DIRECT','MUTUALIZED'].includes(raw.allocationPerimeter))throw invalid('Attribution');
  if(!['CANONICAL_SOURCE','STRUCTURE'].includes(raw.source))throw invalid('Source');
  if(raw.source==='STRUCTURE'&&(raw.economicNature!=='FIXED'||(raw.marketCode!==null&&raw.allocationPerimeter!=='DIRECT')||(raw.marketCode===null&&raw.allocationPerimeter!=='MUTUALIZED')))throw invalid('Périmètre de structure');
  return {marketCode:raw.marketCode,familyId:ref(raw.familyId,'Famille'),resourceId:raw.resourceId==null?null:ref(raw.resourceId,'Ressource'),code,label:str(raw.label,3,120,'Libellé'),economicNature:raw.economicNature,allocationPerimeter:raw.allocationPerimeter,allocationBasis:str(raw.allocationBasis,1,200,'Clé'),source:raw.source,reason:str(raw.reason,3,500,'Motif')};
}
async function createPost(actor,raw,{preparationOnly=false}={}){
  const x=parsePost(raw),central=await costAuthority.classifyActor(actor,x.marketCode),client=await db.getClient();
  try{
    await client.query('BEGIN');
    let marketId=null;
    if(x.marketCode!==null){
      const {rows}=await client.query(preparationOnly?"SELECT id FROM markets WHERE code=$1 AND lifecycle_status='PROVISIONING' FOR SHARE":'SELECT id FROM markets WHERE code=$1 AND is_active=TRUE',[x.marketCode]);
      if(!rows.length)throw fail('market_not_found',404,'Marché introuvable');
      marketId=rows[0].id;
    }
    await costAuthority.check(client,actor,x.marketCode,marketId,central,'reference',{record:true,preparationOnly});
    const {rows:families}=await client.query('SELECT f.id,f.center_id FROM economic_cost_families f JOIN economic_cost_centers c ON c.id=f.center_id WHERE f.id=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF f',[x.familyId,marketId]);
    if(!families.length)throw fail('economic_reference_family_not_found',404,'Famille introuvable dans ce périmètre');
    const centerId=families[0].center_id;
    if(x.resourceId){
      const {rows}=await client.query('SELECT id FROM economic_cost_resources WHERE id=$1 AND center_id=$2 FOR SHARE',[x.resourceId,centerId]);
      if(!rows.length)throw fail('economic_reference_resource_not_found',404,'Ressource hors centre');
    }
    const {rows:existing}=await client.query('SELECT * FROM economic_cost_posts WHERE family_id=$1 AND code=$2',[x.familyId,x.code]);
    if(existing.length){
      const p=existing[0];
      if(p.label!==x.label||p.resource_id!==x.resourceId||p.economic_nature!==x.economicNature||p.allocation_perimeter!==x.allocationPerimeter||p.allocation_basis!==x.allocationBasis||Boolean(p.structure_charge_id)!==(x.source==='STRUCTURE'))
        throw fail('economic_reference_post_conflict',409,'Code de poste déjà utilisé avec des données différentes');
      await client.query('COMMIT');return {outcome:'replayed',post:p};
    }
    const charge=x.source==='STRUCTURE'?await insertStructureReference(client,marketId,{name:x.label,description:x.reason,family:'operationnelle',recurrence_period:'monthly'}):null;
    const {rows}=await client.query('INSERT INTO economic_cost_posts(center_id,family_id,resource_id,code,label,economic_nature,allocation_perimeter,allocation_basis,structure_charge_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[centerId,x.familyId,x.resourceId,x.code,x.label,x.economicNature,x.allocationPerimeter,x.allocationBasis,charge?.id||null]);
    await audit(client,{actorUserId:actor.id,marketId,action:'ECONOMIC_COST_POST_CREATED',after:{post_id:rows[0].id,center_id:centerId,family_id:x.familyId,reason:x.reason,source:x.source}});
    await client.query('COMMIT');return {outcome:'created',post:rows[0]};
  }catch(e){try{await client.query('ROLLBACK');}catch(_){}if(e.code==='23505')throw fail('economic_reference_post_conflict',409,'Référence de poste ou charge déjà existante');throw e;}finally{client.release();}
}
// Administrative skeleton only. Never seed budgets, expenses, volumes or
// fabricated resource quantities. Existing definitions are not overwritten.
// V13 analytical nomenclature. Responsibility and market remain independent
// dimensions. V13 is the sole provisioning template; existing records are not deleted here.
const ANALYTICAL_TEMPLATE=Object.freeze([
  {code:'PUR',label:'Achats de marchandises',families:[['ACHATS_FOURNISSEURS','Achats fournisseurs'],['SOURCING','Sourcing']]},
  {code:'LOG',label:'Logistique',families:[['HUB','Hub'],['TRANSPORT_DOUANE','Transport et douane'],['RELAIS','Relais']]},
  {code:'MKT',label:'Marketing et acquisition',families:[['CAMPAGNES','Campagnes'],['RESSOURCES','Ressources']]},
  {code:'SAL',label:'Commercialisation et encaissement',families:[['PAIEMENTS','Paiements'],['COMMANDES','Commandes']]},
  {code:'SAV',label:'Service après-vente',families:[['INCIDENTS','Incidents'],['SUPPORT','Support']]},
  {code:'STR',label:'Structure et fonctionnement',families:[['ADMINISTRATION','Administration'],['INFORMATIQUE','Informatique'],['LOCAUX_COMMUNS','Locaux communs']]}
]);
// Read-only nomenclature for the scoped cockpit. Absence of a reference
// must remain distinguishable from a registered center with no costs.
// The approved V13 reference catalogue describes allocation doctrine, not
// active per-source policy versions. No allocation or write is performed here.
const V13_ALLOCATION_REFERENCE=Object.freeze([
  {
    "centerCode": "PUR",
    "family": "Achats fournisseurs",
    "post": "Marchandises",
    "mode": "DIRECT",
    "target": "Article",
    "basis": "Quantité et prix net des remises réellement attribués",
    "source": "Lignes PO et réception"
  },
  {
    "centerCode": "PUR",
    "family": "Achats fournisseurs",
    "post": "Collecte fournisseur",
    "mode": "DIRECT",
    "target": "PO / expédition",
    "basis": "PO directe ; collecte commune selon poids ou volume taxable documenté",
    "source": "Facture et références PO"
  },
  {
    "centerCode": "PUR",
    "family": "Sourcing",
    "post": "Prestations sourcing",
    "mode": "HYBRID",
    "target": "Marché / période",
    "basis": "Achat identifiable si possible ; sinon marché bénéficiaire ou période centrale",
    "source": "Contrat et facture"
  },
  {
    "centerCode": "LOG",
    "family": "Hub",
    "post": "Personnel Hub",
    "mode": "CAPACITY",
    "target": "Hub / période",
    "basis": "Fixe : capacité normale ; variable : activité ou prestation mesurée",
    "source": "Activité Hub et données de capacité"
  },
  {
    "centerCode": "LOG",
    "family": "Hub",
    "post": "Étiquettes et emballages",
    "mode": "CONSUMPTION",
    "target": "Expédition",
    "basis": "Consommation mesurée et valorisée par ressource",
    "source": "Quantités consommées et coût source"
  },
  {
    "centerCode": "LOG",
    "family": "Hub",
    "post": "Équipements Hub",
    "mode": "CAPACITY",
    "target": "Hub / période",
    "basis": "Amortissement si applicable ; usage ou capacité normale documentée",
    "source": "Registre équipements et activité"
  },
  {
    "centerCode": "LOG",
    "family": "Transport et douane",
    "post": "Fret",
    "mode": "DIRECT",
    "target": "Expédition / article",
    "basis": "Facture par expédition ; poids ou volume taxable pour ventilation article",
    "source": "Facture transport et poids taxable"
  },
  {
    "centerCode": "LOG",
    "family": "Transport et douane",
    "post": "Douane",
    "mode": "DIRECT",
    "target": "Expédition / article",
    "basis": "Droits attribuables et assiette douanière",
    "source": "Déclaration et justificatif douane"
  },
  {
    "centerCode": "LOG",
    "family": "Transport et douane",
    "post": "Transport local",
    "mode": "DIRECT",
    "target": "Expédition",
    "basis": "Direct ; transport partagé selon poids ou volume taxable documenté",
    "source": "Facture de livraison"
  },
  {
    "centerCode": "LOG",
    "family": "Relais",
    "post": "Personnel relais",
    "mode": "CAPACITY",
    "target": "Relais / période",
    "basis": "Fixe : capacité normale ; variable : activité ou prestation mesurée",
    "source": "Activité relais et données de capacité"
  },
  {
    "centerCode": "LOG",
    "family": "Relais",
    "post": "Locaux relais",
    "mode": "CAPACITY",
    "target": "Relais / période",
    "basis": "Capacité normale documentée",
    "source": "Bail et activité relais"
  },
  {
    "centerCode": "MKT",
    "family": "Campagnes",
    "post": "Publicité",
    "mode": "PERIOD",
    "target": "Campagne / marché / période",
    "basis": "Marché bénéficiaire ou ventilation documentée par campagne ; sinon groupe",
    "source": "Campagne et facture"
  },
  {
    "centerCode": "MKT",
    "family": "Campagnes",
    "post": "Prestations marketing",
    "mode": "PERIOD",
    "target": "Campagne / marché / période",
    "basis": "Périmètre contractuel ; ventilation documentée sinon période centrale",
    "source": "Contrat et facture"
  },
  {
    "centerCode": "MKT",
    "family": "Ressources",
    "post": "Personnel marketing",
    "mode": "PERIOD",
    "target": "Marché / période",
    "basis": "Marché bénéficiaire documenté, sinon périmètre source",
    "source": "Paie et affectation"
  },
  {
    "centerCode": "MKT",
    "family": "Ressources",
    "post": "Outils marketing",
    "mode": "PERIOD",
    "target": "Marché / période",
    "basis": "Usage ou périmètre contractuel ; sinon période",
    "source": "Abonnement et facture"
  },
  {
    "centerCode": "SAL",
    "family": "Paiements",
    "post": "Frais PSP",
    "mode": "DIRECT",
    "target": "Transaction",
    "basis": "Frais réellement facturés par rail, y compris frais conservés au remboursement",
    "source": "Journal PSP"
  },
  {
    "centerCode": "SAL",
    "family": "Paiements",
    "post": "Commissions",
    "mode": "DIRECT",
    "target": "Transaction / commande",
    "basis": "Commission réellement attribuée",
    "source": "Journal et contrat"
  },
  {
    "centerCode": "SAL",
    "family": "Commandes",
    "post": "Traitement commandes",
    "mode": "HYBRID",
    "target": "Marché / période",
    "basis": "Fixe : période ; variable par commande : affectation directe",
    "source": "Journal et données de période"
  },
  {
    "centerCode": "SAV",
    "family": "Incidents",
    "post": "Pertes documentées",
    "mode": "DIRECT",
    "target": "Article / incident",
    "basis": "Coût résiduel non déjà reconnu ; reprise stock si récupérable",
    "source": "Incident et mouvements"
  },
  {
    "centerCode": "SAV",
    "family": "Incidents",
    "post": "Frais de retour",
    "mode": "DIRECT",
    "target": "Commande / incident",
    "basis": "Dépense directement liée au retour",
    "source": "Dossier SAV et facture"
  },
  {
    "centerCode": "SAV",
    "family": "Support",
    "post": "Personnel SAV",
    "mode": "PERIOD",
    "target": "Marché / période",
    "basis": "Marché bénéficiaire documenté, sinon périmètre source",
    "source": "Paie et affectation"
  },
  {
    "centerCode": "STR",
    "family": "Administration",
    "post": "Direction",
    "mode": "PERIOD",
    "target": "Groupe / période",
    "basis": "Charge de période ; aucune ventilation expédition forcée",
    "source": "Paie et justificatifs"
  },
  {
    "centerCode": "STR",
    "family": "Administration",
    "post": "Services administratifs",
    "mode": "PERIOD",
    "target": "Groupe / période",
    "basis": "Marché bénéficiaire documenté, sinon périmètre source",
    "source": "Facture et période"
  },
  {
    "centerCode": "STR",
    "family": "Informatique",
    "post": "Plateforme",
    "mode": "PERIOD",
    "target": "Groupe / période",
    "basis": "Abonnement fixe, consommation variable ; investissement distinct",
    "source": "Facture et période"
  },
  {
    "centerCode": "STR",
    "family": "Informatique",
    "post": "Abonnements",
    "mode": "PERIOD",
    "target": "Groupe / période",
    "basis": "Période contractuelle couverte",
    "source": "Contrat et facture"
  },
  {
    "centerCode": "STR",
    "family": "Locaux communs",
    "post": "Loyer commun",
    "mode": "PERIOD",
    "target": "Groupe / période",
    "basis": "Période couverte, sans clé expédition forcée",
    "source": "Bail et justificatif"
  }
]);
// V13 sole reference catalogue, scoped by actual responsibility.
// Mixed or variable manual facts must not enter the fixed structure journal.
const V13_POST_METADATA=Object.freeze({
  'Marchandises':['MARCHANDISES','VARIABLE','MARKET','CANONICAL_SOURCE'],
  'Collecte fournisseur':['COLLECTE_FOURNISSEUR','VARIABLE','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Prestations sourcing':['PRESTATIONS_SOURCING','MIXED','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Personnel Hub':['PERSONNEL_HUB','MIXED','CENTRAL','PERIOD_RESIDUAL_OPERATIONAL'],
  'Étiquettes et emballages':['ETIQUETTES_EMBALLAGES','VARIABLE','CENTRAL','PERIOD_RESIDUAL_OPERATIONAL'],
  'Équipements Hub':['EQUIPEMENTS_HUB','MIXED','CENTRAL','PERIOD_RESIDUAL_OPERATIONAL'],
  'Fret':['FRET','VARIABLE','MARKET','CANONICAL_SOURCE'],
  'Douane':['DOUANE','VARIABLE','MARKET','CANONICAL_SOURCE'],
  'Transport local':['TRANSPORT_LOCAL','VARIABLE','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Personnel relais':['PERSONNEL_RELAIS','MIXED','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Locaux relais':['LOCAUX_RELAIS','FIXED','MARKET','STRUCTURE'],
  'Publicité':['PUBLICITE','MIXED','MARKET','PERIOD_RESIDUAL'],
  'Prestations marketing':['PRESTATIONS_MARKETING','MIXED','MARKET','PERIOD_RESIDUAL'],
  'Personnel marketing':['PERSONNEL_MARKETING','MIXED','MARKET','PERIOD_RESIDUAL'],
  'Outils marketing':['OUTILS_MARKETING','MIXED','MARKET','PERIOD_RESIDUAL'],
  'Frais PSP':['FRAIS_PSP','VARIABLE','MARKET','PENDING_SOURCE_PROJECTION'],
  'Commissions':['COMMISSIONS','VARIABLE','MARKET','PENDING_SOURCE_PROJECTION'],
  'Traitement commandes':['TRAITEMENT_COMMANDES','MIXED','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Pertes documentées':['PERTES_DOCUMENTEES','VARIABLE','MARKET','PENDING_SOURCE_PROJECTION'],
  'Frais de retour':['FRAIS_RETOUR','VARIABLE','MARKET','PERIOD_RESIDUAL_OPERATIONAL'],
  'Personnel SAV':['PERSONNEL_SAV','MIXED','MARKET','PERIOD_RESIDUAL'],
  'Direction':['DIRECTION','FIXED','CENTRAL','STRUCTURE'],
  'Services administratifs':['SERVICES_ADMINISTRATIFS','MIXED','CENTRAL','PERIOD_RESIDUAL'],
  'Plateforme':['PLATEFORME','MIXED','CENTRAL','PERIOD_RESIDUAL'],
  'Abonnements':['ABONNEMENTS','FIXED','CENTRAL','STRUCTURE'],
  'Loyer commun':['LOYER_COMMUN','FIXED','CENTRAL','STRUCTURE']
});
function postProvisioningDefinitions(marketId){
  const scope=marketId===null?'CENTRAL':'MARKET';
  return V13_ALLOCATION_REFERENCE.map(rule=>{
    const [code,economicNature,owner,sourceStatus]=V13_POST_METADATA[rule.post];
    const center=ANALYTICAL_TEMPLATE.find(c=>c.code===rule.centerCode);
    const family=center.families.find(([,label])=>label===rule.family);
    return {code,label:rule.post,centerCode:center.code,familyCode:family[0],economicNature,owner,sourceStatus,
      allocationPerimeter:owner==='CENTRAL'?'MUTUALIZED':'DIRECT',allocationBasis:rule.basis};
  }).filter(p=>p.owner===scope);
}
function allocationReference(){
  return {version:'V13 · 2026-11-30',status:'REFERENCE_ONLY',rules:V13_ALLOCATION_REFERENCE.map(rule=>({...rule}))};
}
function analyticalCenterDefinitions(){
  return ANALYTICAL_TEMPLATE.map(({code,label})=>({code,label}));
}
function missingTemplateReferences(rows,template){
  const missing=[];
  for(const definition of template){
    const families=rows.filter(row=>row.center_code===definition.code);
    if(!families.length){missing.push(definition.label);continue;}
    for(const [code,label] of definition.families){
      if(!families.some(row=>row.family_code===code))missing.push(definition.label+' — '+label);
    }
  }
  return missing;
}
// Same template as provisioning; no assumption based on row counts alone.
async function getCostReferenceReadiness(client,marketId){
  if(!client?.query||!UUID.test(String(marketId)))throw invalid('Périmètre de préparation');
  const {rows}=await client.query(
    'SELECT c.code AS center_code,f.code AS family_code FROM economic_cost_centers c LEFT JOIN economic_cost_families f ON f.center_id=c.id WHERE c.market_id=$1::uuid',
    [marketId]
  );
  const canonicalMissing=missingTemplateReferences(rows,ANALYTICAL_TEMPLATE);
  return {ready:canonicalMissing.length===0,missing:canonicalMissing};
}
async function provisionCostReferences(client,{marketId,actorId}){
  if(!client?.query||!actorId||(marketId!==null&&!UUID.test(String(marketId))))throw invalid('Périmètre de provisioning');
  const template=ANALYTICAL_TEMPLATE;
  const created={centers:0,families:0,posts:0};
  const definitions=postProvisioningDefinitions(marketId);
  for(const definition of template){
    const insert=await client.query('INSERT INTO economic_cost_centers(market_id,code,label) VALUES($1,$2,$3) ON CONFLICT(market_id,code) DO NOTHING RETURNING id',[marketId,definition.code,definition.label]);
    created.centers+=insert.rowCount;
    const {rows}=await client.query('SELECT id FROM economic_cost_centers WHERE market_id IS NOT DISTINCT FROM $1::uuid AND code=$2 FOR UPDATE',[marketId,definition.code]);
    const centerId=rows[0].id;
    for(const [code,label] of definition.families){
      const result=await client.query('INSERT INTO economic_cost_families(center_id,code,label) VALUES($1,$2,$3) ON CONFLICT(center_id,code) DO NOTHING',[centerId,code,label]);
      created.families+=result.rowCount;
      const posts=definitions.filter(p=>p.centerCode===definition.code&&p.familyCode===code);
      if(!posts.length)continue;
      const {rows:[family]}=await client.query('SELECT id FROM economic_cost_families WHERE center_id=$1 AND code=$2 FOR UPDATE',[centerId,code]);
      for(const post of posts){
        const {rows:[existing]}=await client.query('SELECT * FROM economic_cost_posts WHERE family_id=$1 AND code=$2',[family.id,post.code]);
        if(existing){
          const compatibleStructure=post.economicNature==='MIXED'&&['PERIOD_RESIDUAL','PERIOD_RESIDUAL_OPERATIONAL'].includes(post.sourceStatus)
            ||Boolean(existing.structure_charge_id)===(post.sourceStatus==='STRUCTURE');
          if(existing.label!==post.label||existing.economic_nature!==post.economicNature||existing.allocation_perimeter!==post.allocationPerimeter||existing.allocation_basis!==post.allocationBasis||!compatibleStructure)
            throw fail('economic_reference_post_conflict',409,'Poste V13 incompatible : '+post.code);
          continue;
        }
        // Only unambiguously fixed posts use the existing structure reference
        // owner. No facts, budgets, or commitments are created here.
        const charge=post.sourceStatus==='STRUCTURE'?await insertStructureReference(client,marketId,{name:post.label,description:'Référence V13 — sans montant constaté',family:'operationnelle',recurrence_period:'monthly'}):null;
        const inserted=await client.query('INSERT INTO economic_cost_posts(center_id,family_id,resource_id,code,label,economic_nature,allocation_perimeter,allocation_basis,structure_charge_id) VALUES($1,$2,NULL,$3,$4,$5,$6,$7,$8) RETURNING id',[centerId,family.id,post.code,post.label,post.economicNature,post.allocationPerimeter,post.allocationBasis,charge?.id||null]);
        created.posts+=inserted.rowCount;
      }
    }
  }
  if(created.centers||created.families||created.posts)await audit(client,{actorUserId:actorId,marketId,action:'ECONOMIC_COST_REFERENCE_PROVISIONED',after:created});
  return created;
}
async function initializeCostReferences(actor,marketCode,{preparationOnly=false}={}){
  if(marketCode!==null&&(typeof marketCode!=='string'||!/^[A-Z]{2}$/.test(marketCode)))throw invalid('Périmètre');
  const central=await costAuthority.classifyActor(actor,marketCode),client=await db.getClient();
  try{
    await client.query('BEGIN');
    let marketId=null;
    if(marketCode!==null){
      const {rows}=await client.query(preparationOnly?"SELECT id FROM markets WHERE code=$1 AND lifecycle_status='PROVISIONING' FOR SHARE":'SELECT id FROM markets WHERE code=$1',[marketCode]);
      if(!rows.length)throw fail('market_not_found',404,'Marché introuvable');
      marketId=rows[0].id;
    }
    await costAuthority.check(client,actor,marketCode,marketId,central,'reference',{record:true,preparationOnly});
    const result=await provisionCostReferences(client,{marketId,actorId:actor.id});
    await client.query('COMMIT');return result;
  }catch(e){try{await client.query('ROLLBACK');}catch(_){}throw e;}finally{client.release();}
}
// Extend reference data without creating facts, and assign an eligible existing
// user, not a new account or an implicit capability. All writes are audited.
async function configureReference(actor,raw,{preparationOnly=false}={}){
  if(!raw||(raw.marketCode!==null&&(typeof raw.marketCode!=='string'||!/^[A-Z]{2}$/.test(raw.marketCode))))throw invalid('Périmètre');
  const kind=raw.kind;
  if(!['CENTER','FAMILY','RESOURCE','RESPONSIBLE'].includes(kind))throw invalid('Type de référence');
  const reason=str(raw.reason,3,500,'Motif');
  const centerId=kind==='CENTER'?null:ref(raw.centerId,'Centre');
  const responsibleId=kind==='RESPONSIBLE'?(raw.responsibleUserId===null?null:ref(raw.responsibleUserId,'Responsable')):null;
  const expected=kind==='RESPONSIBLE'?(raw.expectedResponsibleUserId===null?null:ref(raw.expectedResponsibleUserId,'Responsable attendu')):null;
  let code=null,label=null,resourceKind=null;
  if(kind!=='RESPONSIBLE'){
    code=str(raw.code,2,64,'Code');if(!/^[A-Z][A-Z0-9_]{1,63}$/.test(code))throw invalid('Code');
    label=str(raw.label,1,200,'Libellé');
    if(kind==='RESOURCE')resourceKind=str(raw.resourceKind,1,80,'Nature de ressource');
  }
  const central=await costAuthority.classifyActor(actor,raw.marketCode),client=await db.getClient();
  try{
    await client.query('BEGIN');
    let marketId=null;
    if(raw.marketCode!==null){
      const {rows}=await client.query(preparationOnly?"SELECT id FROM markets WHERE code=$1 AND lifecycle_status='PROVISIONING' FOR SHARE":'SELECT id FROM markets WHERE code=$1 AND is_active=TRUE',[raw.marketCode]);
      if(!rows.length)throw fail('market_not_found',404,'Marché introuvable');
      marketId=rows[0].id;
    }
    await costAuthority.check(client,actor,raw.marketCode,marketId,central,'reference',{record:true,preparationOnly});
    let center=null,reference=null,before=null;
    if(centerId){
      const {rows}=await client.query('SELECT * FROM economic_cost_centers WHERE id=$1 AND market_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE',[centerId,marketId]);
      if(!rows.length)throw fail('economic_reference_center_not_found',404,'Centre introuvable dans ce périmètre');
      center=rows[0];
    }
    if(kind==='RESPONSIBLE'){
      before={responsible_user_id:center.responsible_user_id,is_active:center.is_active};
      if(center.responsible_user_id!==expected)throw fail('economic_reference_owner_conflict',409,'Responsable modifié entre-temps');
      if(responsibleId!==null){
        if(marketId===null){
          const {rows}=await client.query("SELECT u.id FROM users u JOIN pricing_global_access_grants g ON g.user_id=u.id AND g.revoked_at IS NULL WHERE u.id=$1 AND u.role='admin'",[responsibleId]);
          if(!rows.length)throw fail('economic_reference_owner_forbidden',403,'Responsable hors périmètre');
        }else{
          for(const capability of ['pricing.read','pricing.cost_component.update']){
            const proof=await resolveAuthorization(client,{userId:responsibleId,marketCode:raw.marketCode,requiredCapability:capability,...(preparationOnly?{allowPreparationReference:true}:{})});
            if(String(proof.market_id)!==String(marketId))throw fail('economic_reference_owner_forbidden',403,'Responsable hors périmètre');
          }
        }
      }
      if(center.responsible_user_id===responsibleId&&center.is_active===Boolean(responsibleId)){await client.query('COMMIT');return {outcome:'replayed',reference:center};}
      reference=(await client.query('UPDATE economic_cost_centers SET responsible_user_id=$2,is_active=$3 WHERE id=$1 RETURNING *',[centerId,responsibleId,Boolean(responsibleId)])).rows[0];
    }else{
      // Fixed statement choices, never SQL identifiers from a request.
      const writes={
        CENTER:['INSERT INTO economic_cost_centers(market_id,code,label) VALUES($1,$2,$3) ON CONFLICT(market_id,code) DO NOTHING RETURNING *','SELECT * FROM economic_cost_centers WHERE market_id IS NOT DISTINCT FROM $1::uuid AND code=$2',[marketId,code,label]],
        FAMILY:['INSERT INTO economic_cost_families(center_id,code,label) VALUES($1,$2,$3) ON CONFLICT(center_id,code) DO NOTHING RETURNING *','SELECT * FROM economic_cost_families WHERE center_id=$1 AND code=$2',[centerId,code,label]],
        RESOURCE:['INSERT INTO economic_cost_resources(center_id,code,label,resource_kind) VALUES($1,$2,$3,$4) ON CONFLICT(center_id,code) DO NOTHING RETURNING *','SELECT * FROM economic_cost_resources WHERE center_id=$1 AND code=$2',[centerId,code,label,resourceKind]]
      };
      const [insert,select,args]=writes[kind];
      const result=await client.query(insert,args);
      reference=result.rows[0];
      if(!reference){
        reference=(await client.query(select,args.slice(0,2))).rows[0];
        if(!reference||reference.label!==label||(kind==='RESOURCE'&&reference.resource_kind!==resourceKind))throw fail('economic_reference_conflict',409,'Code déjà utilisé avec des données différentes');
        await client.query('COMMIT');return {outcome:'replayed',reference};
      }
    }
    await audit(client,{actorUserId:actor.id,marketId,action:'ECONOMIC_COST_REFERENCE_CONFIGURED',before,after:{kind,id:reference.id,center_id:centerId,reason,code,resource_kind:resourceKind,responsible_user_id:responsibleId}});
    await client.query('COMMIT');return {outcome:'created',reference};
  }catch(e){try{await client.query('ROLLBACK');}catch(_){}throw e;}finally{client.release();}
}
async function listResponsibleCandidates(client,marketId){
  if(marketId===null)return (await client.query("SELECT DISTINCT u.id,u.full_name AS label FROM users u JOIN pricing_global_access_grants g ON g.user_id=u.id WHERE u.role='admin' AND g.revoked_at IS NULL ORDER BY label,u.id")).rows;
  return (await client.query("SELECT DISTINCT u.id,u.full_name AS label FROM users u JOIN assignment_memberships am ON am.user_id=u.id AND am.status='ACTIVE' JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' WHERE a.market_id=$1 AND NOT EXISTS (SELECT 1 FROM unnest(ARRAY['pricing.read','pricing.cost_component.update']::text[]) AS required(capability) WHERE NOT EXISTS (SELECT 1 FROM membership_capabilities mc WHERE mc.membership_id=am.id AND mc.capability=required.capability AND mc.revoked_at IS NULL) OR NOT EXISTS (SELECT 1 FROM assignment_capability_ceiling acc WHERE acc.assignment_id=a.id AND acc.capability=required.capability AND acc.revoked_at IS NULL)) ORDER BY label,u.id",[marketId])).rows;
}
// The reference owner alone links a lazily created N3 fixed-component reference.
// Caller holds the exact scoped post lock and owns the transaction.
async function ensureMixedPostStructureReference(client,marketId,post){
  if(post.economic_nature!=='MIXED')throw fail('economic_reference_post_conflict',409,'Composante fixe réservée aux postes mixtes');
  if(post.structure_charge_id)return post.structure_charge_id;
  const charge=await insertStructureReference(client,marketId,{name:post.label+' — part fixe V13',description:'Composante fixe uniquement',family:'operationnelle',recurrence_period:'monthly'});
  await client.query('UPDATE economic_cost_posts SET structure_charge_id=$2 WHERE id=$1',[post.id,charge.id]);
  return charge.id;
}
module.exports={ensureMixedPostStructureReference,postProvisioningDefinitions,createPost,parsePost,analyticalCenterDefinitions,allocationReference,getCostReferenceReadiness,provisionCostReferences,initializeCostReferences,configureReference,listResponsibleCandidates};
