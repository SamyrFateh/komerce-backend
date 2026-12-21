'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const L=path.join(__dirname,'..','..','scripts','recette','local'),ORCH=path.join(L,'orchestrator');
const ECO=require(path.join(ORCH,'eco.cjs')),WL=require(path.join(ORCH,'write-allowlist.cjs')),LOC=require(path.join(ORCH,'loc.cjs')),CAND=require(path.join(ORCH,'candidate.cjs')),PK=require(path.join(ORCH,'package-apply.cjs'));
const ps=fs.readFileSync(path.join(L,'komerce.ps1'),'utf8');
const journey=(proof)=>({steps:ECO.IDS.map(id=>({id,status:ECO.KEY_OF[id]&&proof?'DONE':(ECO.KEY_OF[id]?'TODO':'DONE'),...(ECO.KEY_OF[id]&&proof?{proof:{source:proof}}:{})})),progress:{done:1,total:12},availability:{policy_approved:false}});
const v={justification:'Validation du responsable marche',evidence_ref:'revue://km',recorded_at:'t'};
const validations=Object.fromEntries(Object.values(ECO.KEY_OF).map(k=>[k,v]));

test('ECO.03-07 : preuve preparatoire PASS sans politique approuvee ; ECO.08 reste RESERVE',()=>{
 const j=journey('PREPARATION'),pg={policy:null,validations,simulationReadOnly:true};
 for(const id of ['ECO.03','ECO.04','ECO.05','ECO.06','ECO.07']){const r=ECO.judge(id,{journey:j,pg});assert.equal(r.state,'PASS',id);assert.equal(r.detail.independentOfApproval,true);}
 assert.equal(ECO.judge('ECO.08',{journey:j,pg}).state,'RESERVE');
});
test('ECO.03-07 : jamais de PASS sur preuve absente, non vue du serveur ou simulation non prouvee',()=>{
 assert.equal(ECO.judge('ECO.04',{journey:journey(null),pg:{validations}}).reason,'P16_ECO_PREPARATION_NOT_SEEN_BY_SERVER');
 assert.equal(ECO.judge('ECO.05',{journey:journey('PREPARATION'),pg:{validations:{}}}).reason,'P16_ECO_PREPARATION_EVIDENCE_REQUIRED');
 assert.equal(ECO.judge('ECO.07',{journey:journey('PREPARATION'),pg:{validations,simulationReadOnly:null}}).reason,'P16_ECO_SIMULATION_NOT_VERIFIED_READ_ONLY');
 assert.equal(ECO.judge('ECO.03',{journey:journey('PREPARATION'),pg:{validations:{charges:{...v,justification:'court'}}}}).state,'RESERVE');
});
test('ECO.10 : horodatage d ouverture non prouve = RESERVE, jamais PASS',()=>{
 const j=journey('PREPARATION');j.steps.find(s=>s.id==='ECO.10').status='TODO';
 const policy={complete:true,effectiveNotFuture:true,version:'V1'};
 assert.equal(ECO.judge('ECO.10',{journey:j,pg:{policy,adjustment:{opened:true,openedAt:null,revisionsAfterOpening:3}}}).reason,'P16_ECO_OPENING_TIMESTAMP_UNPROVEN');
 assert.equal(ECO.judge('ECO.10',{journey:j,pg:{policy,adjustment:{opened:true,openedAt:'x',revisionsAfterOpening:1}}}).state,'PASS');
});
test('ECO.12 : historique append-only + refus croises lecture ET ecriture requis',()=>{
 const j=journey('PREPARATION'),base={historyCount:2,historyAppendOnly:true,refusals:true,crossWriteRefused:true};
 assert.equal(ECO.judge('ECO.12',{journey:j,pg:base}).state,'PASS');
 assert.equal(ECO.judge('ECO.12',{journey:j,pg:{...base,historyAppendOnly:false}}).reason,'P16_ECO_HISTORY_NOT_VERIFIED_APPEND_ONLY');
 assert.equal(ECO.judge('ECO.12',{journey:j,pg:{...base,crossWriteRefused:false}}).reason,'P16_ECO_SCOPE_REFUSAL_NOT_PROVEN');
});
test('Proprietaires : CM/CG jamais sans autorisation explicite ni avant le pilote KM ; utilisateur fourni par le proprietaire',()=>{
 assert.deepEqual(ECO.ownerMarkets('KM, CM,XX'),['KM','CM']);
 assert.equal(ECO.ownerGate({market:'CM',authorizedMarkets:['KM'],kmPilotComplete:true}).reason,'P16_ECO_OWNER_MARKET_NOT_AUTHORIZED');
 assert.equal(ECO.ownerGate({market:'CM',authorizedMarkets:['KM','CM'],kmPilotComplete:false}).reason,'P16_ECO_OWNER_KM_PILOT_FIRST');
 assert.equal(ECO.ownerGate({market:'KM',authorizedMarkets:['KM'],kmPilotComplete:false}).ok,true);
 assert.equal(ECO.ownerUser({KM:{}},'KM').reason,'P16_ECO_OWNER_USER_NOT_PROVIDED');
 assert.equal(ECO.ownerUser({KM:{center_owner_user_id:'1d3c0291-3faf-4cd9-90e5-0fe4937a5735'}},'KM').ok,true);
});
test('Groupe : CM/CG non consolides tant que le pilote KM est ouvert',()=>{
 const rows=[{id:'P16.4-ECO.KM.ECO.01',state:'RESERVE'},{id:'P16.4-ECO.CM.ECO.01',state:'PASS'}];
 assert.equal(ECO.groupVerdict(rows).reason,'P16_ECO_GROUP_KM_PILOT_NOT_COMPLETE');
});
test('Allow-list : validation preparatoire = un insert, operateur du marche, fixture P16 ; ergonomie = lecture seule',()=>{
 const id='P16.4-ECO.KM.ECO_STEP_VALIDATION_floor',t='market_eco_step_validations',b={[t]:{count:'0',hash:'a'}};
 assert.equal(WL.kindOf(id),'ECO_STEP_VALIDATION');
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_ECO_STEP_floor',before:b,after:{[t]:{count:'1',hash:'b'}}}).ok,true);
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'REEL_KM',before:b,after:{[t]:{count:'1',hash:'b'}}}).violations[0].code,'OBJECT_NOT_RECIPE_OWNED');
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'admin',objectRef:'P16_KM_ECO_STEP_floor',before:b,after:{[t]:{count:'1',hash:'b'}}}).violations[0].code,'ACTOR_NOT_ALLOWED');
 const e='P16.4-ERGO.KM.ERGO_FORMS';assert.equal(WL.evaluateStep({id:e,perim:'KM',actorRole:'market_operator',objectRef:'x',before:b,after:b,wrote:false}).ok,true);
 assert.equal(WL.evaluateStep({id:e,perim:'KM',actorRole:'market_operator',objectRef:'x',before:b,after:{[t]:{count:'1',hash:'b'}},wrote:false}).violations[0].code,'WRITE_ON_NON_WRITING_STEP');
});
const f=(name,h,t='input')=>({n:name,t,h});
const form=(sig,title,fields,o={})=>({sig,title,text:title,scrollW:300,clientW:300,fields,...o});
test('Ergonomie : classification par attribut data-eco-category stable uniquement',()=>{
 assert.deepEqual(ECO.classifyForm({cat:'AFFECTATION'}),['AFFECTATION']);
 assert.deepEqual(ECO.classifyForm({cat:'POLITIQUE REVISION'}),['POLITIQUE','REVISION']);
 assert.deepEqual(ECO.classifyForm({cat:'inconnu'}),[]);
 assert.deepEqual(ECO.classifyForm({sig:'amountNative,currency,reason',title:'Plancher marge coefficient simulation'}),[],'ni nom de champ ni texte');
});
test('Ergonomie : 40 px desktop / 44 px mobile, debordement horizontal = FAIL ; formulaires non atteints = RESERVE',()=>{
 const ok=(vp,h)=>({viewport:vp,tab:'T',doc:{sw:100,cw:100},forms:[{...form('code,label','Ajouter un centre',[f('code',h)]),cat:'CENTRE'}]});
 let r=ECO.ergoEvaluate([ok('desktop',40),ok('mobile',44)]);assert.equal(r.state,'RESERVE');assert.equal(r.reason,'P16_ERGO_FORMS_NOT_REACHED');
 r=ECO.ergoEvaluate([ok('desktop',40),ok('mobile',40)]);assert.equal(r.state,'FAIL');assert.equal(r.violations[0].code,'ERGO_FIELD_TOO_SMALL');
 r=ECO.ergoEvaluate([{...ok('desktop',40),doc:{sw:120,cw:100}},ok('mobile',44)]);assert.ok(r.violations.some(x=>x.code==='ERGO_HORIZONTAL_OVERFLOW_DOCUMENT'));
 r=ECO.ergoEvaluate([ok('desktop',40)]);assert.equal(r.state,'RESERVE');
 assert.equal(ECO.ergoEvaluate([]).state,'RESERVE');
});
test('Ergonomie : PASS seulement si les 14 categories sont atteintes aux deux largeurs',()=>{
 const cats=ECO.ERGO_REQUIRED.map(c=>({...form('x',c,[f('a',40)]),cat:c}));
 const mk=(vp,min)=>({viewport:vp,tab:'T',doc:{sw:1,cw:1},forms:cats.map(c=>({...c,fields:c.fields.map(x=>({...x,h:min}))}))});
 assert.equal(ECO.ergoEvaluate([mk('desktop',40),mk('mobile',44)]).state,'PASS');
 const r=ECO.ergoEvaluate([mk('desktop',40),{...mk('mobile',44),forms:mk('mobile',44).forms.filter(x=>x.cat!=='PLANCHER')}]);
 assert.equal(r.state,'RESERVE');assert.deepEqual(r.detail.notReached,['PLANCHER']);
});
test('LOC : 12 controles, aucune certification sans fait ; LOC.11 jamais PASS ; sonde indisponible = RESERVE',()=>{
 assert.equal(LOC.IDS.length,12);assert.equal(LOC.judge('LOC.11',{probe:{}}).state,'RESERVE');assert.equal(LOC.judge('LOC.11',{probe:{localRefundCases:0,refundExcess:0,restoreExcess:0,decrementExcess:0}}).reason,'P16_LOC_AFTER_SALES_NOT_EXECUTED');
 assert.equal(LOC.judge('LOC.05',{probe:{economicLots:0,importLeak:0,customsLeak:0,doubleCount:0}}).reason,'P16_LOC_NO_ECONOMIC_LOT');
 assert.equal(LOC.judge('LOC.05',{probe:{},errors:{economicLots:'42P01'}}).state,'BLOCKED');assert.equal(LOC.judge('LOC.05',{probe:{},errors:{economicLots:'42P01'}}).reason,'P16_LOC_BLOCKED_TECH_economicLots_42P01');assert.equal(LOC.judge('LOC.05',{probe:{economicLots:null,importLeak:0,customsLeak:0,doubleCount:0}}).reason,'P16_LOC_PROBE_UNAVAILABLE_economicLots');
 assert.equal(LOC.judge('LOC.06',{probe:{priceDrafts:2,priceDraftsWrongCurrency:1}}).state,'FAIL');
 assert.equal(LOC.judge('LOC.10',{probe:{allocConsumed:3,allocDoubleState:1,decrementExcess:0,localCollected:1,customsLeak:0}}).reason,'P16_LOC_DOUBLE_DECREMENT_OR_RELEASE');
 assert.equal(LOC.judge('LOC.10',{probe:{allocConsumed:3,allocDoubleState:0,decrementExcess:0,localCollected:2,customsLeak:0}}).state,'PASS');
 assert.equal(LOC.judge('LOC.09',{probe:{localOrderItems:1,nullOrigin:1,localPaidOrders:1,localTransportLeak:0}}).reason,'P16_LOC_ORDER_ORIGIN_UNSNAPSHOTTED');
 assert.equal(LOC.judge('LOC.12',{probe:{auditHidden:1,auditExposed:0}}).state,'RESERVE');
 for(const id of LOC.IDS)assert.ok(LOC.MATRIX[id].existing&&LOC.MATRIX[id].delta,id);
 assert.deepEqual(LOC.order(['CG','CM','KM']),['KM','CG','CM']);
});
test('LOC : cohabitation local/import exige les deux origines visibles et aucune origine NULL',()=>{
 assert.equal(LOC.cohabitation({probe:{localOrderItems:2,importOrderItems:3,nullOrigin:0}}).state,'PASS');
 assert.equal(LOC.cohabitation({probe:{localOrderItems:2,importOrderItems:0,nullOrigin:0}}).reason,'P16_LOC_ONE_ORIGIN_ONLY');
 assert.equal(LOC.cohabitation({probe:{localOrderItems:2,importOrderItems:1,nullOrigin:1}}).reason,'P16_LOC_ORDER_ORIGIN_UNSNAPSHOTTED');
});
test('LOC : aucun SQL d ecriture ; gestes natifs seulement avec -AuthorizeLocWrite, parametres proprietaire, KM d abord',()=>{
 const lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8'),s=lots.slice(lots.indexOf('// ===================== P16.4-LOC'),lots.indexOf('// ===================== P16.5'));
 assert.doesNotMatch(s,/INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM/i);
 assert.match(s,/KOMERCE_P16_LOC_WRITE==='1'/);assert.match(s,/P16_LOC_PARAMETERS_NOT_PROVIDED/);assert.match(s,/P16_LOC_KM_PILOT_FIRST/);assert.match(s,/P16_LOC_WRITE_NOT_AUTHORIZED/);
 for(const k of ['NEG_INCOMPLETE_OFFER','NEG_UNAVAILABLE','NEG_PUBLICATION_UNKNOWN_STOCK','NEG_CROSS_MARKET'])assert.ok(s.includes(k),k);
 assert.match(ps,/LOCAL_P16_LOC_WRITE_REQUIRES_MODE_AND_POLICY_FILE/);assert.match(ps,/KOMERCE_P16_LOC_WRITE/);
 const run=fs.readFileSync(path.join(L,'p16','Run-P16.cjs'),'utf8');assert.match(run,/KOMERCE_P16_LOC_WRITE==='1'/);assert.match(run,/lx\[1\]===cur\.market/);
});
test('LOC : allow-list des gestes natifs (operateur du marche, fixture P16, local_stock seulement)',()=>{
 const t='local_stock',b={[t]:{count:'1',hash:'a'}};
 for(const k of ['LOC_PUBLISH','LOC_SUSPEND','LOC_REACTIVATE']){const id='P16.4-LOC.KM.'+k;assert.equal(WL.kindOf(id),k);
  assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_'+k,before:b,after:{[t]:{count:'1',hash:'b'}}}).ok,true);
  assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_'+k,before:b,after:{[t]:{count:'2',hash:'b'}}}).violations[0].code,'INSERT_COUNT_OUT_OF_RANGE');}
 const id='P16.4-LOC.KM.LOC_RECEIPT';assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_LOC_RECEIPT',before:b,after:{[t]:{count:'1',hash:'c'}}}).ok,true);
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'admin',objectRef:'P16_KM_LOC_RECEIPT',before:b,after:b}).violations[0].code,'ACTOR_NOT_ALLOWED');
 assert.equal(WL.evaluateStep({id:'P16.4-LOC.KM.NEG_CROSS_MARKET',perim:'KM',actorRole:'market_operator',objectRef:'x',before:b,after:{[t]:{count:'2',hash:'z'}},wrote:false}).violations[0].code,'WRITE_ON_NON_WRITING_STEP');
});
test('LOC : sondes zero import/Hub/douane, zero double comptage, decrement unique',()=>{
 const ok={economicLots:1,importLeak:0,customsLeak:0,doubleCount:0};
 assert.equal(LOC.judge('LOC.05',{probe:ok}).state,'PASS');
 assert.equal(LOC.judge('LOC.05',{probe:{...ok,importLeak:1}}).reason,'P16_LOC_IMPORT_HUB_OR_CUSTOMS_COST_ON_LOCAL_CIRCUIT');
 assert.equal(LOC.judge('LOC.05',{probe:{...ok,customsLeak:2}}).state,'FAIL');
 assert.equal(LOC.judge('LOC.05',{probe:{...ok,doubleCount:1}}).reason,'P16_LOC_DOUBLE_COUNTING');
 assert.equal(LOC.judge('LOC.10',{probe:{allocConsumed:2,allocDoubleState:0,decrementExcess:1,localCollected:1,customsLeak:0}}).state,'FAIL');
 assert.equal(LOC.judge('LOC.10',{probe:{allocConsumed:2,allocDoubleState:0,decrementExcess:0,localCollected:1,customsLeak:0}}).state,'PASS');
 assert.equal(LOC.judge('LOC.01',{probe:{providers:1,unqualifiedExposed:1,providersActive:1,offersCrossMarketProvider:0}}).reason,'P16_LOC_EXPOSED_BY_UNQUALIFIED_SUPPLIER');
});
test('LOC : LOC.01/09/10/11 jugees sur faits reels, jamais PASS sans geste observe ; erreur de schema = BLOCKED_TECH',()=>{
 assert.equal(LOC.judge('LOC.01',{probe:{providers:2,unqualifiedExposed:0,providersActive:0,offersCrossMarketProvider:0}}).reason,'P16_LOC_NO_QUALIFIED_LOCAL_SUPPLIER');
 assert.equal(LOC.judge('LOC.01',{probe:{providers:2,unqualifiedExposed:0,providersActive:1,offersCrossMarketProvider:1}}).reason,'P16_LOC_OFFER_PROVIDER_OTHER_MARKET');
 assert.equal(LOC.judge('LOC.01',{probe:{providers:2,unqualifiedExposed:0,providersActive:1,offersCrossMarketProvider:0}}).state,'PASS');
 const o9={localOrderItems:2,nullOrigin:0,localPaidOrders:1,localTransportLeak:0};
 assert.equal(LOC.judge('LOC.09',{probe:o9}).state,'PASS');
 assert.equal(LOC.judge('LOC.09',{probe:{...o9,localPaidOrders:0}}).reason,'P16_LOC_ORDER_NOT_PAID');
 assert.equal(LOC.judge('LOC.09',{probe:{...o9,localTransportLeak:1}}).reason,'P16_LOC_INTERNATIONAL_TRANSPORT_ON_LOCAL_LINE');
 const o10={allocConsumed:1,allocDoubleState:0,decrementExcess:0,localCollected:0,customsLeak:0};
 assert.equal(LOC.judge('LOC.10',{probe:o10}).reason,'P16_LOC_NOT_COLLECTED');
 assert.equal(LOC.judge('LOC.10',{probe:{...o10,customsLeak:1}}).reason,'P16_LOC_CUSTOMS_ON_LOCAL_CIRCUIT');
 const o11={localRefundCases:1,refundExcess:0,restoreExcess:0,decrementExcess:0};
 assert.equal(LOC.judge('LOC.11',{probe:o11}).state,'PASS');
 assert.equal(LOC.judge('LOC.11',{probe:{...o11,restoreExcess:1}}).reason,'P16_LOC_STOCK_RESTORED_AFTER_PHYSICAL_EXIT');
 assert.equal(LOC.judge('LOC.11',{probe:{...o11,refundExcess:1}}).reason,'P16_LOC_REFUND_EXCEEDS_ORDER');
});
test('Structure : migrations 507/508/477 verifiees apres demarrage, sinon BLOCKED explicite (jamais RESERVE)',()=>{
 const lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8');
 assert.match(lots,/async function structureCheck/);assert.match(lots,/P16_ECO_507_STRUCTURE_ABSENT|'P16_'\+tag\+'_STRUCTURE_ABSENT_'/);
 assert.match(lots,/structureCheck\(H,'eco507','ECO_507'\)/);assert.match(lots,/structureCheck\(H,'loc508','LOC_508'\)/);assert.match(lots,/structureCheck\(H,'loc477','LOC_477'\)/);
 assert.match(lots,/BLOCKED_TECH/);
});
test('LOC : gestes offre physique / prix / approbation : allow-list par acteur et objet, selecteurs data-*, garde reseau',()=>{
 const po='physical_offers',dr='product_market_price_drafts',ev='product_market_price_draft_events';
 const b={[po]:{count:'1',hash:'a'},[dr]:{count:'1',hash:'a'},[ev]:{count:'1',hash:'a'}};
 let id='P16.4-LOC.KM.LOC_PHYSICAL_OFFER';assert.equal(WL.kindOf(id),'LOC_PHYSICAL_OFFER');
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_LOC_PHYSICAL_OFFER',before:b,after:{...b,[po]:{count:'2',hash:'b'}}}).ok,true);
 assert.equal(WL.evaluateStep({id,perim:'KM',actorRole:'market_operator',objectRef:'P16_KM_LOC_PHYSICAL_OFFER',before:b,after:{...b,[po]:{count:'3',hash:'b'}}}).violations[0].code,'INSERT_COUNT_OUT_OF_RANGE');
 id='P16.4-LOC.KM.LOC_APPROVE'; const approval=(count,actorRole='market_operator',perim='KM',objectRef='P16_KM_LOC_APPROVE',extra={})=>WL.evaluateStep({id,perim,actorRole,objectRef,before:b,after:{...b,[dr]:{count:'1',hash:'c'},[ev]:{count:String(count),hash:count===1?'a':'c'},...extra}}); assert.equal(approval(2).ok,true); assert.equal(approval(3).ok,true); assert.ok(approval(2,'admin').violations.some(v=>v.code==='ACTOR_NOT_ALLOWED')); assert.ok(approval(1).violations.some(v=>v.code==='EXPECTED_INSERT_ABSENT')); assert.ok(approval(4).violations.some(v=>v.code==='INSERT_COUNT_OUT_OF_RANGE')); assert.ok(approval(2,'market_operator','GROUPE').violations.some(v=>v.code==='MARKET_NOT_ALLOWED')); assert.ok(approval(2,'market_operator','KM','FOREIGN').violations.some(v=>v.code==='OBJECT_NOT_RECIPE_OWNED')); assert.ok(approval(2,'market_operator','KM','P16_KM_LOC_APPROVE',{[po]:{count:'2',hash:'b'}}).violations.some(v=>v.code==='TABLE_NOT_ALLOWED_FOR_STEP')); assert.ok(approval(0).violations.some(v=>v.code==='ROWS_DELETED'));
 const lots=fs.readFileSync(path.join(L,'p16','Lots-P16.cjs'),'utf8'),run=fs.readFileSync(path.join(L,'p16','Run-P16.cjs'),'utf8');
 for(const k of ['data-autonomy-action=save','data-autonomy-action=activate','data-autonomy-field=amount','form[data-local-physical-offer-create]'])assert.ok(lots.includes(k),k);
 assert.match(run,/LOCPRICERE/);assert.match(run,/KOMERCE_P16_LOC_WRITE==='1'&&wOk\?LOCPRICERE/);assert.ok(lots.includes('data-autonomy-toggle'));assert.ok(!lots.includes('.kmc-autonomy-toggle'));
 const ui=fs.readFileSync(path.join(L,'..','..','..','public','dashboards','canonical','js','market-autonomy.js'),'utf8');
 for(const k of ['autonomyRow','autonomyAction = \'save\'','autonomyAction = \'activate\'','autonomyField = \'amount\''])assert.ok(ui.includes(k),k);
});
function git(d,...a){return cp.execFileSync('git',['-C',d,...a],{encoding:'utf8'}).trim();}
function repo(){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'cand-'));git(d,'init','-q');git(d,'config','user.email','t@t');git(d,'config','user.name','t');
 const put=(r,t)=>{fs.mkdirSync(path.dirname(path.join(d,r)),{recursive:true});fs.writeFileSync(path.join(d,r),t);};
 put('services/a.js','module.exports=1;\n');put('services/gone.js','module.exports=0;\n');put('tests/x.test.js','1\n');put('scripts/recette/local/y.cjs','1\n');
 git(d,'add','-A');git(d,'commit','-qm','base');const base=git(d,'rev-parse','HEAD');
 put('services/a.js','module.exports=2;\n');put('migrations/900_x.sql','select 1;\n');put('tests/x.test.js','2\n');fs.rmSync(path.join(d,'services/gone.js'));
 git(d,'add','-A');git(d,'commit','-qm','cand');return {d,base,sha:git(d,'rev-parse','HEAD'),put};
}
test('Candidat : manifeste base..SHA (exclusions), installation idempotente, derive refusee, rollback',()=>{
 const r=repo(),m=CAND.manifest({repo:r.d,base:r.base,sha:r.sha});
 assert.deepEqual(Object.keys(m.files).sort(),['migrations/900_x.sql','services/a.js']);assert.deepEqual(Object.keys(m.removed),['services/gone.js']);assert.ok(m.excluded.includes('tests/x.test.js'));
 assert.deepEqual(CAND.precheck({repo:r.d,files:Object.keys(m.files)}),[]);
 const rt=fs.mkdtempSync(path.join(os.tmpdir(),'rt-'));fs.mkdirSync(path.join(rt,'services'));fs.writeFileSync(path.join(rt,'services/a.js'),'module.exports=1;\r\n');fs.writeFileSync(path.join(rt,'services/gone.js'),'module.exports=0;\n');
 const pre={files:m.files,removed:m.removed},bk=path.join(os.tmpdir(),'bk-'+Date.now());
 const a=PK.apply({worktree:rt,payload:r.d,pre,backupDir:bk});assert.equal(a.applied.length,3);
 assert.equal(fs.readFileSync(path.join(rt,'services/a.js'),'utf8'),'module.exports=2;\n');assert.ok(!fs.existsSync(path.join(rt,'services/gone.js')));
 assert.equal(PK.apply({worktree:rt,payload:r.d,pre,backupDir:bk+'2'}).applied.length,0);
 PK.rollback({worktree:rt,backupDir:bk,force:true});assert.equal(fs.readFileSync(path.join(rt,'services/a.js'),'utf8'),'module.exports=1;\r\n');
 fs.writeFileSync(path.join(rt,'services/a.js'),'local edit\n');assert.throws(()=>PK.apply({worktree:rt,payload:r.d,pre,backupDir:bk+'3'}),{code:'PACKAGE_SOURCE_DRIFT'});
});
test('Candidat : JS invalide refuse avant toute ecriture',()=>{
 const r=repo();r.put('services/a.js','module.exports={;\n');git(r.d,'add','-A');git(r.d,'commit','-qm','bad');
 const m=CAND.manifest({repo:r.d,base:r.base,sha:git(r.d,'rev-parse','HEAD')});assert.equal(CAND.precheck({repo:r.d,files:Object.keys(m.files)}).length,1);
 assert.throws(()=>CAND.manifest({repo:r.d,base:'x',sha:'y'}),{code:'CANDIDATE_SHA_INVALID'});
});
test('Lanceur eco-final : SHA exact, arbre propre, derive, sauvegarde, rollback, M06 exclu, une ligne cls;',()=>{
 for(const c of ['LOCAL_ECO_FINAL_SHA_REQUIRED','LOCAL_ECO_FINAL_HEAD_NOT_CANDIDATE','LOCAL_ECO_FINAL_REPO_DIRTY','LOCAL_ECO_FINAL_RUNTIME_DRIFT','P16_APPLY_FAILED_BACKUP','P16_POST_INSTALL_REFUSED_BACKUP','P16_NATIVE_RECOVERY_REQUIRED','P16_NATIVE_READY_TIMEOUT','LOCAL_ECO_FINAL_SUPERVISOR_REQUIRED','LOCAL_P16_TARGET_IS_M06'])assert.ok(ps.includes(c),c);
 assert.match(ps,/Promotion-V44-candidate\\'\+\$ExpectedSha/);assert.ok(ps.includes('LOCAL_ECO_FINAL_REPO_PATH_UNEXPECTED'));assert.doesNotMatch(ps,/reset --hard|stash|checkout --force|clean -f/);
 assert.match(ps,/candidate-manifest/);assert.match(ps,/package-apply\.cjs/);assert.match(ps,/else\{'P16\.4-ECO,P16\.4-ERGO,P16\.4-LOC'\}/);
 assert.match(ps,/LOCAL_P16_OWNERS_KM_PILOT_FIRST/);assert.match(ps,/KOMERCE_P16_ECO_OWNERS_MARKETS/);
 const blk=ps.slice(ps.indexOf("if($Command -ceq 'eco-final')"),ps.indexOf("if($Command -ceq 'p16' -or")).replace("$mg.port -eq 3917",'');
 assert.ok(ps.includes('$mg.port -eq 3917'));assert.doesNotMatch(blk,/3917|--no-verify|push|Railway/i);assert.doesNotMatch(blk,/Restore-|rollback -/i);
});
