"use strict";
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const root=process.argv[2];if(!root)throw Error('SOURCE_ROOT_REQUIRED');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'manifest.json'),'utf8'));
const get=p=>fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n');
for(const [p,h] of Object.entries(manifest.sources)){assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex'),h,'SOURCE_DRIFT '+p);}
for(const [p,h] of Object.entries(manifest.candidates)){const b=fs.readFileSync(path.join(__dirname,p));assert.equal(crypto.createHash('sha256').update(b).digest('hex'),h,'CANDIDATE_DRIFT '+p);new vm.Script(b.toString('utf8'),{filename:p});}
let tests=0;
function test(name,fn){fn();tests++;console.log('[PASS MOCK] '+name);}
const bridge=p=>'public/dashboards/v44/bridge/'+p+'.js',local=p=>'scripts/recette/local/'+p;
const window={KomerceV44LogisticsPresentation:{journeyQueue:(rows,selected)=>rows.map(([ref])=>'<button data-v44-journey-ref="'+ref+'"'+(ref===selected?' aria-current="true"':'')+'>'+ref+'</button>').join(''),manifestCounts:()=>[],progression:()=>'',boxStatusLabel:()=>'',proofLabel:()=>''}};
const v=vm.createContext({window});for(const n of ['customs','transport'])vm.runInContext(get(bridge(n)),v);
const ref='EXP-MOCK-0001',box='KOM-BOX-MOCK',customs='CUS-20261218-ABC234';
function fixture(stage='arrived',linked=null,paid=null,role='admin'){
 return {role,market:'KM',journeys:[{reference:ref,stage}],transit:{ready:[],inTransit:[]},customs:{shipments:[{ref:customs,active:true,held:false,journey:linked?ref:null,status:paid===null?'pending':'declared'}]},journey:{shipment:{reference:ref,stage,transport_mode:'sea',customs_reference:linked,customs_paid_kmf:paid},box_journey:{boxes:[{reference:box,proofs:[]}]},events:[]}};
}
const form=(html,kind,fields)=>{const a=html.indexOf('data-wform="'+kind+'"');assert.ok(a>=0,'FORM '+kind);const part=html.slice(a,html.indexOf('</section>',a));for(const x of fields)assert.ok(part.includes('name="'+x+'"'),'FIELD '+x);assert.ok(part.includes('data-w="'+kind+'"'));assert.ok(html.includes('data-carrier-box="'+box+'"'));};
const render=(state)=>window.KomerceV44Customs(state,{filter:'arrived'});
test('Direction : entree Douane reelle',()=>{const s=get(bridge('post-navigation'));assert.ok(s.includes('control.dataset.v44ShippingEntry=station.id'));assert.ok(s.includes("id:'customs',label:'Douane & logistique locale'"));assert.ok(get(bridge('r0')).includes("shippingStation==='customs'"));});
test('Douane creation : section secondaire + date/CIF',()=>{const h=render(fixture());form(h,'createCustoms',['reference','shipment_date','cif_value_kmf']);assert.ok(h.includes('Créer un autre dossier douanier'));assert.ok(h.includes('data-v44-journey-ref="'+ref+'"'));});
test('Douane rattachement : reference serveur',()=>{const h=render(fixture());form(h,'linkCustoms',['reference','customs_reference','proof_ref']);assert.ok(h.includes('value="'+customs+'"'));});
test('Douane montant : avant mainlevee',()=>form(render(fixture('arrived',customs)),'customsAmount',['reference','amount_kmf','proof_ref']));
test('Douane mainlevee : cible masquee exacte',()=>{const h=render(fixture('arrived',customs,0));form(h,'transition',['reference','to_stage','proof_ref']);assert.ok(h.includes('name="to_stage" value="customs_released"'));});
test('Hub acheminement : transition fixe',()=>{const h=window.KomerceV44Transport(fixture('customs_released',customs,0,'agent_hub'),ref,null);form(h,'transition',['reference','to_stage','proof_ref']);assert.ok(h.includes('name="to_stage" value="local_delivery"'));});
const readCandidate=n=>fs.readFileSync(path.join(__dirname,n+'.cjs'),'utf8');
test('Douane reservation : chemin + portee + token',()=>{const a=readCandidate('customs');assert.ok(a.includes('[data-v44-shipping-entry="customs"]'));assert.ok(a.includes('await acquireLease(p)'));assert.ok(a.includes('await verifyLease()'));assert.ok(a.includes('armed.validate(b,r)'));assert.ok(a.includes('journalWrite(armed.key)'));});
const relay=get(bridge('relay')),boot=get('public/dashboards/v43/relay/relay-boot.js');
test('Reception : ouverture KomBox sans POST puis reservation avant scans',()=>{assert.ok(boot.indexOf('R.receiptDraft =')<boot.indexOf('receiptLeaseEnabled&&!receiptOwn(receiptScope())'));assert.ok(relay.includes('data-v44-relay-lease-claim'));const a=readCandidate('relay');assert.ok(a.includes('await ensureReceiptLease(page,frame,c)'));assert.ok(a.includes("r.headers()['x-hub-task-session']===relayLeaseToken"));});
test('Retrait : comptoir visible et action exacte avant emission credential',()=>{assert.ok(relay.includes("b.dataset.counterFilter=key"));assert.ok(relay.includes("postNav.hidden=true"));const a=readCandidate('pickup');assert.ok(a.includes('[data-counter-filter="pickup"]'));assert.ok(a.includes('nativeWaitPickupOrderCard,adapt.exactPickupV2Orders'));assert.ok(a.includes('await waitPickupOrderCard(page,pickupApp,pickupFrame,c.order_reference,humanClick)'));});
test('Retrait : code masque + scans + confirmation privee',()=>{assert.ok(relay.includes('id="pickupCode" type="password"'));assert.ok(relay.includes('Tous les articles disponibles sont scannés'));assert.ok(relay.includes("'pickup-finish'"));});
test('SAV : menu reel, oracle GET et zero POST metier',()=>{const a=readCandidate('sav');assert.ok(a.includes('[data-v44-mock-entry="exceptions"]'));assert.ok(a.includes("'/api/relay/returns/eligible'"));assert.ok(a.includes('sav_create_post_count:0'));assert.ok(relay.includes('data-v44-relay-sav'));});
test('Reprise : intention douane sans ecriture et oracle PG conserve',()=>{const a=get(local('m06-stage-checkpoint.js'));assert.ok(a.includes('LOCAL_CUSTOMS_WRITE_JOURNAL_EXISTS_RECONCILE_BEFORE_RETRY'));assert.ok(a.includes('LOCAL_CUSTOMS_REPORT_HAS_WRITES'));assert.ok(get(local('m06-complete-journey.js')).includes('validateCustomsNoWrite'));});
test('Compilation dynamique canonique Douane',()=>{
 const cp=get(local('m06-stage-checkpoint.js')), canonical=get('scripts/recette/v44-r4-m01-checkpoint.js'), candidate=readCandidate('customs');
 const cut=(s,a,b)=>{const i=s.indexOf(a),j=s.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return s.slice(i,j);};
 const adapt=new Function('check',cut(cp,'function adaptCustomsR4(','async function chooseExistingReference(')+';return adaptCustomsR4;')((v,c)=>assert.ok(v,c));
 const patch=new Function('check',cut(candidate,'function patchCustomsNavigation(','const marker=')+';return patchCustomsNavigation;')((v,c)=>assert.ok(v,c));
 const part=cut(canonical,'const customsReference =','async function main(').replaceAll('SIM-STAGING-','SIM-LOCAL-').replace("step && env.GITHUB_EVENT_NAME === 'issues'","step && env.LOCAL_TECHNICAL_ONLY === true");
 const compiled=patch(adapt(part));new vm.Script(compiled);assert.ok(compiled.includes('await nativeCustoms(page,checkpoint,step)'));assert.ok(compiled.includes('shipment_date:date,cif_value_kmf:String(body.cif_value_kmf)'));
});
console.log(JSON.stringify({mockChecks:tests,realHttp:0,realPg:0,businessWrites:0,certified:false,verdict:'P13_SOURCE_AND_RENDER_MOCK_PASS'}));
