'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {declarationRecovery}=require('../../public/dashboards/canonical/js/finance-accounting-workspace');
const actor='00000000-0000-4000-8000-000000000001',target='00000000-0000-4000-8000-000000000002',key='00000000-0000-4000-8000-000000000003',marketId='00000000-0000-4000-8000-000000000004';
const cases=[
 [null,{destination_id:target,declared_amount:15,declared_currency:'KMF'}],
 ['receipt',{outcome:'received',received_amount:15}],
 ['control',{controlled_kmf:15}],
 ['verify',{}],
 ['dispute',{reason:'écart attesté'}]
];
for(const [type,body] of cases)test((type||'declare')+' : erreur de clôture conserve la préparation, preuve exacte seule libère',async()=>{
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 const calls=[];let reads=0;
 const request={type:type||'declare',target:type?'KDP-000001':null,content:body};
 const terminal={market:'KM',terminal:{status:'CLOSED_NOT_EXECUTED',operation_key:key,actor_id:actor,market_id:marketId,request,closed_at:'2026-12-04T00:00:00Z'}};
 const fetch=async(url,o)=>{
  calls.push({url,...o});
  if(calls.length===1)return {ok:false,status:409,json:async()=>({error:'fact exists'})};
  if(calls.length===2)throw Error('lost');
  return {ok:true,json:async()=>calls.length===3?{...terminal,terminal:{...terminal.terminal,operation_key:target}}:terminal};
 };
 const r=declarationRecovery({storage,locks:{request:async(k,o,fn)=>fn()},uuid:()=>key,fetch,actor,market:'KM'});
 const p=r.create(body,type?{type,depositRef:'KDP-000001'}:null);
 for(let i=0;i<3;i++){let err;try{await r.close(p,async()=>{reads++;},async()=>{});}catch(e){err=e;}expect(!!err).toBe(true);expect(r.load()).toEqual(p);}
 expect(await r.close(p,async()=>{reads++;},async()=>{})).toEqual(terminal.terminal);
 expect(r.load()).toBe(null);expect(reads).toBe(1);
 expect(calls.every(c=>c.url.endsWith('/operations/'+request.type+'/close'))).toBe(true);
 expect(calls.every(c=>c.body===calls[0].body)).toBe(true);
 expect(JSON.parse(calls[0].body)).toEqual({acknowledgement:'EXTERNAL_ACTION_RECONCILED',target:request.target,content:body});
});
