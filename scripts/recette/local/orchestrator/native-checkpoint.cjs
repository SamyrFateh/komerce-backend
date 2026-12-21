'use strict';
// Native checkpoint engine: scope is supplied by the calling adapter. No business writer is implemented here.
function canResume(entry,pending){return entry?'READBACK':pending?'RECONCILE_ONLY':'WRITE';}
function journalProof(fields){return !!fields&&fields.p16Native===true&&typeof fields.kind==='string'&&!!fields.evidence;}
async function runNativeStep({H,id,kind,role,perim,ref,prepare,read,switchTo,allowedTransition,getIntent,saveIntent,validateTarget,provenAbsent}){
  const need=(v,msg)=>H.check(v,'P16_NATIVE_'+msg);const prior=H.store().entries[id],pending=H.pendingOf(id);
  const disposition=canResume(prior,pending);
  if(disposition==='READBACK'){need(journalProof(prior.proof?.fields)&&prior.proof.fields.kind===kind&&H.cpTargetOk(prior)&&H.sha(prior.proof.fields)===prior.proof.hash&&!pending,'CHECKPOINT_INVALID_'+kind);const e=await read();need(e,'CHECKPOINT_READBACK_'+kind);H.log('ACQUIS',kind+' relu PG');return e;}
  if(disposition==='RECONCILE_ONLY'){const e=await read(),j=getIntent();if(e&&j?.id===id&&j.role===role&&j.before&&j.path&&allowedTransition(id,role,j.method||'POST',j.path)){
    await switchTo(role);await validateTarget();H.G.cur={id,info:{perim,ref},before:j.before};
    const fields={p16Native:true,kind,evidence:e};await H.G.end(id,()=>{H.store().entries[id]=H.mkCp(id,ref,j.path,fields,H.sha(fields));});H.log('ACQUIS',kind+' rapproche sans rejeu');return e;
   }
   // Ecriture incertaine SANS effet : abandon de l'intention seulement si PG prouve l'absence exacte de l'effet (oracle fourni par l'etape)
   if(!e&&typeof provenAbsent==='function'){const absent=await provenAbsent();if(absent&&absent.ok===true){H.log('AUTO',kind+' intention pending sans effet prouve en PG ('+JSON.stringify(absent.proof).slice(0,200)+') : intention abandonnee, geste rejoue une seule fois');await H.G.reconcileAbsent(id,absent.proof);saveIntent(null);return runNativeStep({H,id,kind,role,perim,ref,prepare,read,switchTo,allowedTransition,getIntent,saveIntent,validateTarget});}}
   H.log('RESERVE',kind+' ecriture incertaine ; readback='+Boolean(e));throw new H.Blocked('P16_NATIVE_PENDING_RECONCILIATION_REQUIRED_'+kind);}
  need(!await read(),'PREEXISTING_UNJOURNALED_'+kind);
  H.log('AUTO',kind+' — preparation native, aucune ecriture armee');const page=await switchTo(role),plan=await prepare(page);
  need(allowedTransition(id,role,plan.method||'POST',plan.path),'TICKET_TRANSITION');
  await validateTarget();
  await H.G.begin(id,{perim,ref});saveIntent({id,role,method:plan.method||'POST',path:plan.path,before:H.G.cur.before});H.cur.armed=true;
  try{
   H.log('RUNNING',kind+' — geste natif Chromium');
   const res=await H.locNativeWrite({method:plan.method||'POST',pathname:plan.path,match:plan.match,gesture:plan.gesture,statuses:plan.statuses||[200,201]});
   const data=await res.json();if(plan.ack)await plan.ack(data);
   let evidence;for(let i=0;i<30&&!evidence;i++){evidence=await read();if(!evidence)await H.sleep(500);}
   need(evidence,'POSTCONDITION_'+kind);
   const fields={p16Native:true,kind,evidence};await H.G.end(id,()=>{H.store().entries[id]=H.mkCp(id,ref,plan.path,fields,H.sha(fields));});
   H.log('PASS PG',kind+' — checkpoint enregistre');return evidence;
  }finally{H.cur.armed=false;H.cur.locPreview=null;}
 }
module.exports={runNativeStep,canResume,journalProof};
