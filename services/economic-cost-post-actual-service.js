/**
 * @komerce-arch
 * @role          economic-cost-post-actual-service
 * @domain        economic-engine
 * @layer         service
 * @criticality   high
 * @inputs        authenticated_actor, explicit_scope, post, period, native_amount, evidence
 * @outputs       canonical_structure_fact, canonical_period_variable_fact, explicit_replay
 * @depends       db.js, services/economic-cost-write-authority.js, services/pricing-period-structure.js, services/fx-authority.js, services/economic-cost-reference-service.js, services/market-structure-charge-reference.js
 * @used-by       routes/admin-pricing-workspace.js
 * @db-read       markets, economic_cost_centers, economic_cost_families, economic_cost_posts, charges, economic_structure_cost_events, economic_period_expense_events
 * @db-write      economic_cost_posts, economic_period_expense_events
 * @db-write-via:pricing-period-structure economic_structure_cost_events
 * @db-write-via:market-structure-charge-reference charges
 * @db-txn        service_owned_transaction
 * @doctrine      fixed_component_canonical_structure_journal, disjoint_period_variable_expenses, no_operational_cost_reentry, evidence_required, exact_scope, governed_fx
 * @impact-areas  economic-engine, finance
 * @version       2026-11
 */
'use strict';
const db=require('../db');
const fx=require('./fx-authority');
const costAuthority=require('./economic-cost-write-authority');
const {recordStructureCostEvent}=require('./pricing-period-structure');
const {postProvisioningDefinitions}=require('./economic-cost-reference-service');
const {insertStructureReference}=require('./market-structure-charge-reference');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fail(code,status,message){return Object.assign(new Error(message),{code,status});}
function invalid(){return fail('economic_actual_invalid',400,'Période, montant, devise ou justificatif invalide');}
function parse(raw){
  if(!raw||!UUID.test(String(raw.postId||''))||(raw.marketCode!==null&&!/^[A-Z]{2}$/.test(String(raw.marketCode)))||
    typeof raw.periodStart!=='string'||!/^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$/.test(raw.periodStart)||
    typeof raw.evidenceRef!=='string'||raw.evidenceRef.trim().length<3||raw.evidenceRef.trim().length>1000)throw invalid();
  const currency=raw.currency,m=typeof raw.amountNative==='string'&&/^(0|[1-9][0-9]{0,13})(?:\.([0-9]{1,4}))?$/.exec(raw.amountNative);
  if(!Object.prototype.hasOwnProperty.call(fx.MINOR_UNITS,currency)||!m||(m[2]||'').length>fx.MINOR_UNITS[currency]||!/[1-9]/.test(raw.amountNative))throw invalid();
  return {postId:raw.postId,marketCode:raw.marketCode,periodStart:raw.periodStart,currency,amountNative:m[1]+'.'+(m[2]||'').padEnd(4,'0'),evidenceRef:raw.evidenceRef.trim()};
}
// One invoice, one governed FX rate, one conserved native and KMF total.
// Components are explicit amounts, not percentages or inferred defaults.
// A positive component too small for the persisted KMF scale is rejected
// rather than silently discarded. Fixed is rounded first; variable is the
// exact residual of the rounded total (at most one cent of rounding).
function splitActualMoney({currency,amountNative,fixedNative,variableNative,splitEvidenceRef},rateText){
  if(!Object.prototype.hasOwnProperty.call(fx.MINOR_UNITS,currency))throw invalid();
  const max=999999999999999999n;
  const nativeScale=10n**BigInt(4-fx.MINOR_UNITS[currency]);
  const native=value=>{
    const m=typeof value==='string'&&/^(0|[1-9][0-9]{0,13})(?:\.([0-9]{1,4}))?$/.exec(value);
    if(!m)throw invalid();
    const scaled=BigInt(m[1]+(m[2]||'').padEnd(4,'0'));
    if(scaled>max||scaled%nativeScale!==0n)throw invalid();
    return scaled;
  };
  const total=native(amountNative),fixed=native(fixedNative),variable=native(variableNative);
  if(total<=0n||fixed+variable!==total)throw fail('economic_actual_split_invalid',400,'La ventilation fixe/variable doit conserver exactement le montant de la pièce');
  const splitProof=typeof splitEvidenceRef==='string'?splitEvidenceRef.trim():'';
  if(fixed>0n&&variable>0n&&(splitProof.length<3||splitProof.length>1000))
    throw fail('economic_actual_split_evidence_required',400,'Justificatif de ventilation fixe/variable obligatoire');
  const decimal=(n,scale)=>{const digits=n.toString().padStart(scale+1,'0');return digits.slice(0,-scale)+'.'+digits.slice(-scale);};
  const r=fx.parseDecimal(rateText);
  const rateScaled=fx.roundHalfEven(r.n,r.d,6);
  if(rateScaled<=0n||rateScaled>max||(currency==='KMF'&&rateScaled!==1000000n))throw invalid();
  const kmf=units=>fx.roundHalfEven(units*rateScaled,10000n*1000000n,2);
  const totalKmf=kmf(total),fixedKmf=kmf(fixed),variableKmf=totalKmf-fixedKmf;
  if(totalKmf<=0n||totalKmf>max||fixedKmf<0n||variableKmf<0n||
    (fixed>0n&&fixedKmf===0n)||(variable>0n&&variableKmf===0n))throw invalid();
  return {rate:decimal(rateScaled,6),kmf:decimal(totalKmf,2),
    amountNative:decimal(total,4),fixedNative:decimal(fixed,4),variableNative:decimal(variable,4),
    fixedKmf:decimal(fixedKmf,2),variableKmf:decimal(variableKmf,2),
    roundingResidualKmf:decimal(variableKmf>=kmf(variable)?variableKmf-kmf(variable):kmf(variable)-variableKmf,2),
    roundingResidualSide:variableKmf===kmf(variable)?'NONE':variableKmf>kmf(variable)?'ADDED_TO_VARIABLE':'SUBTRACTED_FROM_VARIABLE',
    splitEvidenceRef:splitProof||null};
}
async function recordPostActual(actor,raw){
  const x=parse(raw),central=await costAuthority.classifyActor(actor,x.marketCode),client=await db.getClient();
  try{
    await client.query('BEGIN');
    let marketId=null;
    if(x.marketCode!==null){
      const {rows}=await client.query('SELECT id FROM markets WHERE code=$1 AND is_active=TRUE',[x.marketCode]);
      if(!rows.length)throw fail('market_not_found',404,'Marché introuvable');
      marketId=rows[0].id;
    }
    await costAuthority.check(client,actor,x.marketCode,marketId,central,'actual',{record:true});
    const {rows:posts}=await client.query('SELECT p.structure_charge_id,p.economic_nature FROM economic_cost_posts p JOIN economic_cost_centers c ON c.id=p.center_id WHERE p.id=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF p',[x.postId,marketId]);
    if(!posts.length)throw fail('economic_actual_post_not_found',404,'Poste introuvable dans ce périmètre');
    const chargeId=posts[0].structure_charge_id;
    if(!chargeId||posts[0].economic_nature!=='FIXED')throw fail('economic_actual_source_required',409,'Ce poste doit être alimenté par sa source propriétaire');
    // Serialize V7 postings on the canonical charge and reject ambiguous evidence.
    await client.query('SELECT id FROM charges WHERE id=$1 FOR UPDATE',[chargeId]);
    const from=new Date(x.periodStart+'T00:00:00.000Z'),to=new Date(from);
    to.setUTCMonth(to.getUTCMonth()+1);
    const {rows:prior}=await client.query(
      'SELECT id,currency,amount_original::text AS amount_original,recorded_by,event_kind FROM economic_structure_cost_events WHERE charge_id=$1 AND market_id IS NOT DISTINCT FROM $2::uuid AND economic_from=$3 AND economic_to=$4 AND evidence_ref=$5',
      [chargeId,marketId,from,to,x.evidenceRef]);
    if(prior.length){
      const e=prior[0];
      if(prior.length!==1||e.event_kind!=='ACCRUAL'||e.currency!==x.currency||e.amount_original!==x.amountNative||String(e.recorded_by)!==String(actor.id))
        throw fail('economic_actual_evidence_conflict',409,'Justificatif déjà utilisé avec des données différentes');
      await client.query('COMMIT');return {outcome:'replayed',fact:e};
    }
    const {rows:clock}=await client.query('SELECT now() AS as_of');
    const at=clock[0].as_of;
    const rate=await fx.convert({amount:'1',from:x.currency,to:'KMF',at,client,round:false});
    // The existing journal stores the applied rate to six decimals and KMF
    // to two decimals. Compute the amount against that exact stored rate.
    const money=splitActualMoney({currency:x.currency,amountNative:x.amountNative,
      fixedNative:x.amountNative,variableNative:'0'},rate.amount_text);
    const fact=await recordStructureCostEvent({
      charge_id:chargeId,scope_kind:marketId?'MARKET_DIRECT':'GROUP',market_id:marketId,event_kind:'ACCRUAL',
      economic_from:from.toISOString(),economic_to:to.toISOString(),amount_original:x.amountNative,currency:x.currency,
      fx_rate_to_kmf:money.rate,amount_kmf:money.kmf,fx_source:'FX authority · '+at.toISOString(),source_kind:'INVOICE',
      evidence_ref:x.evidenceRef,notes:JSON.stringify({fxLegs:rate.legs,rateAsOf:at.toISOString()})
    },actor.id,{executor:client});
    await client.query('COMMIT');return {outcome:'created',fact};
  }catch(e){try{await client.query('ROLLBACK');}catch(_){}throw e;}finally{client.release();}
}
function periodProof(value,code){
  const v=typeof value==='string'?value.trim():'';
  if(v.length<3||v.length>1000)throw fail(code,400,'Justificatif explicite obligatoire');
  return v;
}
// Period-only invoices and documented residuals are eligible. Attributable
// operational expenses MUST continue through their PO/shipment/order/incident
// authorities; this journal must never receive a duplicate. The residual
// requires proof of non-overlap and cannot be allocated by guessing.
async function withPeriodPost(actor,x,operation){
  const central=await costAuthority.classifyActor(actor,x.marketCode),client=await db.getClient();
  try{
    await client.query('BEGIN');
    let marketId=null;
    if(x.marketCode!==null){
      const {rows}=await client.query('SELECT id FROM markets WHERE code=$1 AND is_active=TRUE',[x.marketCode]);
      if(!rows.length)throw fail('market_not_found',404,'Marché introuvable');
      marketId=rows[0].id;
    }
    await costAuthority.check(client,actor,x.marketCode,marketId,central,'actual',{record:true});
    const {rows:[post]}=await client.query(
      'SELECT p.*,c.code AS center_code,f.code AS family_code FROM economic_cost_posts p JOIN economic_cost_centers c ON c.id=p.center_id JOIN economic_cost_families f ON f.id=p.family_id AND f.center_id=c.id WHERE p.id=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF p',[x.postId,marketId]);
    if(!post)throw fail('economic_actual_post_not_found',404,'Poste introuvable dans ce périmètre');
    const def=postProvisioningDefinitions(marketId).find(d=>d.code===post.code&&d.centerCode===post.center_code&&d.familyCode===post.family_code&&d.economicNature===post.economic_nature);
    if(!['PERIOD_RESIDUAL','PERIOD_RESIDUAL_OPERATIONAL'].includes(def?.sourceStatus))throw fail('economic_actual_source_required',409,'Ce poste relève de sa source opérationnelle propriétaire');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,5280))',[x.evidenceRef]);
    const result=await operation(client,marketId,post);
    await client.query('COMMIT');return result;
  }catch(e){try{await client.query('ROLLBACK');}catch(_){}if(e.code==='23514'&&e.message==='economic_period_expense_operational_overlap')throw fail('economic_actual_evidence_conflict',409,'Pièce déjà constatée par une source opérationnelle');throw e;}finally{client.release();}
}
function samePeriodFact(f,x,marketId,actor){
  return f.post_id===x.postId&&(f.market_id??null)===marketId&&String(f.period_start).slice(0,10)===x.periodStart&&String(f.recorded_by)===String(actor.id);
}
async function findPeriodEvidence(client,evidenceRef){
  const {rows:[fact]}=await client.query('SELECT *,period_start::text AS period_start,total_native::text AS total_native,fixed_native::text AS fixed_native,variable_native::text AS variable_native,total_kmf::text AS total_kmf,fixed_kmf::text AS fixed_kmf,variable_kmf::text AS variable_kmf,fx_rate_to_kmf::text AS fx_rate_to_kmf FROM economic_period_expense_events WHERE evidence_ref=$1 FOR UPDATE',[evidenceRef]);
  return fact;
}
async function ensureEvidenceFree(client,evidenceRef){
  const {rows}=await client.query('SELECT id FROM economic_structure_cost_events WHERE evidence_ref=$1 LIMIT 1',[evidenceRef]);
  if(rows.length)throw fail('economic_actual_evidence_conflict',409,'Cette pièce a déjà été constatée');
}
function periodBounds(periodStart){
  const from=new Date(periodStart+'T00:00:00.000Z'),to=new Date(from);
  to.setUTCMonth(to.getUTCMonth()+1);
  return {economic_from:from.toISOString(),economic_to:to.toISOString()};
}
async function insertPeriodFact(client,f){
  const {rows:[fact]}=await client.query(
    `INSERT INTO economic_period_expense_events(post_id,market_id,period_start,event_kind,adjusts_event_id,currency,total_native,fixed_native,variable_native,
       total_kmf,fixed_kmf,variable_kmf,fx_rate_to_kmf,fx_legs,fx_as_of,fixed_event_id,evidence_ref,split_evidence_ref,non_overlap_evidence_ref,recorded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20) RETURNING *,period_start::text AS period_start,total_native::text AS total_native,fixed_native::text AS fixed_native,variable_native::text AS variable_native,total_kmf::text AS total_kmf,fixed_kmf::text AS fixed_kmf,variable_kmf::text AS variable_kmf,fx_rate_to_kmf::text AS fx_rate_to_kmf`,
    [f.postId,f.marketId,f.periodStart,f.kind,f.adjustsId,f.currency,f.totalNative,f.fixedNative,f.variableNative,
      f.totalKmf,f.fixedKmf,f.variableKmf,f.rate,JSON.stringify(f.legs),f.at,f.fixedId,f.evidenceRef,f.splitEvidenceRef,f.nonOverlapEvidenceRef,f.actorId]);
  return fact;
}
async function recordPeriodPostActual(actor,raw){
  const x=parse(raw),splitEvidenceRef=periodProof(raw.splitEvidenceRef,'economic_actual_split_evidence_required'),
    nonOverlapEvidenceRef=periodProof(raw.nonOverlapEvidenceRef,'economic_actual_non_overlap_required');
  return withPeriodPost(actor,x,async(client,marketId,post)=>{
    const prior=await findPeriodEvidence(client,x.evidenceRef);
    if(prior){
      const money=splitActualMoney({...x,fixedNative:raw.fixedNative,variableNative:raw.variableNative,splitEvidenceRef},prior.fx_rate_to_kmf);
      if(!samePeriodFact(prior,x,marketId,actor)||prior.event_kind!=='ACCRUAL'||prior.currency!==x.currency||
        prior.total_native!==money.amountNative||prior.fixed_native!==money.fixedNative||prior.variable_native!==money.variableNative||
        prior.split_evidence_ref!==splitEvidenceRef||prior.non_overlap_evidence_ref!==nonOverlapEvidenceRef)
        throw fail('economic_actual_evidence_conflict',409,'Justificatif déjà utilisé avec des données différentes');
      return {outcome:'replayed',fact:prior};
    }
    await ensureEvidenceFree(client,x.evidenceRef);
    const {rows:[clock]}=await client.query('SELECT now() AS as_of'),at=clock.as_of;
    const rate=await fx.convert({amount:'1',from:x.currency,to:'KMF',at,client,round:false});
    const money=splitActualMoney({...x,fixedNative:raw.fixedNative,variableNative:raw.variableNative,splitEvidenceRef},rate.amount_text);
    if(post.economic_nature==='VARIABLE'&&money.fixedNative!=='0.0000')throw fail('economic_actual_split_invalid',400,'Un poste variable ne peut pas porter de composante fixe');
    let fixedId=null;
    if(money.fixedNative!=='0.0000'){
      let chargeId=post.structure_charge_id;
      if(!chargeId){
        const charge=await insertStructureReference(client,marketId,{name:post.label+' — part fixe V13',description:'Composante fixe uniquement',family:'operationnelle',recurrence_period:'monthly'});
        chargeId=charge.id;
        await client.query('UPDATE economic_cost_posts SET structure_charge_id=$2 WHERE id=$1',[post.id,chargeId]);
      }
      const fixed=await recordStructureCostEvent({
        charge_id:chargeId,scope_kind:marketId?'MARKET_DIRECT':'GROUP',market_id:marketId,event_kind:'ACCRUAL',
        ...periodBounds(x.periodStart),amount_original:money.fixedNative,currency:x.currency,fx_rate_to_kmf:money.rate,
        amount_kmf:money.fixedKmf,fx_source:'FX authority · '+at.toISOString(),source_kind:'INVOICE',evidence_ref:x.evidenceRef,
        notes:JSON.stringify({fxLegs:rate.legs,rateAsOf:at.toISOString(),periodExpensePost:x.postId})
      },actor.id,{executor:client});
      fixedId=fixed.id;
    }
    const fact=await insertPeriodFact(client,{...x,marketId,kind:'ACCRUAL',adjustsId:null,
      totalNative:money.amountNative,fixedNative:money.fixedNative,variableNative:money.variableNative,
      totalKmf:money.kmf,fixedKmf:money.fixedKmf,variableKmf:money.variableKmf,rate:money.rate,legs:rate.legs,at,fixedId,
      splitEvidenceRef,nonOverlapEvidenceRef,actorId:actor.id});
    return {outcome:'created',fact};
  });
}
async function reversePeriodPostActual(actor,raw){
  if(!raw||!UUID.test(String(raw.postId||''))||!UUID.test(String(raw.adjustsId||''))||
    (raw.marketCode!==null&&!/^[A-Z]{2}$/.test(String(raw.marketCode)))||
    typeof raw.periodStart!=='string'||!/^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$/.test(raw.periodStart))throw invalid();
  const x={postId:raw.postId,marketCode:raw.marketCode,periodStart:raw.periodStart,evidenceRef:periodProof(raw.evidenceRef,'economic_actual_invalid')};
  return withPeriodPost(actor,x,async(client,marketId,post)=>{
    const prior=await findPeriodEvidence(client,x.evidenceRef);
    if(prior){
      if(!samePeriodFact(prior,x,marketId,actor)||prior.event_kind!=='REVERSAL'||prior.adjusts_event_id!==raw.adjustsId)
        throw fail('economic_actual_evidence_conflict',409,'Justificatif déjà utilisé avec des données différentes');
      return {outcome:'replayed',fact:prior};
    }
    const {rows:[original]}=await client.query(
      'SELECT *,period_start::text AS period_start,total_native::text AS total_native,fixed_native::text AS fixed_native,variable_native::text AS variable_native,total_kmf::text AS total_kmf,fixed_kmf::text AS fixed_kmf,variable_kmf::text AS variable_kmf,fx_rate_to_kmf::text AS fx_rate_to_kmf FROM economic_period_expense_events WHERE id=$1 AND post_id=$2 AND market_id IS NOT DISTINCT FROM $3::uuid AND period_start=$4::date FOR UPDATE',[raw.adjustsId,x.postId,marketId,x.periodStart]);
    if(!original||original.event_kind!=='ACCRUAL')throw fail('economic_actual_fact_not_found',404,'Constat initial introuvable');
    const {rows:reversals}=await client.query('SELECT id FROM economic_period_expense_events WHERE adjusts_event_id=$1',[original.id]);
    if(reversals.length)throw fail('economic_actual_already_reversed',409,'Ce constat est déjà annulé');
    await ensureEvidenceFree(client,x.evidenceRef);
    const neg=value=>/[1-9]/.test(value)?'-'+value:value;
    let fixedId=null;
    if(original.fixed_event_id){
      const fixed=await recordStructureCostEvent({
        charge_id:post.structure_charge_id,scope_kind:marketId?'MARKET_DIRECT':'GROUP',market_id:marketId,
        event_kind:'REVERSAL',adjusts_event_id:original.fixed_event_id,...periodBounds(x.periodStart),
        amount_original:neg(original.fixed_native),currency:original.currency,fx_rate_to_kmf:original.fx_rate_to_kmf,
        amount_kmf:neg(original.fixed_kmf),fx_source:'FX authority · '+new Date(original.fx_as_of).toISOString(),
        source_kind:'ADJUSTMENT',evidence_ref:x.evidenceRef,notes:JSON.stringify({periodExpensePost:x.postId,adjusts:original.id})
      },actor.id,{executor:client});
      fixedId=fixed.id;
    }
    const fact=await insertPeriodFact(client,{...x,marketId,kind:'REVERSAL',adjustsId:original.id,currency:original.currency,
      totalNative:neg(original.total_native),fixedNative:neg(original.fixed_native),variableNative:neg(original.variable_native),
      totalKmf:neg(original.total_kmf),fixedKmf:neg(original.fixed_kmf),variableKmf:neg(original.variable_kmf),
      rate:original.fx_rate_to_kmf,legs:original.fx_legs,at:original.fx_as_of,fixedId,
      splitEvidenceRef:original.split_evidence_ref,nonOverlapEvidenceRef:original.non_overlap_evidence_ref,actorId:actor.id});
    return {outcome:'created',fact};
  });
}
module.exports={recordPostActual,parse,splitActualMoney,recordPeriodPostActual,reversePeriodPostActual};
