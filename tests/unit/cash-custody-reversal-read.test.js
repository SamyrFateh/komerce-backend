'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const custody=require('../../services/cash-custody-service');
const market='market-server',id='00000000-0000-4000-8000-000000000001';
test('cibles bornées : seules les preuves originales à reste positif, dans le marché serveur',async()=>{
 const calls=[];const rows=Array.from({length:201},(_,i)=>({target_id:'r'+i,kind:'CONTROL',amount_kmf:'100.00',remaining_kmf:'25.00'}));
 const result=await custody.reversalTargets({query:async(sql,params)=>{calls.push({sql,params});return {rows};}},market);
 expect(result.targets.length).toBe(200);expect(result.truncated).toBe(true);
 expect(result.targets[0].remaining_kmf).toBe('25.00');
 expect(calls[0].params).toEqual([market]);expect(calls[0].sql).toContain("r.market_id = $1::uuid AND r.kind IN ('RECEIVED','CONTROL')");
 expect(calls[0].sql).toContain("l.market_id = $1::uuid AND l.kind = 'LOSS'");
 expect(calls[0].sql).toContain('WHERE remaining_kmf > 0');
});
test('relecture exacte par ID : cible, auteur, motif, montant natif inchangés',async()=>{
 const row={reversal_id:id,target_id:'target',actor_id:'actor',kind:'REVERSAL',amount_kmf:'25.00',reason:'Correction'};
 const calls=[];const result=await custody.reversalProof({query:async(sql,params)=>{calls.push({sql,params});return {rows:[row]};}},market,id);
 expect(result).toEqual(row);expect(calls[0].params).toEqual([market,id]);
 expect(calls[0].sql).toContain("r.market_id = $1::uuid AND r.id = $2::uuid AND r.kind = 'REVERSAL'");
 expect(calls[0].sql).toContain("l.market_id = $1::uuid AND l.id = $2::uuid AND l.kind = 'LOSS_REVERSAL'");
});
test('refus de périmètre, identifiant invalide, preuve absente ou ambiguë',async()=>{
 let calls=0;const db={query:async()=>{calls++;return {rows:[]};}};
 for(const [fn,status] of [[()=>custody.reversalTargets(db,null),403],[()=>custody.reversalProof(db,market,'bad'),400],[()=>custody.reversalProof(db,market,id),404],[()=>custody.reversalProof({query:async()=>({rows:[{},{}]})},market,id),404]]){
  let error;try{await fn();}catch(e){error=e;}expect(error?.status).toBe(status);
 }
 expect(calls).toBe(1);
});
