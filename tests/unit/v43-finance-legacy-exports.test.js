'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('fs'),path=require('path');
const views=require('../../scripts/v43-front/finance-views');
const source=fs.readFileSync(path.join(__dirname,'../../routes/finance.js'),'utf8');
function fixture(role='admin'){
 const routes=new Map(),calls=[],writes=[],pdfTexts=[];let rates=0;
 const pdf={page:{width:595},y:100,end(){},pipe(){}};for(const k of ['rect','fill','fillColor','fontSize','font','circle','moveDown','fillAndStroke','moveTo','lineTo','strokeColor','stroke'])pdf[k]=()=>pdf;
 pdf.text=t=>{pdfTexts.push(t);return pdf;};
 const router={get:(p,...h)=>routes.set(p,h)};
 const deps={express:{Router:()=>router},stripe:()=>({}),pdfkit:function(){return pdf;},'../db':{query:async(sql,params)=>{calls.push({sql,params});return {rows:sql.includes('COUNT(*)')?[{nb_commandes:1,ca_kmf:'100.25',couts_reels_kmf:'50.15',ca_stripe_eur:'2.20',ca_cash_kmf:'0',marge_moy_pct:'1.2'}]:[{reference:'=CMD',client_phone:'+331234',client_name:'\u200b=1+1',created_at:'2026-11-02T12:00:00Z',total_kmf:'100.25',total_eur:'2.20',cost_real_kmf:'-50.15'}]};}},'../middleware/auth':{authenticate:(q,s,n)=>n(),requireRole:roles=>(q,s,n)=>roles.includes(q.user.role)?n():s.status(403).json({})},'../utils/rates':{getRates:async()=>{rates++;throw Error('current rate not permitted');}}};
 const m={exports:{}};new Function('require','module','process',source)(p=>deps[p]||{},m,{env:{}});
 async function run(p,query={scope:'global',month:'11',year:'2026'}){
  const res={statusCode:200,headers:{},set(k,v){this.headers[k]=v;},setHeader(k,v){this.headers[k]=v;},status(v){this.statusCode=v;return this;},json(v){this.body=v;},write(v){writes.push(v);},end(){}};
  const h=routes.get(p);async function next(i){return h[i]({query,user:{role}},res,e=>{if(e)throw e;return next(i+1);});}await next(0);return res;
 }
 return {run,calls,writes,pdfTexts,rates:()=>rates};
}
test('CSV groupe explicite : dates UTC, exclusion simulation, texte sécurisé et montant signé intact',async()=>{
 const x=fixture();const r=await x.run('/export');
 expect(r.statusCode).toBe(200);expect(x.calls[0].params.map(d=>d.toISOString())).toEqual(['2026-11-01T00:00:00.000Z','2026-12-01T00:00:00.000Z']);
 expect(x.calls[0].sql.includes('o.simulation_scope IS NULL')).toBe(true);
 const csv=x.writes.join('');for(const v of ['"\'=CMD"','"\'+331234"','"\'\u200b=1+1"','"-50.15"'])expect(csv.includes(v.replaceAll('\\',''))).toBe(true);
 expect(r.headers['Content-Disposition'].includes('groupe-11-2026')).toBe(true);
});
test('PDF groupe explicite : hors simulation et aucun taux courant ; refus scope ou rôle',async()=>{
 const x=fixture();const r=await x.run('/report');expect(r.statusCode).toBe(200);expect(x.rates()).toBe(0);
 expect(x.calls[0].sql.includes('simulation_scope IS NULL')).toBe(true);
 expect(x.pdfTexts.some(t=>String(t).includes('pas une clôture ni un résultat ECO'))).toBe(true);
 expect((await x.run('/report',{scope:'global',market:'KM',month:'11',year:'2026'})).statusCode).toBe(400);
 expect((await x.run('/export',{scope:'global',month:'13',year:'2026'})).statusCode).toBe(400);
 expect(x.calls.length).toBe(1);
 const denied=fixture('finance');expect((await denied.run('/report')).statusCode).toBe(403);expect(denied.calls.length).toBe(0);
});
test('V43 expose les deux exports historiques distincts du journal uniquement à admin',()=>{
 const s={role:'admin',caps:{role:'admin',destinations:['cash']},market:'KM',rights:{journal:true},journal:{}};
 const html=views.closing(s,new Date('2026-12-04T00:00:00Z'));
 for(const k of ['/api/admin/finance/export','/api/admin/finance/report','name="scope" value="global"','Tous marchés','/market/KM/journal/movements'])expect(html.includes(k)).toBe(true);
 expect(views.closing({...s,role:'market_operator'}).includes('/api/admin/finance/export')).toBe(false);
});
