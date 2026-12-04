'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('fs'),path=require('path');
const adapter=require('../../scripts/v43-front/finance-adapter');
const source=fs.readFileSync(path.join(__dirname,'../../routes/finance.js'),'utf8');
function fixture({currency='eur',role='admin',empty=false}={}){
 const calls=[],psp=[],routes=new Map();
 let rateCalls=0,cardCalls=0;
 const router={get:(p,...h)=>routes.set(p,h)};
 const deps={express:{Router:()=>router},stripe:()=>({paymentIntents:{retrieve:async id=>{psp.push(id);return {currency,amount:1234,status:'succeeded',created:1700000000,payment_method:'pm_secret'};}},paymentMethods:{retrieve:async()=>{cardCalls++;}}}), '../db':{query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('FROM markets')?[{id:'m1',code:'CM'}]:sql.includes('COUNT(*)')?[{total_count:empty?'0':'26',total_eur:empty?'0':'250',total_kmf:empty?'0':'120000.25'}]:[{reference:'K1',stripe_payment_id:'pi_secret',total_eur:'12.34',total_kmf:'6000.25',created_at:'2026-11-01',client_name:'Secret',client_email:'secret@example.test'}]};}},'../middleware/auth':{authenticate:(q,s,n)=>n(),requireRole:roles=>(q,s,n)=>roles.includes(q.user.role)?n():s.status(403).json({})},'../utils/rates':{getRates:async()=>{rateCalls++;return {eur_kmf:999};}}};
 const m={exports:{}};new Function('require','module','process',source)(p=>deps[p]||{},m,{env:{STRIPE_SECRET_KEY:'test'}});
 async function run(query={market:'CM',month:'11',year:'2026',page:'2',limit:'25'}){
  const res={statusCode:200,body:null,set(){},status(v){this.statusCode=v;return this;},json(v){this.body=v;return this;}};
  const h=routes.get('/stripe-proofs');async function next(i){return h[i]({query,user:{role}},res,e=>{if(e)throw e;return next(i+1);});}await next(0);return res;
 }
 return {run,calls,psp,rateCalls:()=>rateCalls,cardCalls:()=>cardCalls};
}
test('PSP marché : périmètre SQL commun, page seule, montants historiques, pas de PII ni taux courant',async()=>{
 const x=fixture();const res=await x.run();expect(res.statusCode).toBe(200);
 expect(res.body.market).toBe('CM');expect(res.body.total_kmf).toBe(120000.25);expect(res.body.total_count).toBe(26);
 expect(x.calls[1].params.slice(2)).toEqual(['m1']);expect(x.calls[2].params.slice(2)).toEqual(['m1',25,25]);
 expect(x.calls[1].sql.includes('o.market_id = $3 AND o.simulation_scope IS NULL')).toBe(true);
 expect(x.calls[2].sql.includes('o.market_id = $3 AND o.simulation_scope IS NULL')).toBe(true);
 expect(x.calls[2].sql.includes('LIMIT $4 OFFSET $5')).toBe(true);
 expect(x.psp).toEqual(['pi_secret']);expect(x.rateCalls()).toBe(0);expect(x.cardCalls()).toBe(0);
 expect(JSON.stringify(res.body).includes('secret')).toBe(false);expect(res.body.transactions[0].stripe_amount_eur).toBe(12.34);
});
test('refus périmètre injecté, rôle interdit et devise PSP différente',async()=>{
 let x=fixture();expect((await x.run({market_id:'m2'})).statusCode).toBe(400);expect(x.calls.length).toBe(0);
 x=fixture({role:'finance'});expect((await x.run()).statusCode).toBe(403);expect(x.calls.length).toBe(0);
 x=fixture({currency:'usd'});const r=await x.run();expect(r.body.transactions[0].stripe_amount_eur).toBe(null);expect(r.body.transactions[0].stripe_error).toBe('PSP_CURRENCY_MISMATCH');
});
test('adapter refuse preuve hors marché et anciens contrats non bornés',async()=>{
 const caps={role:'admin',markets:[{market_code:'CM'}],destinations:['cash']};
 const x=fixture();const response=(await x.run()).body;
 expect(adapter.build({caps,market:'CM',data:{psp:response}}).psp.totalKmf).toBe(120000.25);
 expect(adapter.build({caps,market:'CM',data:{psp:{...response,market:'KM'}}}).psp).toBe(null);
 expect(adapter.build({caps,market:'CM',data:{psp:{...response,market:undefined}}}).psp).toBe(null);
});
