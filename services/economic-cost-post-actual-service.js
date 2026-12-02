/**
 * @komerce-arch
 * @role          economic-cost-post-actual-service
 * @domain        economic-engine
 * @layer         service
 * @criticality   high
 * @inputs        authenticated_actor, explicit_scope, post, period, native_amount, evidence
 * @outputs       canonical_structure_fact, explicit_replay
 * @depends       db.js, services/economic-cost-write-authority.js, services/pricing-period-structure.js, services/fx-authority.js
 * @used-by       routes/admin-pricing-workspace.js
 * @db-read       markets, economic_cost_centers, economic_cost_posts, charges, economic_structure_cost_events
 * @db-write      none
 * @db-write-via:pricing-period-structure economic_structure_cost_events
 * @db-txn        service_owned_transaction
 * @doctrine      canonical_structure_journal_only, no_operational_cost_reentry, evidence_required, exact_scope, governed_fx
 * @impact-areas  economic-engine, finance
 * @version       2026-11
 */
'use strict';
const db=require('../db');
const fx=require('./fx-authority');
const costAuthority=require('./economic-cost-write-authority');
const {recordStructureCostEvent}=require('./pricing-period-structure');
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
    const {rows:posts}=await client.query('SELECT p.structure_charge_id FROM economic_cost_posts p JOIN economic_cost_centers c ON c.id=p.center_id WHERE p.id=$1 AND c.market_id IS NOT DISTINCT FROM $2::uuid FOR UPDATE OF p',[x.postId,marketId]);
    if(!posts.length)throw fail('economic_actual_post_not_found',404,'Poste introuvable dans ce périmètre');
    const chargeId=posts[0].structure_charge_id;
    if(!chargeId)throw fail('economic_actual_source_required',409,'Ce poste doit être alimenté par sa source propriétaire');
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
module.exports={recordPostActual,parse,splitActualMoney};
