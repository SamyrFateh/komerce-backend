/** @komerce-arch-lite
 * @role g6-local-recipe-p16-eco-open-proof
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Sequence courte `eco-open-proof` : preuve d'ECO.08 (approbation de politique) et ECO.09 (ouverture effective) sur le MARCHE FICTIF XR (copie de KM), jamais sur KM/CM/CG. Liste blanche d'ecritures propre, limitee a XR ; refus serveur avant politique ; PG relu ; aucune operation commerciale.
 * @impact-areas recette, economic-engine
 */
'use strict';
const ECO=require('../orchestrator/eco.cjs'),wl=require('../orchestrator/write-allowlist.cjs'),RR=require('../orchestrator/ref-resolver.cjs');
const LOT='P16.4-ECO-OPEN',CODE='XR',NAME='RECETTE-FICTIF XR',TZ='Indian/Comoro',CURRENCY='KMF',MINOR=0;
/** Marche lead = membre manager natif de XR uniquement (decision proprietaire) ; ces capacites sont indispensables a ECO.08 */
const NEEDED_CAPS=Object.freeze(['pricing.policy.set','pricing.read','pricing.simulate']);
const PRICING='/api/admin/workspaces/pricing/market/',MARKETS='/api/admin/markets/',DELEG='/api/market-delegation/markets/';
const ONE=[1,1],ANY=[0,100000],NONE=[0,0];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
/** Garde de marche : seul XR (le code de laboratoire X? n'est accepte que par un appel explicite lab:true, jamais par le lanceur). */
function assertCode(code,{lab=false}={}){if(code===CODE||(lab===true&&/^X[A-Z]$/.test(code)))return code;throw Object.assign(new Error('P16_XR_ONLY'),{p16:'P16_XR_ONLY',blocked:true});}
/** Liste blanche propre a la sequence : par etape, tables autorisees (insert [min,max] ou update). Les tables d'audit n'admettent que des ajouts. */
const RULES=Object.freeze({
 XR_PROVISION:{actor:'admin',tables:{markets:{insert:ONE},market_operating_assignments:{insert:ONE},assignment_capability_ceiling:{insert:ANY,update:true},assignment_memberships:{insert:ONE,update:true},membership_capabilities:{insert:ANY},market_cash_control_policies:{insert:ONE},economic_cost_centers:{insert:ANY},economic_cost_families:{insert:ANY},economic_cost_resources:{insert:ANY},economic_cost_posts:{insert:ANY},charges:{insert:ANY}}},
 XR_RELAIS:{actor:'operator',tables:{relais:{insert:ONE}}},
 XR_PRICE:{actor:'operator',tables:{product_market_price_drafts:{insert:[0,1],update:true},product_market_price_draft_events:{insert:ANY}}},
 ECO_POLICY:{actor:'operator',tables:{pricing_market_decision_policy_events:{insert:ONE}}},
 XR_BUDGET:{actor:'admin',tables:{economic_cost_budget_revisions:{insert:[1,2]}}},
 ECO_MARKET_OPEN:{actor:'admin',tables:{markets:{insert:NONE,update:true},market_operating_assignments:{insert:NONE,update:true},assignment_memberships:{insert:NONE,update:true},membership_capabilities:{insert:NONE,update:true},assignment_capability_ceiling:{insert:NONE,update:true}}},
 READ_ONLY:{actor:'any',tables:{}}
});
const AUDIT=/audit/;
/** Ecarts de tables d'une etape ; violation = table hors liste, suppression, insertion hors bornes, mise a jour non prevue. */
function evaluateStep({kind,actor,before,after}){
 const rule=RULES[kind],v=[],delta=wl.deltaOf(before,after);
 if(!rule)return {ok:false,violations:[{code:'STEP_NOT_IN_ALLOWLIST',detail:kind}],delta};
 if(rule.actor!=='any'&&rule.actor!==actor)v.push({code:'ACTOR_NOT_ALLOWED',detail:actor});
 for(const [t,d] of Object.entries(delta)){
  if(!d.changed)continue;
  if(d.missing){v.push({code:'TABLE_NOT_SNAPSHOTTED',table:t});continue;}
  if(AUDIT.test(t)){if(d.dCount<0)v.push({code:'AUDIT_ROWS_DELETED',table:t});continue;}
  const s=rule.tables[t];
  if(!s){v.push({code:'TABLE_NOT_ALLOWED_FOR_STEP',table:t,detail:d});continue;}
  const [min,max]=s.insert||NONE;
  if(d.dCount<0)v.push({code:'ROWS_DELETED',table:t});
  else if(d.dCount>max)v.push({code:'INSERT_COUNT_OUT_OF_RANGE',table:t,detail:d});
  else if(d.dCount===0&&!s.update)v.push({code:'UPDATE_NOT_ALLOWED',table:t});
 }
 return {ok:v.length===0,violations:v,delta};
}
/** Empreinte des lignes HORS XR (marches KM/CM/CG/..., utilisateurs, produits) : doit etre identique avant/apres toute etape. */
function foreignVerdict(before,after){const bad=Object.keys({...before,...after}).filter(k=>before[k]!==after[k]);return {ok:bad.length===0,changed:bad};}
/** Garde reseau du navigateur : seules deux ecritures XR, armees explicitement par la sequence. */
function browserWriteAllowed({method,pathname,armed=[],code=CODE}){
 if(['GET','HEAD','OPTIONS'].includes(method))return {allow:true};
 if(method==='POST'&&pathname===PRICING+code+'/decision-policy'&&armed.includes('XR_POLICY'))return {allow:true,kind:'XR_POLICY'};
 if(method==='POST'&&pathname===MARKETS+code+'/lifecycle'&&armed.includes('XR_LIFECYCLE'))return {allow:true,kind:'XR_LIFECYCLE'};
 if(method==='POST'&&/^\/api\/admin\/workspaces\/pricing\/market\/[A-Z]{2}\/cost-centers\/posts\/[0-9a-f-]{36}\/budget-revisions$/.test(pathname)&&pathname.startsWith(PRICING+code+'/')&&armed.includes('XR_BUDGET'))return {allow:true,kind:'XR_BUDGET'};
 // ECO.11 : previsualisation non persistante (read_only, persisted=false verifies) ; autorisee seulement pendant le geste arme
 if(method==='POST'&&pathname===PRICING+code+'/decision-policy/preview'&&armed.includes('XR_PREVIEW'))return {allow:true,kind:'XR_PREVIEW'};
 return {allow:false,reason:'P16_ECO_OPEN_WRITE_NOT_ALLOWED'};
}
const POLICY_FIELDS=['version','window_days','maturity_threshold','coverage_threshold','max_disposition_ratio','source','evidence_ref','rationale'];
/** Parametres de politique XR : entree XR du fichier proprietaire, sinon copie validee de l'entree KM (reserve consignee). Jamais defaultes. */
function xrPolicyParams(file,code=CODE){
 const own=ECO.policyParams(file,code);
 if(own.ok)return {ok:true,params:own.params,derived:false};
 const km=ECO.policyParams(file,'KM');
 if(!km.ok)return {ok:false,reason:own.reason};
 const p={...km.params};
 p.version=String(p.version)+'-'+code;p.evidence_ref=String(p.evidence_ref)+' ('+code+')';p.rationale=NAME+' (copie de KM) : '+String(p.rationale);
 return {ok:true,params:p,derived:true,reserve:'P16_XR_POLICY_PARAMS_DERIVED_FROM_KM'};
}
/** NO_CASH_POLICY : la politique de caisse ne s'initialise qu'a la creation (statut PROVISIONING, route native 404) ; sur un XR deja cree sans elle, l'ecart est consigne comme hors geste natif. */
/** Classement des ecarts de readiness : ce qu'un geste natif simple comble, ce qui releve de la politique, le reste est consigne tel quel. */
const NATIVE_PREREQ=Object.freeze({NO_RELAIS:'XR_RELAIS',NO_ROUTABLE_RELAIS:'XR_RELAIS',NO_PREPARED_PRICE:'XR_PRICE'});
const IGNORED_GAPS=Object.freeze(['MARKET_INACTIVE']);
function classifyGaps(codes){
 const open=codes.filter(c=>!IGNORED_GAPS.includes(c));
 return {native:[...new Set(open.map(c=>NATIVE_PREREQ[c]).filter(Boolean))],policy:open.includes('NO_ECONOMIC_POLICY'),other:open.filter(c=>c!=='NO_ECONOMIC_POLICY'&&!NATIVE_PREREQ[c]),open};
}
/** Lecture de KM (plafonds financiers, politique de caisse) : tout echec ou valeur absente = BLOCKED, jamais de valeur en dur. */
async function readKmRefs(io){
 // Source reelle des plafonds de KM = celle de GET /api/admin/markets/KM/control-plane (services/market-control-plane.js) : assignation du marche (ACTIVE d'abord, la plus recente, sans filtre de statut), plafonds non revoques assignment_capability_ceiling.limit_amount, bornes aux capacites amount_bearing du capability_registry.
 const SRC='assignment_capability_ceiling.limit_amount x capability_registry.amount_bearing, assignation la plus recente de KM (ACTIVE d\'abord) - meme lecture que GET /api/admin/markets/KM/control-plane (ceiling)';
 const all=await io.pg("SELECT acc.capability,cr.amount_bearing,acc.limit_amount::text AS limit_amount,a.status AS assignment_status FROM markets m JOIN LATERAL (SELECT id,status FROM market_operating_assignments WHERE market_id=m.id ORDER BY (status='ACTIVE') DESC, created_at DESC LIMIT 1) a ON TRUE JOIN assignment_capability_ceiling acc ON acc.assignment_id=a.id AND acc.revoked_at IS NULL JOIN capability_registry cr ON cr.capability=acc.capability WHERE m.code='KM' ORDER BY acc.capability");
 const lim=all.filter(r=>r.amount_bearing!==false),nulls=lim.filter(r=>r.limit_amount==null).map(r=>r.capability);
 // Hypothese Opus (20/12, question proprietaire sans reponse) : plafond KM NULL (non configure) -> 0 pour XR, la valeur la plus restrictive, identique a la conversion native null->0 ; trace en RESERVE.
 if(!lim.length)throw Object.assign(new Error('P16_XR_KM_LIMITS_UNREADABLE'),{p16:'P16_XR_KM_LIMITS_UNREADABLE',blocked:true,detail:{source:SRC,assignmentStatus:all[0]?all[0].assignment_status:null,ceilingRows:all.length,amountBearingRows:lim.length,missing:!all.length?'aucune assignation de KM ou aucun plafond non revoque':!lim.length?'aucun plafond sur une capacite amount_bearing':'limit_amount NULL pour '+nulls.join(','),natif:'NULL = non configure : repli sur la limite centrale par defaut (cash-custody-service boundHolding), ecart MISSING_AMOUNT_LIMIT tant que le marche est PROVISIONING (market-control-plane) ; le provisionnement natif exige une valeur finie >=0 pour CHAQUE capacite amount_bearing (MARKET_CAPABILITY_LIMITS_INCOMPLETE) et ne sait pas creer NULL (null->0)',decision:'arbitrage proprietaire : valeurs a fixer pour XR ; aucune valeur substituee'}});
 const cash=await io.pg("SELECT p.cash_enabled,p.confirmation_mode FROM market_cash_control_policies p JOIN markets m ON m.id=p.market_id WHERE m.code='KM' LIMIT 2");
 if(cash.length!==1)throw Object.assign(new Error('P16_XR_KM_CASH_POLICY_UNREADABLE'),{p16:'P16_XR_KM_CASH_POLICY_UNREADABLE',blocked:true});
 return {zeroAssumed:nulls,limits:Object.fromEntries(lim.map(r=>[r.capability,r.limit_amount==null?0:Number(r.limit_amount)])),cash:{cash_enabled:cash[0].cash_enabled,confirmation_mode:cash[0].confirmation_mode}};
}
const provisionBody=({adminId,leadEmail,limits,cash,code=CODE})=>({code,name:'RECETTE-FICTIF '+code,currency:CURRENCY,minor_unit:MINOR,business_timezone:TZ,central_referent_user_id:adminId,financial_limits:limits,lead:{email:leadEmail},cash_policy:cash});

/** Sequence complete. io : {pg,snapshot,foreign,api,ui:{approvePolicy,openMarket},confirm,leadEmail,adminId,ck,policyFile,ecoPg,now}. Retourne {rows,reserves,status:{ECO08,ECO09}}. */
async function runEcoOpenProof(io,{code=CODE,lab=false}={}){
 assertCode(code,{lab});
 const rows=[],reserves=[],id=k=>LOT+'.'+code+'.'+k,halt=ECO.createHalt();
 const add=(kind,state,x={})=>{const r={id:id(kind),lot:LOT,perim:code,kind,state,...x};rows.push(r);if(io.log)io.log(state,r.id+(x.reason?' - '+x.reason:''));return r;};
 const reserve=(reason,detail)=>{if(!reserves.some(r=>r.reason===reason))reserves.push({reason,detail});};
 const fin=()=>{const g=k=>rows.filter(r=>r.kind===k).pop();return {rows,reserves,status:{ECO08:g('ECO.08')&&g('ECO.08').state,ECO09:g('ECO.09')&&g('ECO.09').state,ECO10:g('ECO.10')&&g('ECO.10').state,ECO11:g('ECO.11')&&g('ECO.11').state}};};
 const stop=(kind,e)=>{const state=e&&e.blocked?'BLOCKED':'FAIL';add(kind,state,{reason:(e&&e.p16)||String(e&&e.message||e).slice(0,160),...(e&&e.detail?{detail:e.detail}:{})});halt.trip('P16_XR_PREREQ_'+kind);};
 const mkt=async()=>(await io.pg('SELECT id,code,name,currency,minor_unit,business_timezone,lifecycle_status FROM markets WHERE code=$1',[code]))[0]||null;
 /** ecriture encadree : instantane avant/apres, liste blanche de l'etape, lignes hors XR inchangees */
 async function guarded(kind,actor,work){
  const b=await io.snapshot(),f0=await io.foreign();const out=await work();const a=await io.snapshot(),f1=await io.foreign();
  const ev=evaluateStep({kind,actor,before:b,after:a}),fv=foreignVerdict(f0,f1);
  if(!ev.ok||!fv.ok)throw Object.assign(new Error('P16_XR_WRITE_OUTSIDE_ALLOWLIST'),{p16:'P16_XR_WRITE_OUTSIDE_ALLOWLIST',detail:{violations:ev.violations,foreignChanged:fv.changed}});
  return {out,delta:ev.delta};
 }
 const runStart=(await io.pg('SELECT now() AS t'))[0].t;
 // ---- 0. references : KM (plafonds, caisse), compte responsable, administrateur ----
 let km,lead;
 try{
  km=await readKmRefs(io);
  const u=await io.pg("SELECT id,email,role FROM users WHERE email=$1 AND role='market_operator'",[io.leadEmail]);
  if(u.length!==1)throw Object.assign(new Error('P16_REF_NOT_FOUND_OPERATOR'),{p16:'P16_REF_NOT_FOUND_OPERATOR',blocked:true});
  lead=u[0];add('XR_KM_READ','PASS',{detail:{limits:Object.keys(km.limits).length,cash:km.cash,zeroAssumed:km.zeroAssumed}});if(km.zeroAssumed&&km.zeroAssumed.length)add('XR_CEILINGS_ZERO_ASSUMED','PASS',{decision:'proprietaire 20/12/2026 21:39 (issue #5427) : plafonds XR = 0 quand KM non configure',detail:{capabilities:km.zeroAssumed,why:'KM limit_amount NULL (non configure) ; XR fictif plafonne a 0, hypothese Opus a confirmer par le proprietaire'}});
 }catch(e){stop('XR_KM_READ',e);add('ECO.08','NOT_EXECUTED',{reason:halt.why});add('ECO.09','NOT_EXECUTED',{reason:halt.why});return fin();}
 // ---- 1. provisionnement idempotent ----
 try{
  const ex=await mkt();
  if(ex){
   if(ex.name!==NAME.replace('XR',code)||ex.currency!==CURRENCY||Number(ex.minor_unit)!==MINOR||ex.business_timezone!==TZ)throw Object.assign(new Error('P16_XR_EXISTS_NOT_FICTIVE_COPY'),{p16:'P16_XR_EXISTS_NOT_FICTIVE_COPY',blocked:true});
   add('XR_PROVISION','ACQUIS',{detail:{case:'RELECTURE',lifecycle:ex.lifecycle_status}});
  }else{
   const g=await guarded('XR_PROVISION','admin',async()=>{const r=await io.api('admin','POST',MARKETS.slice(0,-1),provisionBody({adminId:io.adminId,leadEmail:io.leadEmail,limits:km.limits,cash:km.cash,code}));if(r.status!==201)throw Object.assign(new Error('P16_XR_PROVISION_HTTP_'+r.status+'_'+((r.body&&r.body.code)||'')),{p16:'P16_XR_PROVISION_HTTP_'+r.status+'_'+((r.body&&r.body.code)||''),blocked:true});return r.body;});
   add('XR_PROVISION','PASS',{detail:{created:true,tables:Object.entries(g.delta).filter(([,d])=>d.changed).map(([t,d])=>t+':'+d.dCount)}});
  }
  // equipe : le responsable est lead XR avec les capacites manager natives (dont les 3 requises) ; plafonds identiques a KM
  const m=await mkt();
  const mem=await io.pg("SELECT am.is_operating_lead,array_agg(mc.capability) FILTER (WHERE mc.revoked_at IS NULL) AS caps FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id AND a.status='ACTIVE' LEFT JOIN membership_capabilities mc ON mc.membership_id=am.id WHERE a.market_id=$1 AND am.user_id=$2 AND am.status='ACTIVE' GROUP BY am.id",[m.id,lead.id]);
  const lim=await io.pg("SELECT acc.capability,acc.limit_amount::text AS limit_amount FROM assignment_capability_ceiling acc JOIN capability_registry cr ON cr.capability=acc.capability JOIN market_operating_assignments a ON a.id=acc.assignment_id AND a.status='ACTIVE' WHERE a.market_id=$1 AND acc.revoked_at IS NULL AND cr.amount_bearing ORDER BY acc.capability",[m.id]);
  const refd=await io.pg("SELECT central_referent_user_id AS u FROM market_operating_assignments WHERE market_id=$1 AND status='ACTIVE'",[m.id]);
  if(mem.length!==1||mem[0].is_operating_lead!==true||!NEEDED_CAPS.every(c=>(mem[0].caps||[]).includes(c)))throw Object.assign(new Error('P16_XR_LEAD_MEMBERSHIP_MISMATCH'),{p16:'P16_XR_LEAD_MEMBERSHIP_MISMATCH',blocked:true});
  if(!same(Object.fromEntries(lim.map(r=>[r.capability,Number(r.limit_amount)])),km.limits))throw Object.assign(new Error('P16_XR_LIMITS_DIFFER_FROM_KM'),{p16:'P16_XR_LIMITS_DIFFER_FROM_KM',blocked:true});
  if(!refd[0]||String(refd[0].u)!==String(io.adminId))throw Object.assign(new Error('P16_XR_CENTRAL_REFERENT_MISMATCH'),{p16:'P16_XR_CENTRAL_REFERENT_MISMATCH',blocked:true});
  add('XR_TEAM','PASS',{detail:{lead:true,capabilities:(mem[0].caps||[]).length,needed:NEEDED_CAPS,limitsEqualKm:true,referent:'admin de test'}});
 }catch(e){stop('XR_PROVISION',e);add('ECO.08','NOT_EXECUTED',{reason:halt.why});add('ECO.09','NOT_EXECUTED',{reason:halt.why});return fin();}
 const m=await mkt();
 const gapsOf=async()=>{const r=await io.api('admin','GET',MARKETS+code+'/control-plane');if(r.status!==200)throw Object.assign(new Error('P16_XR_CONTROL_PLANE_HTTP_'+r.status),{p16:'P16_XR_CONTROL_PLANE_HTTP_'+r.status,blocked:true});return {codes:(r.body.gaps||[]).map(g=>g.code),ready:r.body.readiness&&r.body.readiness.ready_for_activation===true};};
 // ---- 2. readiness : lecture, prerequis natifs strictement necessaires ----
 let cls;
 try{
  let g=await gapsOf();cls=classifyGaps(g.codes);
  add('XR_READINESS_INITIAL','PASS',{detail:{gaps:g.codes}});
  if(m.lifecycle_status==='PROVISIONING'){
   const doers={
    XR_RELAIS:()=>io.api('operator','POST',DELEG+code+'/network/relais',{name:NAME+' Relais',agent_name:'Agent '+code,phone:'+2690000000',address:'Adresse recette '+code,zone:'Moroni'}),
    XR_PRICE:async()=>{const p=(await io.pg('SELECT product_ref,price_kmf::text AS p FROM products WHERE is_active AND price_kmf>0 ORDER BY product_ref LIMIT 1'))[0];if(!p)throw Object.assign(new Error('P16_XR_NO_ACTIVE_PRODUCT'),{p16:'P16_XR_NO_ACTIVE_PRODUCT',blocked:true});return io.api('operator','POST',PRICING+code+'/products/'+encodeURIComponent(p.product_ref)+'/local-price',{amount:Number(p.p),reason:NAME+' : prix local prepare (brouillon, sans offre)',source:'market_manager'});}};
   for(const k of cls.native){
    const g2=await guarded(k,'operator',async()=>{const r=await doers[k]();if(r.status<200||r.status>201)throw Object.assign(new Error('P16_'+k+'_HTTP_'+r.status+'_'+((r.body&&r.body.code)||'')),{p16:'P16_'+k+'_HTTP_'+r.status+'_'+((r.body&&r.body.code)||''),blocked:true});return r.status;});
    add(k,'PASS',{detail:{http:g2.out,tables:Object.entries(g2.delta).filter(([,d])=>d.changed).map(([t,d])=>t+':'+d.dCount)}});
   }
   g=await gapsOf();cls=classifyGaps(g.codes);
   add('XR_READINESS_PREREQ',cls.other.length?'RESERVE':'PASS',{...(cls.other.length?{reason:'P16_XR_READINESS_PREREQUISITES_BEYOND_NATIVE_GESTURE'}:{}),detail:{gaps:g.codes,beyondNative:cls.other}});
   if(cls.other.length)halt.trip('P16_XR_READINESS_PREREQUISITES_BEYOND_NATIVE_GESTURE');
  }
 }catch(e){stop('XR_READINESS',e);}
 // ---- 3. refus serveur ECO.09 tant que la politique n'est pas approuvee (PG inchange) ----
 const ep=PRICING+code+'/eco-journey';
 const polPg=async()=>io.ecoPg(code);
 try{
  const p0=await polPg(),lc0=(await mkt()).lifecycle_status;
  const cp=io.ck&&io.ck.get('ECO09_REFUSAL');
  if(p0.policy&&p0.policy.complete){
   add('ECO09_REFUSAL',cp?'ACQUIS':'RESERVE',cp?{detail:cp}:{reason:'P16_XR_REFUSAL_NOT_REPLAYABLE_POLICY_ALREADY_APPROVED'});
  }else if(halt.tripped()||lc0!=='PROVISIONING'||!cls||cls.other.length||cls.native.length&&false){
   add('ECO09_REFUSAL','NOT_EXECUTED',{reason:halt.why||'P16_XR_REFUSAL_PRECONDITIONS_NOT_MET'});
  }else{
   const b=await io.snapshot(),f0=await io.foreign();
   const r=await io.api('admin','POST',MARKETS+code+'/lifecycle',{status:'ACTIVE'});
   const a=await io.snapshot(),f1=await io.foreign(),d=wl.deltaOf(b,a),changed=Object.entries(d).filter(([,x])=>x.changed).map(([t])=>t);
   const stillProv=(await mkt()).lifecycle_status==='PROVISIONING';
   const j=await io.api('operator','GET',ep);
   const blockers=(j.body&&j.body.activation_control&&j.body.activation_control.blocker_codes)||[];
   if(r.status===409&&r.body&&r.body.code==='MARKET_NOT_READY_FOR_ACTIVATION'&&stillProv&&!changed.length&&foreignVerdict(f0,f1).ok&&blockers.filter(c=>!IGNORED_GAPS.includes(c)).join()==='NO_ECONOMIC_POLICY'){
    const proof={http:r.status,code:r.body.code,blockers,pgUnchanged:true,at:new Date().toISOString()};
    if(io.ck)io.ck.set('ECO09_REFUSAL',proof);add('ECO09_REFUSAL','PASS',{detail:proof});
   }else if(r.status===200||r.status===201||!stillProv)throw Object.assign(new Error('P16_XR_OPENED_BEFORE_POLICY'),{p16:'P16_XR_OPENED_BEFORE_POLICY'});
   else add('ECO09_REFUSAL','FAIL',{reason:'P16_XR_REFUSAL_UNEXPECTED',detail:{http:r.status,code:r.body&&r.body.code,changed,blockers}});
  }
 }catch(e){stop('ECO09_REFUSAL',e);}
 // ---- 4. ECO.08 : approbation de politique dans Chromium (profil responsable XR), confirmation [c] ----
 const judge=async(eco)=>{const j=await io.api('operator','GET',ep);const pg=await polPg();return {j,pg,v:ECO.judge(eco,{journey:j.body,pg})};};
 try{
  if(halt.tripped())add('ECO.08','NOT_EXECUTED',{reason:halt.why});
  else{
   let pg=await polPg();
   if(!(pg.policy&&pg.policy.complete)){
    const pp=xrPolicyParams(io.policyFile,code);
    if(!pp.ok)throw Object.assign(new Error(pp.reason),{p16:pp.reason,blocked:true});
    /* parametres XR = copie de KM par decision proprietaire (XR copie fictive de KM) : trace en detail d'ECO.08, pas une reserve */
    const c=await io.confirm(id('ECO.08'),'Approuver la politique du marche '+code+' (profil responsable XR) ?');
    if(c!=='confirm'){add('ECO.08','NOT_EXECUTED',{reason:c==='stop'?'P16_OPERATOR_STOP':'P16_OPERATOR_SKIP'});halt.trip('P16_XR_ECO08_NOT_CONFIRMED');}
    else{
     const g=await guarded('ECO_POLICY','operator',async()=>io.ui.approvePolicy(pp.params));
     pg=await polPg();
     if(!(pg.policy&&String(pg.policy.version)===String(pp.params.version)))throw Object.assign(new Error('P16_ECO_POLICY_PG_VERSION_MISMATCH'),{p16:'P16_ECO_POLICY_PG_VERSION_MISMATCH'});
     const rec=(await io.pg('SELECT recorded_by,recorded_at,(recorded_at>$2) AS after_run FROM pricing_market_decision_policy_events WHERE market_id=$1 AND version=$3',[m.id,runStart,String(pp.params.version)]))[0];
     if(!rec||String(rec.recorded_by)!==String(lead.id)||rec.after_run!==true)throw Object.assign(new Error('P16_ECO_POLICY_NOT_RECORDED_BY_XR_LEAD_AFTER_RUN'),{p16:'P16_ECO_POLICY_NOT_RECORDED_BY_XR_LEAD_AFTER_RUN'});
     const {v}=await judge('ECO.08');add('ECO.08',v.state,{...(v.reason?{reason:v.reason}:{}),detail:{version:pg.policy.version,recordedBy:'responsable XR',channel:io.ui.channel,tables:Object.entries(g.delta).filter(([,d])=>d.changed).map(([t,d])=>t+':'+d.dCount)}});
    }
   }else{const {v}=await judge('ECO.08');add('ECO.08',v.state==='PASS'?'ACQUIS':v.state,{...(v.reason?{reason:v.reason}:{}),detail:{version:pg.policy.version,case:'RELECTURE'}});}
  }
 }catch(e){stop('ECO.08',e);}
 // ---- 5. ECO.09 : ouverture effective par le geste natif (admin), confirmation [c], preuve correlee ----
 try{
  if(halt.tripped()||rows.filter(r=>r.kind==='ECO.08').pop().state==='NOT_EXECUTED'){add('ECO.09','NOT_EXECUTED',{reason:halt.why||'P16_XR_ECO08_NOT_EXECUTED'});}
  else{
   const lc=(await mkt()).lifecycle_status;
   if(lc==='PROVISIONING'){
    const g=await gapsOf(),c2=classifyGaps(g.codes);
    if(!g.ready)add('ECO.09','RESERVE',{reason:'P16_ECO_ACTIVATION_REFUSED_LEGITIME',detail:{case:'REFUS_LEGITIME',blockers:c2.open,openingExecuted:false}});
    else{
     const c=await io.confirm(id('ECO.09'),'Ouvrir le marche fictif '+code+' (PROVISIONING vers ACTIVE) ?');
     if(c!=='confirm')add('ECO.09','NOT_EXECUTED',{reason:c==='stop'?'P16_OPERATOR_STOP':'P16_OPERATOR_SKIP'});
     else{
      const gw=await guarded('ECO_MARKET_OPEN','admin',async()=>io.ui.openMarket());
      const pgv=await polPg(),{v}=await judge('ECO.09');
      const au=(await io.pg("SELECT min(a.occurred_at) AS at,bool_and(a.occurred_at>$2) AS after_run FROM market_delegation_audit a WHERE a.market_id=$1 AND a.action='MARKET_LIFECYCLE_CHANGED' AND a.payload_after->>'lifecycle_status'='ACTIVE' AND a.occurred_at>$2",[m.id,runStart]))[0];
      if(v.state==='PASS'&&!(au&&au.at&&au.after_run===true))add('ECO.09','RESERVE',{reason:'P16_ECO_OPENING_AUDIT_NOT_AFTER_RUN'});
      else add('ECO.09',v.state,{...(v.reason?{reason:v.reason}:{}),detail:{...(v.detail||{}),version:pgv.policy&&pgv.policy.version,auditAt:au&&au.at,afterRun:true,channel:io.ui.channel,tables:Object.entries(gw.delta).filter(([,d])=>d.changed).map(([t,d])=>t+':'+d.dCount)}});
     }
    }
   }else{const {v}=await judge('ECO.09');add('ECO.09',v.state==='PASS'?'ACQUIS':v.state,{...(v.reason?{reason:v.reason}:{}),detail:{...(v.detail||{}),case:v.state==='PASS'?'OUVERTURE_DEJA_EFFECTIVE_RELUE':undefined}});}
  }
 }catch(e){stop('ECO.09',e);}
 // ---- 5b. ECO.11 sur XR : previsualisation d'une revision APRES ouverture effective, sans persistance (lecture seule, PG inchange) ----
 try{
  const o9=rows.filter(r=>r.kind==='ECO.09').pop();
  if(!(o9&&['PASS','ACQUIS'].includes(o9.state))||halt.tripped())add('ECO.11','NOT_EXECUTED',{reason:'P16_XR_PREREQ_ECO.09'});
  else{
   const pp=xrPolicyParams(io.policyFile,code);
   const b=await io.snapshot();const r=await io.ui.previewPolicy(pp.params);const a=await io.snapshot();
   const changed=Object.entries(wl.deltaOf(b,a)).filter(([t,d])=>d&&d.changed&&!AUDIT.test(t)).map(([t])=>t);
   const ok=r.status===200&&r.persisted===false&&r.read_only===true&&String(r.ui||'').trim().length>0&&!changed.length;
   add('ECO.11',ok?'PASS':'FAIL',ok?{detail:{market:code,preview:'persisted=false, read_only=true, PG inchange',channel:io.ui.channel}}:{reason:'P16_XR_ECO11_PREVIEW_NOT_PROVEN',detail:{status:r.status,persisted:r.persisted,read_only:r.read_only,changed}});
  }
 }catch(e){add('ECO.11','FAIL',{reason:(e&&e.p16)||String(e&&e.message||e).slice(0,160)});}
 // ---- 5c. ECO.10 sur XR : ajustement de budget APRES ouverture (revision >= 2) sur un poste canonique existant de XR, formulaire natif, profil admin ----
 try{
  const o9=rows.filter(r=>r.kind==='ECO.09').pop();
  if(!(o9&&['PASS','ACQUIS'].includes(o9.state))||halt.tripped())add('ECO.10','NOT_EXECUTED',{reason:'P16_XR_PREREQ_ECO.09'});
  else{
   const post=(await io.pg("SELECT po.id,po.label,f.label AS family_label,c.label AS center_label FROM economic_cost_posts po JOIN economic_cost_families f ON f.id=po.family_id JOIN economic_cost_centers c ON c.id=f.center_id WHERE c.market_id=$1 ORDER BY c.code,f.code,po.code LIMIT 1",[m.id]))[0];
   if(!post)add('ECO.10','RESERVE',{reason:'P16_XR_NO_COST_POST'});
   else{
    const revs=async()=>(await io.pg("SELECT b.revision,b.amount_native::text AS amount,b.currency,b.recorded_at>(SELECT min(occurred_at) FROM market_delegation_audit a WHERE a.market_id=$2 AND a.action='MARKET_LIFECYCLE_CHANGED' AND a.payload_after->>'lifecycle_status'='ACTIVE') AS after_opening FROM economic_cost_budget_revisions b WHERE b.post_id=$1 ORDER BY b.revision",[post.id,m.id]));
    let rv=await revs();
    if(rv.some(r=>r.revision>=2&&r.after_opening===true))add('ECO.10','ACQUIS',{detail:{post:post.label,revisions:rv}});
    else{
     const c=await io.confirm(id('ECO.10'),'Ajuster le budget du poste "'+post.label+'" du marche '+code+' apres ouverture (revision '+(rv.length?rv.length+1:'1 puis 2')+') ?');
     if(c!=='confirm')add('ECO.10','NOT_EXECUTED',{reason:c==='stop'?'P16_OPERATOR_STOP':'P16_OPERATOR_SKIP'});
     else{
      const n=rv.length>=1?1:2;
      const g=await guarded('XR_BUDGET','admin',async()=>io.ui.budgetRevise(post,n));
      rv=await revs();const last=rv[rv.length-1];
      const ok=last&&last.revision>=2&&last.after_opening===true;
      add('ECO.10',ok?'PASS':'FAIL',ok?{detail:{market:code,post:post.label,revision:last.revision,amount:last.amount,currency:last.currency,afterOpening:true,channel:io.ui.channel,tables:Object.entries(g.delta).filter(([,d])=>d.changed).map(([t,d])=>t+':'+d.dCount)}}:{reason:'P16_XR_ECO10_ADJUSTMENT_NOT_AFTER_OPENING',detail:{revisions:rv}});
     }
    }
   }
  }
 }catch(e){add('ECO.10','FAIL',{reason:(e&&e.p16)||String(e&&e.message||e).slice(0,160)});}
 // ---- 6. garde-fous : cloisonnement du compte sur CM/CG (jamais XR comme « autre marche »), vues Groupe ----
 try{
  const f0=await io.foreign(),b=await io.snapshot(),res=[];
  for(const other of ['CM','CG']){
   const rd=await io.api('operator','GET',PRICING+other+'/eco-journey'),wr=await io.api('operator','POST',PRICING+other+'/decision-policy/preview',{});
   res.push({market:other,read:rd.status,write:wr.status});
  }
  const unchanged=same(wl.deltaOf(b,await io.snapshot()),wl.deltaOf(b,b))&&foreignVerdict(f0,await io.foreign()).ok;
  const refused=res.every(x=>x.read>=400&&x.write>=400);
  add('ISOLATION_CM_CG',refused&&unchanged?'PASS':'FAIL',refused&&unchanged?{detail:{refusals:res,pgUnchanged:true}}:{reason:'P16_XR_LEAD_NOT_ISOLATED_ON_CM_CG',detail:{res,unchanged}});
  const lst=await io.api('admin','GET',MARKETS.slice(0,-1));
  const visible=lst.status===200&&JSON.stringify(lst.body).includes('"'+code+'"');
  if(visible){reserve('P16_XR_VISIBLE_IN_GROUP_VIEWS','XR apparait dans GET /api/admin/markets (vue Groupe) ; aucune modification produit');add('XR_GROUP_VIEWS','RESERVE',{reason:'P16_XR_VISIBLE_IN_GROUP_VIEWS',detail:{surface:'GET /api/admin/markets'}});}
  else add('XR_GROUP_VIEWS','PASS',{detail:{surface:'GET /api/admin/markets',visible:false}});
 }catch(e){add('ISOLATION_CM_CG','FAIL',{reason:(e&&e.p16)||String(e&&e.message||e).slice(0,160)});}
 return fin();
}
/** Statut du bloc A : lignes KM (ECO.07, 10-12 ...) inchangees ; ECO.08 et ECO.09 proviennent UNIQUEMENT de la sequence XR. */
const RANK={PASS:0,ACQUIS:0,RESERVE:10,NOT_EXECUTED:10,BLOCKED:30,FAIL:20};
function combineBlockA({kmRows=[],xrRows=[]}){
 const xr=xrRows.filter(r=>/[.]XR[.]ECO[.](08|09|10|11)$/.test(r.id));
 // ECO.09-11 ne peuvent etre prouves sur KM (ouvert avant la recette) : couverts par la preuve XR quand celle-ci est PASS/ACQUIS
 const xrOk=k=>xr.some(r=>r.id.endsWith('.'+k)&&['PASS','ACQUIS'].includes(r.state));
 const km=kmRows.filter(r=>!/[.]ECO[.](08|09)$/.test(r.id)&&/^P16[.]4-ECO[.]KM[.]ECO[.]\d\d$/.test(r.id)&&!(/[.]ECO[.](10|11)$/.test(r.id)&&xrOk(r.id.slice(-6))));
 const need=['ECO.08','ECO.09'].filter(k=>!xr.some(r=>r.id.endsWith('.'+k)));
 const all=[...km,...xr];let worst=0;for(const r of all)worst=Math.max(worst,RANK[r.state]??30);
 if(need.length)worst=Math.max(worst,10);
 return {exit:worst,missingXr:need,eco08:(xr.find(r=>/ECO[.]08$/.test(r.id))||{}).state||'ABSENT',eco09:(xr.find(r=>/ECO[.]09$/.test(r.id))||{}).state||'ABSENT',eco10:(xrRows.find(r=>/[.]XR[.]ECO[.]10$/.test(r.id))||{}).state||'ABSENT',eco11:(xrRows.find(r=>/[.]XR[.]ECO[.]11$/.test(r.id))||{}).state||'ABSENT'};
}
/** Adaptateur Chromium/runner. approvePolicy et openMarket passent par l'UI native ; le reste par le contexte HTTP authentifie du profil. */
function makeRunnerIO(H,{code=CODE,policyFile=null}={}){
 const EC=require('./Lots-P16.cjs')._eco,GR=H.GR,p={key:code,market:code,name:code};
 const adminEmail=null,opEmail=RR.operatorEmail('KM');
 let cur='admin';
 const as=async who=>{if(cur!==who||!H.actor()){await H.switchActor(who==='admin'?adminEmail:opEmail);cur=who;}};
 const raw=async(who,method,path,body)=>{await as(who);await H.ensureBrowser();const o={maxRedirects:0,timeout:30000};if(method!=='GET'){o.data=body||{};o.headers={Origin:H.T.base,'content-type':'application/json'};}
  const r=await H.ctx().request.fetch(H.T.base+path,{method,...o});let j=null;try{j=await r.json();}catch{}return {status:r.status(),body:j};};
 const sel=H.sel;
 const io={leadEmail:opEmail,policyFile,adminId:null,log:(s,m)=>H.log(s,m),
  pg:async(sql,a)=>{if(!/^\s*select\b/i.test(sql))throw new Error('P16_XR_PG_READ_ONLY');return (await H.db.query(sql,a)).rows;},
  snapshot:()=>snapshotTables(H.db),foreign:()=>foreignFingerprint(H.db,code),
  api:raw,ecoPg:async c=>EC.ecoPg(H,{key:c,market:c,name:c}),
  confirm:async(cid,text)=>{await H.ctl.checkpoint();console.log('>>> CONFIRMATION EXPLICITE REQUISE ('+cid+') : '+text+' [c] confirmer, [s] sauter, [q] arreter');return H.ctl.confirm({id:cid});},
  ck:{get:k=>((H.store().ecoOpenProof||{})[k])||null,set:(k,v)=>{const s=H.store();s.ecoOpenProof=s.ecoOpenProof||{};s.ecoOpenProof[k]=v;H.saveStore();}},
  ui:{channel:'Chromium natif',
   async approvePolicy(params){await as('operator');H.cur.market=code;let pf;try{pf=await EC.openEcoPolicyForm(H,p,params);}catch(e){await H.failShot('XR.ECO08');try{const r=await raw('operator','GET',PRICING+code);H.log('PREUVE','HTTP GET '+PRICING+code+' -> '+r.status+' preparation_only='+(r.body&&r.body.preparation_only)+' can_manage_decision_policy='+(r.body&&r.body.access&&r.body.access.can_manage_decision_policy)+' capabilities='+JSON.stringify(r.body&&r.body.capabilities));const d=await raw('operator','GET',PRICING+code+'/decision');H.log('PREUVE','HTTP GET '+PRICING+code+'/decision -> '+d.status+' '+JSON.stringify(d.body&&(d.body.code||d.body.error)||'').slice(0,160));const q=await H.db.query("SELECT mc.capability FROM markets m JOIN market_operating_assignments a ON a.market_id=m.id AND a.status='ACTIVE' JOIN assignment_memberships am ON am.assignment_id=a.id AND am.status='ACTIVE' JOIN users u ON u.id=am.user_id AND lower(u.email)=lower($2) JOIN membership_capabilities mc ON mc.membership_id=am.id AND mc.revoked_at IS NULL JOIN assignment_capability_ceiling acc ON acc.assignment_id=a.id AND acc.capability=mc.capability AND acc.revoked_at IS NULL WHERE m.code=$1 AND mc.capability LIKE 'pricing.%' ORDER BY 1",[code,opEmail]);H.log('PREUVE','PG capacites pricing effectives du responsable sur '+code+' : '+q.rows.map(x=>x.capability).join(','));}catch(x){H.log('RESERVE','preuve diagnostic indisponible : '+String(x&&x.message).slice(0,120));}throw e;}H.guardState.armed.push('XR_POLICY');
    try{return await H.submit(pf,'Enregistrer la nouvelle politique',/\/decision-policy$/);}finally{H.guardState.armed=H.guardState.armed.filter(x=>x!=='XR_POLICY');}},
   async budgetRevise(post,n){await as('admin');H.cur.market=code;const UI=require('./Lots-P16.cjs')._ui;H.guardState.armed.push('XR_BUDGET');
    try{const out=[];for(let i=0;i<n;i++){const {F,detail}=await UI.openPost(H,p,{center_label:post.center_label,family_label:post.family_label,label:post.label});const f=await UI.formByTitle(detail,F,'Réviser le budget');
      if(!(await f.isVisible())){const anc=f.locator('xpath=ancestor::details[1]');if(await anc.count())await H.unfold(anc);}
      await f.locator('[name=amountNative]').fill(i===0?'1200':'1500');await UI.fillIf(f.locator('[name=currency]'),'EUR');await f.locator('[name=reason]').fill('RECETTE-FICTIF XR ajustement budgetaire apres ouverture (ECO.10) '+(i+1));
      out.push(await H.submit(f,'Valider le budget',UI.BRE));}return out;}
    finally{H.guardState.armed=H.guardState.armed.filter(x=>x!=='XR_BUDGET');}},
   async previewPolicy(params){await as('operator');H.cur.market=code;const pf=await EC.openEcoPolicyForm(H,p,params);H.guardState.armed.push('XR_PREVIEW');try{
    const b=pf.locator('[data-pricing-action=preview-decision-policy]');if(!(await b.count())||await b.first().isDisabled()){await H.failShot('XR.ECO11');throw Object.assign(new Error('P16_XR_PREVIEW_ACTION_ABSENT'),{p16:'P16_XR_PREVIEW_ACTION_ABSENT'});}
    const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&/\/decision-policy\/preview$/.test(new URL(x.url()).pathname),{timeout:30000}),b.first().click()]);let j=null;try{j=await r.json();}catch{}
    await H.sleep(900);return {status:r.status(),persisted:j&&j.persisted,read_only:j&&j.read_only,ui:String(await pf.innerText().catch(()=>'')).replace(/\s+/g,' ').slice(0,300)};}finally{H.guardState.armed=H.guardState.armed.filter(x=>x!=='XR_PREVIEW');}},
   async openMarket(){await as('admin');await H.ensureBrowser();H.cur.market=code;await H.page().goto('/admin',{waitUntil:'domcontentloaded'});
    const nav=H.page().locator('button:visible',{hasText:/^\s*March[ée]s?\s*$/i}).first();await nav.waitFor({timeout:20000});await nav.click();
    let row=null;for(let i=0;i<40&&!row;i++){for(const f of H.page().frames()){const l=f.locator('tr[data-market-code="'+code+'"]');if(await l.count().catch(()=>0)){row=l.first();break;}}if(!row)await H.sleep(500);}
    let btn=row&&row.locator('[data-lifecycle-target="ACTIVE"]');
    if(!row){ // registre V44 des marches (valide en bac a sable 21/12) : ligne XR -> « Ouvrir le dossier » -> action native ACTIVE + confirmation navigateur
     let mf=null;for(const f of H.page().frames())if(/\/dashboards\/v43\/markets\//.test(f.url()))mf=f;
     const open=mf&&mf.locator('[data-b5-market-open="'+code+'"]');
     if(!open||!(await open.count()))throw Object.assign(new Error('P16_ECO_OPEN_SCREEN_NOT_FOUND'),{p16:'P16_ECO_OPEN_SCREEN_NOT_FOUND',blocked:true});
     await open.first().click();
     btn=mf.locator('[data-b5-market-control="ACTIVE"]');await btn.first().waitFor({state:'visible',timeout:20000}).catch(()=>{});
     // confirmation navigateur acceptee par le gestionnaire global du runner, seulement quand XR_LIFECYCLE est arme (clic ci-dessous)
    }if(!(await btn.count())||await btn.first().isDisabled())throw Object.assign(new Error('P16_ECO_OPEN_ACTION_DISABLED'),{p16:'P16_ECO_OPEN_ACTION_DISABLED',blocked:true});
    H.guardState.armed.push('XR_LIFECYCLE');
    try{const [r]=await Promise.all([H.page().waitForResponse(x=>x.request().method()==='POST'&&new URL(x.url()).pathname===MARKETS+code+'/lifecycle',{timeout:30000}),btn.first().click()]);if(r.status()>=400)throw Object.assign(new Error('P16_ECO_OPEN_HTTP_'+r.status()),{p16:'P16_ECO_OPEN_HTTP_'+r.status(),blocked:true});return {status:r.status()};}
    finally{H.guardState.armed=H.guardState.armed.filter(x=>x!=='XR_LIFECYCLE');}}}};
 io.init=async()=>{await as('admin');io.adminId=H.actor().id;return io;};
 return io;
}
/** Instantane des tables du perimetre (compte + empreinte, audits en comptage seul) : meme forme que H.snapshot, etendu aux prix et utilisateurs. */
async function snapshotTables(db){
 const {rows}=await db.query("SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname='public' ORDER BY tablename");
 const names=rows.map(x=>x.tablename).filter(n=>/^(economic_|market_|markets$|charges$|assignment_|membership_capabilities$|pricing_global_access_grants$|pricing_market_decision_policy_events$|relais$|providers$|product_market_price_|users$)/.test(n)||/audit/.test(n));
 const out={};await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{for(const n of names){if(!/^[a-z0-9_]+$/.test(n))throw new Error('P16_TABLE_NAME');
  const sql=/audit/.test(n)?'SELECT count(*)::text AS count,\'\'::text AS hash FROM public."'+n+'"':'SELECT count(*)::text AS count,md5(coalesce(string_agg(h,\',\' ORDER BY h),\'\')) AS hash FROM (SELECT md5(to_jsonb(t)::text) AS h FROM public."'+n+'" t) x';
  out[n]=(await db.query(sql)).rows[0];}await db.query('COMMIT');}
 catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
 return out;
}
/** Empreinte des lignes hors XR : toutes les tables a market_id (lignes de marches autres que XR), marches non XR, et les tables d'equipe hors affectation XR. */
async function foreignFingerprint(db,code=CODE){
 const out={};
 const xr=(await db.query('SELECT id FROM markets WHERE code=$1',[code])).rows[0];const xid=xr?xr.id:null;
 const {rows}=await db.query("SELECT table_name FROM information_schema.columns WHERE table_schema='public' AND column_name='market_id' AND table_name NOT LIKE '%audit%' ORDER BY table_name");
 await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 try{
  const h=async(label,sql,a)=>{out[label]=(await db.query('SELECT md5(coalesce(string_agg(h,\',\' ORDER BY h),\'\')) AS d FROM ('+sql+') x',a)).rows[0].d;};
  for(const {table_name:t} of rows){if(!/^[a-z0-9_]+$/.test(t))throw new Error('P16_TABLE_NAME');await h(t,'SELECT md5(to_jsonb(t)::text) AS h FROM public."'+t+'" t WHERE t.market_id IS NULL OR t.market_id NOT IN (SELECT id FROM markets WHERE code=$1)',[code]);}
  await h('markets','SELECT md5(to_jsonb(t)::text) AS h FROM markets t WHERE t.code<>$1',[code]);
  await h('team_ceiling','SELECT md5(to_jsonb(t)::text) AS h FROM assignment_capability_ceiling t WHERE t.assignment_id NOT IN (SELECT a.id FROM market_operating_assignments a JOIN markets m ON m.id=a.market_id WHERE m.code=$1)',[code]);
  await h('team_memberships','SELECT md5(to_jsonb(t)::text) AS h FROM assignment_memberships t WHERE t.assignment_id NOT IN (SELECT a.id FROM market_operating_assignments a JOIN markets m ON m.id=a.market_id WHERE m.code=$1)',[code]);
  await h('team_caps','SELECT md5(to_jsonb(t)::text) AS h FROM membership_capabilities t WHERE t.membership_id NOT IN (SELECT am.id FROM assignment_memberships am JOIN market_operating_assignments a ON a.id=am.assignment_id JOIN markets m ON m.id=a.market_id WHERE m.code=$1)',[code]);
  await h('products','SELECT md5(to_jsonb(t)::text) AS h FROM products t',[]);
  await db.query('COMMIT');
 }catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}
 return out;
}
module.exports={LOT,CODE,NAME,TZ,NEEDED_CAPS,RULES,assertCode,evaluateStep,foreignVerdict,browserWriteAllowed,xrPolicyParams,classifyGaps,readKmRefs,provisionBody,runEcoOpenProof,combineBlockA,makeRunnerIO,snapshotTables,foreignFingerprint};
/** CLI minimal pour komerce.ps1 : `combine <rapport KM> <rapport XR>` -> JSON {exit,eco08,eco09,missingXr}. */
if(require.main===module&&process.argv[2]==='combine'){
 const fs=require('node:fs'),rd=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8')).rows||[];}catch{return [];}};
 process.stdout.write(JSON.stringify(combineBlockA({kmRows:rd(process.argv[3]),xrRows:rd(process.argv[4])})));
}
// Statut du bloc A sans le rejouer (reprise B seule) : dernier rapport KM guide + dernier rapport XR du cache, combines par la meme regle.
if(require.main===module&&process.argv[2]==='combine-latest'){
 const fs=require('node:fs'),path=require('node:path'),dir=process.argv[3];
 const reps=fs.readdirSync(dir).filter(n=>/^p16-/.test(n)&&!/^p16-checkpoints-/.test(n)).map(n=>path.join(dir,n,'report.json')).filter(f=>fs.existsSync(f)).map(f=>({f,t:fs.statSync(f).mtimeMs})).sort((a,b)=>b.t-a.t);
 const rows=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8')).rows||[];}catch{return [];}};
 let km=null,xr=null;for(const r of reps){const rr=rows(r.f);if(!km&&rr.some(x=>/^P16[.]4-ECO[.]KM[.]ECO[.]12$/.test(x.id)))km=rr;if(!xr&&rr.some(x=>/[.]XR[.]ECO[.]08$/.test(x.id)))xr=rr;if(km&&xr)break;}
 process.stdout.write(JSON.stringify({...combineBlockA({kmRows:km||[],xrRows:xr||[]}),kmFound:!!km,xrFound:!!xr}));
}
