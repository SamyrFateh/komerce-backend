'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const operator=require('../../public/js/g8-remboursements');
const views=require('../../scripts/v43-front/finance-views');
const walk=n=>[n,...n.children.flatMap(walk)];
const mk=tag=>({tag,children:[],attributes:{},isConnected:true,style:{},listeners:{},appendChild(n){this.children.push(n);n.parentNode=this;return n},insertBefore(n,b){this.children.splice(this.children.indexOf(b),0,n);n.parentNode=this;return n},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v},addEventListener(k,f){this.listeners[k]=f},querySelector(q){return walk(this).find(n=>q.startsWith('#')&&n.id===q.slice(1)||q==='[data-g6-sav-compensation-entry]'&&Object.hasOwn(n.attributes,'data-g6-sav-compensation-entry'))}});
function setup(role,expectedRole,{readiness=true,deny=false}={}){
 const root=mk('section');for(const id of ['g8-status','g8-list','g8-title','g8-env','g8-refresh']){const n=mk('div');n.id=id;root.appendChild(n);}
 const calls=[];const document={createElement:mk};const fetch=async(url,o)=>{calls.push({url,...o});if(deny&&url.includes('local-refunds'))return {ok:false,status:403,json:async()=>({error:'disabled'})};
 return {ok:true,json:async()=>url==='/api/auth/me'?{role,id:'actor'}:url.includes('readiness')?{enabled:readiness}:{refunds:[]}};};
 return {root,calls,mount:()=>operator.mount({root,document,fetch,expectedRole})};
}
test('admin : les trois parcours existants sont montés sans nouvelle écriture ni navigation externe',async()=>{
 const x=setup('admin','admin');await x.mount();
 expect(x.root.querySelector('#g8-new-reservation')!==undefined).toBe(true);
 expect(x.root.querySelector('#g8-item-refund')!==undefined).toBe(true);
 expect(x.root.querySelector('#g8-n27-remnant')!==undefined).toBe(true);
 expect(x.calls.map(c=>c.url)).toEqual(['/api/auth/me','/api/admin/orders/item-refund-readiness','/api/admin/orders/n27-remnant-readiness','/api/admin/orders/local-refunds']);
 expect(x.calls.every(c=>!c.method)).toBe(true);
});
test('refus de session, refus flags et relais : jamais de parcours admin injecté',async()=>{
 const denied=setup('finance','admin');await denied.mount();expect(denied.calls.length).toBe(1);expect(denied.root.querySelector('#g8-env').textContent).toBe('Accès refusé');
 const mismatch=setup('agent_relais','admin');await mismatch.mount();expect(mismatch.calls.length).toBe(1);
 const relay=setup('agent_relais','agent_relais');await relay.mount();expect(relay.calls.map(c=>c.url)).toEqual(['/api/auth/me','/api/relay/local-cash-refunds']);expect(relay.root.querySelector('#g8-new-reservation')).toBe(undefined);
 const flags=setup('admin','admin',{readiness:false,deny:true});await flags.mount();for(const id of ['g8-new-reservation','g8-item-refund','g8-n27-remnant'])expect(flags.root.querySelector('#'+id)).toBe(undefined);
});
test('destination V43 : admin ou relais effectivement borné ; finance déléguée exclue',()=>{
 const s={role:'agent_relais',caps:{role:'agent_relais',destinations:['cash']},workspace:{relayScoped:true}};
 expect(views.refundEligible(s)).toBe(true);expect(views.refundWorkspace(s).includes('mon relais')).toBe(true);
 expect(views.refundEligible({...s,workspace:null})).toBe(false);
 expect(views.refundEligible({role:'finance',caps:{role:'finance',destinations:['cash']}})).toBe(false);
});
