'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief #5412 F4 — refacturation Hub : émission et règlement sur preuves serveur.
 */
const api=require('../../scripts/v43-front/finance-invoice-actions');
const walk=n=>[n,...n.children.flatMap(walk)];
const mk=tag=>({tag,children:[],listeners:{},attributes:{},isConnected:true,appendChild(n){this.children.push(n);return n},replaceChildren(){for(const n of this.children.flatMap(walk))n.isConnected=false;this.children=[]},setAttribute(k,v){this.attributes[k]=v},addEventListener(k,f){this.listeners[k]=f}});
const doc={createElement:mk}, hash='a'.repeat(64),state={role:'finance',caps:{financePosting:true},market:'KM',scopes:['KM']};
const issuePreview={can_issue:true,invoice:null,evidence_hash:hash,statement:{total_kmf:'40000.00',coverage:{status:'NO_CROSS_PERIOD_ATTRIBUTIONS'}}};
const invoice={id:'i1',period_from:'2026-12-01',period_to:'2027-01-01',amount_kmf:'40000.00',status:'ISSUED',evidence_hash:hash};
const paid={...invoice,status:'PAID',payment_reference:'BANK-1'};
const ok=data=>({ok:true,json:async()=>data});
async function setup(responses){
 const root=mk('div'),calls=[],busy=[];
 const fetch=async(url,o)=>{calls.push({url,...o});const x=responses.shift();if(x instanceof Error)throw x;return x;};
 const mounted=await api.mount({root,document:doc,fetch,state,confirm:()=>true,onBusyChange:v=>busy.push(v),now:new Date('2026-12-03T00:00:00Z')});
 const button=label=>walk(root).find(n=>n.tag==='button'&&n.textContent===label);
 return {root,calls,busy,button,mounted};
}
test('périmètre exact, sans rôle Finance seul ni marché ALL',()=>{
 expect(api.eligible(state)).toBe(true);
 expect(api.eligible({...state,caps:{financePosting:false}})).toBe(false);
 expect(api.eligible({...state,market:'ALL'})).toBe(false);
 expect(api.eligible({...state,market:'CG'})).toBe(false);
 expect(api.eligible({...state,role:'market_operator'})).toBe(false);
 expect(api.period('2026-12-01','2027-01-01')).toBe(true);
 expect(api.period('2026-02-30','2026-03-03')).toBe(false);
});
test('émission : preuve du relevé, aucun montant client, relecture exacte',async()=>{
 const x=await setup([ok(issuePreview),ok({invoice}),ok({can_issue:false,invoice})]);
 await x.button('Émettre la facture').listeners.click();
 expect(JSON.parse(x.calls[1].body)).toEqual({from:'2026-12-01',to:'2027-01-01',evidence_hash:hash});
 expect(x.calls[1].url).toBe('/api/admin/market-settlements/markets/KM/hub-invoices');
 expect(x.calls[2].method).toBe('GET');expect(x.mounted.locked()).toBe(false);
 expect(!!x.button('Consigner le règlement')).toBe(true);
});
test('règlement natif : réponse perdue, conflit, reprise identique et lecture seule après accusé',async()=>{
 const x=await setup([ok({can_issue:false,invoice}),Error('lost'),{ok:false,status:409,json:async()=>({error:'conflit'})},ok({invoice:paid}),ok({can_issue:false,invoice}),ok({can_issue:false,invoice:paid})]);
 walk(x.root).find(n=>n.tag==='input'&&n.type==='text').value='BANK-1';
 await x.button('Consigner le règlement').listeners.click();
 expect(x.mounted.locked()).toBe(true);
 expect(!!x.button('Consigner le règlement')).toBe(false);
 await x.button('Confirmer la même opération').listeners.click();expect(x.mounted.locked()).toBe(true);
 await x.button('Confirmer la même opération').listeners.click();expect(x.mounted.locked()).toBe(true);
 expect(x.calls.slice(1,4).every(c=>c.method==='POST'&&c.body===x.calls[1].body&&c.url===x.calls[1].url)).toBe(true);
 expect(JSON.parse(x.calls[1].body)).toEqual({amount_kmf:'40000.00',reference:'BANK-1'});
 await x.button('Relire la facture').listeners.click();
 expect(x.calls.slice(4).every(c=>c.method==='GET')).toBe(true);
 expect(x.mounted.locked()).toBe(false);
});
test('preuve non émissible et reçu incohérent : aucun faux succès',async()=>{
 let x=await setup([ok({...issuePreview,can_issue:false})]);expect(x.button('Émettre la facture')).toBe(undefined);
 x=await setup([ok(issuePreview),ok({invoice:{...invoice,evidence_hash:'b'.repeat(64)}})]);
 await x.button('Émettre la facture').listeners.click();expect(x.mounted.locked()).toBe(true);
 expect(x.calls.length).toBe(2);expect(!!x.button('Confirmer la même opération')).toBe(true);
});
