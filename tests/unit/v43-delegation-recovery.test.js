'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const adapter=require('../../scripts/v43-front/b5-adapter');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const actor='22222222-2222-4222-8222-222222222222',assignment='33333333-3333-4333-8333-333333333333',operation='44444444-4444-4444-8444-444444444444',id='11111111-1111-4111-8111-111111111111';
const mk=tag=>({tag,isConnected:true,children:[],listeners:{},childElementCount:1,append(...n){this.children.push(...n)},replaceChildren(){this.children=[]},setAttribute(){},addEventListener(k,fn){this.listeners[k]=fn},showModal(){this.open=true},close(){this.open=false;this.listeners.close?.()},remove(){this.isConnected=false}});
function fixture(){
 const mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v),removeItem:k=>mem.delete(k)};
 let held=false;
 const locks={async request(k,o,fn){if(held)throw Error('locked');held=true;try{return await fn({});}finally{held=false;}}};
 return {mem,storage,locks};
}
const response=(body,status=200)=>({ok:status<300,status,json:async()=>body});
async function error(fn){try{await fn();return null;}catch(e){return e.message;}}
function manager(shared){
 const source=read('scripts/v43-front/b5-boot.js'),start=source.indexOf('async function openMarketManager('),end=source.indexOf("document.addEventListener('click',event=>{\n const button=event.target.closest('[data-b5-market-manager]')",start);
 const main=mk('main');main.querySelector=()=>main.children.find(x=>x.open)||null;
 let request,posts=0,mode='lost',currentActor=actor;
 const user={email:'test@example.invalid',capabilities:['team.read']};
 const before={market:{code:'KM'},assignment_id:assignment,actor_capabilities:['team.invite'],members:[],invitations:[]};
 const invitation={id,status:'PENDING',email:user.email,requested_capabilities:user.capabilities};
 let sent=false;
 const window={KomerceMarketTeam:{mount:async args=>{request=args.requestImpl}},V43B5Adapter:adapter,localStorage:shared.storage,navigator:{locks:shared.locks},crypto:{randomUUID:()=>operation}};
 const fetch=async(url,o)=>{
  if(url==='/api/auth/me')return response({id:currentActor,role:'market_operator'});
  if(o.method==='POST'){posts++;sent=true;if(mode==='lost')throw Error('lost');return response({success:true,kind:'invitation',invitation});}
  return response({...before,invitations:sent?[invitation]:[]});
 };
 const open=new Function('window','document','main','state','id','version','fetch','draw',source.slice(start,end)+'\nreturn openMarketManager;')(window,{createElement:mk},main,{selected:{code:'KM',teamActions:true}},'markets',1,fetch,()=>{});
 return {open:()=>open('team','KM'),close:()=>main.querySelector().close(),post:()=>request('/api/market-delegation/markets/KM/team/invitations',{method:'POST',body:user}),posts:()=>posts,mode:v=>mode=v,actor:v=>currentActor=v};
}
test('invitation incertaine : fermeture, réouverture et autre onglet ne réémettent pas',async()=>{
 const x=fixture(),a=manager(x),b=manager(x);await a.open();
 expect(await error(a.post)).toBe('lost');expect(x.mem.size).toBe(1);const saved=[...x.mem.values()][0];
 expect(saved.includes('test@example.invalid')).toBe(false);expect(JSON.parse(saved).assignment).toBe(assignment);
 a.close();await a.open();expect(Boolean(await error(a.post))).toBe(true);
 await b.open();expect(Boolean(await error(b.post))).toBe(true);expect(a.posts()+b.posts()).toBe(1);expect([...x.mem.values()][0]).toBe(saved);
});
test('invitation exacte : succès après lecture ; changement acteur interdit avant POST',async()=>{
 const x=fixture(),a=manager(x);a.mode('ok');await a.open();expect((await a.post()).success).toBe(true);expect(x.mem.size).toBe(0);
 a.actor(id);expect(await error(a.post)).toBe('Acteur modifié.');expect(a.posts()).toBe(1);
});
function local(shared,status=404){
 const source=read('scripts/v43-front/catalog/catalog-boot.js');
 const start=source.indexOf('  function receiptMatches('),end=source.indexOf('  async function decide(',start);
 let request,posts=0,proof=false,readActor=actor,changeAfterRead=false;
 const document={createElement:mk,body:mk('body')};
 const body={product_id:id,sku_id:null,relais_id:assignment,qty_received:2,proof_ref:'P-1',note:null};
 const base='/api/markets/KM/local-stock';
 const window={localStorage:shared.storage,navigator:{locks:shared.locks},confirm:()=>true,KomerceMarketLocalOffer:{mount:async opts=>{request=opts.requestImpl}}};
 const fetchJson=async()=>({id:readActor});
 const fetch=async(url,o)=>{
  if(url===base+'/receipts'&&o.method==='POST'){posts++;return response({error:'refus'},status);}
  if(url.startsWith(base+'/receipts/'))return proof?response({market:{code:'KM'},idempotency_key:operation,receipt:{...body,location:'KM_MAIN',qty_before:3,qty_after:5}}):response({},404);
  if(url===base){if(changeAfterRead)readActor=id;return response({market:{code:'KM'},stock:[]});}
  throw Error('unexpected '+url);
 };
 const open=new Function('window','document','fetch','fetchJson','show','source','let scope="KM",generation=1,deciding=false,priceDialog=null,view={};'+source.slice(start,end)+'\nreturn openLocalOffer;')(window,document,fetch,fetchJson,()=>{},source);
 const resume=()=>document.body.children.find(n=>n.open).children.find(n=>n.textContent==='Relire / reprendre la réception').listeners.click();
 return {open,post:()=>request(base+'/receipts',{method:'POST',headers:{'Idempotency-Key':operation},body}),posts:()=>posts,proof:()=>{proof=true;},change:()=>{changeAfterRead=true;},resume};
}
test('réception : 400/403/404/422 sans preuve conservent la même clé',async()=>{
 for(const status of [400,403,404,422]){
  const x=fixture(),a=local(x,status);await a.open();expect(Boolean(await error(a.post))).toBe(true);
  expect(x.mem.size).toBe(1);expect(JSON.parse([...x.mem.values()][0]).key).toBe(operation);
  expect(Boolean(await error(a.post))).toBe(true);expect(a.posts()).toBe(1);
  a.proof();await a.resume();expect(x.mem.size).toBe(0);expect(a.posts()).toBe(1);
 }
});
test('réception : identité modifiée après relecture du pool interdit la libération',async()=>{
 const x=fixture(),a=local(x);await a.open();await error(a.post);a.proof();a.change();await a.resume();expect(x.mem.size).toBe(1);expect(a.posts()).toBe(1);
});
