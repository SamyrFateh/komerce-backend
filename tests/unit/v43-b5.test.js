'use strict';
/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @komerce-arch v43-front
 */
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {parse}=require('@babel/parser');
const {extractB5}=require('../../scripts/lib/v43-b5-reference');
const {applyWording}=require('../../scripts/lib/v43-wording');
const a=require('../../scripts/v43-front/b5-adapter');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const V43=path.join(__dirname,'../../public/dashboards/v43');
const caps={role:'admin',central:true,destinations:['docs','settings','providers','users','markets','communications','cash','eco','hub'],markets:[{market_code:'KM',capabilities:[]}]};
test('B5 provenance : source gelée, manifestes, corps réellement consommés, pas de prototype',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../docs/recette/v43-r1/Komerce_V43_R1_centre_documents_notifications.html'),'utf8');
 const js=html.slice(html.indexOf('</style><script>')+'</style><script>'.length,html.lastIndexOf('</script>'));
 const generated=extractB5(js,parse(js,{sourceType:'script'}),sha);
 for(const [id,v] of Object.entries(generated)){
  const source=fs.readFileSync(path.join(V43,id,'b5-reference.js'),'utf8'),manifest=JSON.parse(fs.readFileSync(path.join(V43,id,'provenance.json'),'utf8'));
  // Le servi = l'extrait de la référence gelée + la table de vocabulaire (scripts/lib/v43-wording.js), empreinte recalculée.
  const worded=applyWording({[id+'/b5-reference.js']:v.out,[id+'/provenance.json']:JSON.stringify(v.manifest)});
  expect(source).toBe(worded[id+'/b5-reference.js']);expect(manifest).toEqual(JSON.parse(worded[id+'/provenance.json']));expect(manifest.referenceSha256).toBe(sha(html));
  require(path.join(V43,id,'b5-reference.js'));
  const r=globalThis.V43B5Reference({...a.build({caps,id}),title:'Titre',subtitle:'Sous-titre'});
  if(id==='markets')expect(r.body()).toContain('class="mk43"');else if(id==='communications'){expect(r.body()).toContain('Documents & notifications');expect(r.body()).toContain('Non disponible');}else {expect(r.body()).toContain('class="panel"');expect(r.heading()).toContain('Titre');}expect(source).not.toMatch(/\son\w+=["']|auditRelays|localStorage|Exemple transporteur/);
 }
});
test('refus de destination et de marché avant toute lecture métier',async()=>{
 const fetch=jest.fn();expect(await a.load(fetch,{caps:{...caps,destinations:[]},id:'settings'})).toEqual({denied:true});
 expect(await a.load(fetch,{caps,id:'settings',market:'CG'})).toEqual({denied:true});expect(fetch).not.toHaveBeenCalled();
});
test('configuration : champs exacts, aucun zéro de remplacement, réponse autre marché refusée',async()=>{
 const read=jest.fn(async()=>({market_code:'KM',name:'Comores',created_at:'2025-01-01'}));
 const delegated={...caps,role:'market_operator',central:false,markets:[{market_code:'KM',capabilities:['market_config.read']}]};
 const s=await a.load(read,{caps:delegated,id:'settings',market:'KM'});expect(read).toHaveBeenCalledWith('/api/market-delegation/markets/KM/config');expect(s.configRows).toEqual([['KM','Comores','01/01/2025']]);
 const wrong=await a.load(async()=>({market_code:'CG',name:'Hors périmètre'}),{caps:delegated,id:'settings',market:'KM'});expect(wrong.configRows).toEqual([['KM','Non disponible','Non disponible']]);
});
test('certifications : lecture admin directe selon la surcharge finale, décision du serveur',async()=>{
 const read=jest.fn(async()=>({providers:[{provider:'p',records:[{capability:'x',highest_proof:'E2E',runtime_decision:{allowed:false,reason:'GAP'}}]}]}));
 const state=await a.load(read,{caps,id:'providers'});expect(read).toHaveBeenCalledWith('/api/admin/providers/capabilities');expect(state.certificationRows).toEqual([['p','x','E2E','Refusé · GAP']]);
 read.mockClear();await a.load(read,{caps:{...caps,role:'market_operator',central:false},id:'providers',tab:'Certifications'});expect(read).not.toHaveBeenCalled();
});
test('Documentation : uniquement les destinations réellement autorisées',async()=>{
 const read=jest.fn();const state=await a.load(read,{caps,id:'docs'});jest.isolateModules(()=>require(path.join(V43,'docs','b5-reference.js')));
 const body=globalThis.V43B5Reference(state).body();expect(body).toContain('data-km-nav="hub"');expect(body).not.toContain('data-km-nav="shipping"');expect(body).toContain('data-b5-golden');expect(read).not.toHaveBeenCalled();
});

test('Paramètres centraux : les trois renvois propriétaires du rendu final, aucune lecture redondante',async()=>{
 const fetch=jest.fn();const s=await a.load(fetch,{caps,id:'settings',market:'KM'});
 expect(fetch).not.toHaveBeenCalled();expect(s.configRows).toBeNull();
 jest.isolateModules(()=>require(path.join(V43,'settings','b5-reference.js')));
 const out=globalThis.V43B5Reference(s).body();expect(out).toContain('Politiques et paiements');expect(out).toContain('Référentiel de devises et autorité FX');expect(out).not.toContain('data-b5-tab');
});

test('Utilisateurs : identités internes et équipes du périmètre, refus avant lecture',async()=>{
 const denied=jest.fn();expect(await a.load(denied,{caps:{...caps,central:false,role:'market_operator'},id:'users'})).toEqual({denied:true});expect(denied).not.toHaveBeenCalled();
 const read=jest.fn(async url=>{
  if(url.endsWith('/central/team-matrix'))return{authority:'dashboard_global_access_grants',markets:[{market:{code:'KM'},members:[{full_name:'Equipe KM',user_role:'market_operator',status:'ACTIVE'}]},{market:{code:'CG'},members:[{full_name:'Secret CG'}]}]};
  const role=new URL(url,'http://test').searchParams.get('role');
  return role==='agent_hub'?{total:1,users:[{full_name:'Agent test',email:'agent@example.test',role,account_activation_required:true,market_scopes:[{market_code:'KM'}]}]}:{total:0,users:[]};
 });
 const s=await a.load(read,{caps,id:'users',market:'KM'});
 expect(s.users).toEqual([{name:'Agent test',email:'agent@example.test',role:'agent_hub',scopes:['KM'],state:'Activation requise'}]);
 expect(s.localRows).toEqual([['Equipe KM','Responsable ou collaborateur marché','KM','Actif']]);
 expect(read.mock.calls.every(([u])=>!u.includes('role=client')&&!u.includes('role=support'))).toBe(true);
 jest.isolateModules(()=>require(path.join(V43,'users','b5-reference.js')));
 const h=globalThis.V43B5Reference(s).body();expect(h).toContain('Agent test');expect(h).toContain('Equipe KM');expect(h).not.toContain('Secret CG');expect(h).toContain('disabled');
});
test('Utilisateurs : réponse de rôle inattendu, registre non disponible',async()=>{
 const s=await a.load(async url=>url.endsWith('/central/team-matrix')?null:{total:1,users:[{role:'client',email:'secret@example.test'}]},{caps,id:'users'});
 expect(s.users).toBeNull();expect(s.localRows).toBeNull();
});

test('Marchés : registre central, mandat et cycle de vie, aucun état de préparation inventé',async()=>{
 const reads=[];
 const read=async url=>{
  reads.push(url);
  if(url==='/api/admin/markets')return{markets:[{code:'KM',name:'Comores',currency:'KMF',lifecycle_status:'ACTIVE',assignment_status:'ACTIVE'},{code:'DJ',name:'Djibouti',currency:'DJF',lifecycle_status:'PLANNED'}]};
  if(url.endsWith('/central/team-matrix'))return{authority:'dashboard_global_access_grants',markets:[{market:{code:'KM'},members:[{full_name:'Responsable KM',is_operating_lead:true}]}]};
  if(url.endsWith('/control-plane'))return{market:{code:'KM',business_timezone:'Indian/Comoro'},assignment:{status:'ACTIVE'},readiness:{ready_for_activation:true,platform:{ready:true,blockers:[]},operations:{ready:true,blockers:[]}}};
  if(url.endsWith('/team'))return{market:{code:'KM'},members:[]};
  throw Error(url);
 };
 const list=await a.load(read,{caps,id:'markets'});expect(list.marketRows.map(x=>x.code)).toEqual(['KM','DJ']);expect(list.marketRows[0].lead).toBe('Responsable KM');expect(list.marketRows[1].leadKnown).toBe(false);expect(list.selected).toBeNull();
 jest.isolateModules(()=>require(path.join(V43,'markets','b5-reference.js')));
 let h=globalThis.V43B5Reference(list).body();expect(h).toContain('Gestion des marchés');expect(h).toContain('data-b5-market-open="KM"');expect(h).toContain('Responsable KM');expect(h).toContain('Non disponible');
 const detail=await a.load(read,{caps,id:'markets',selected:'KM'});expect(detail.selected.ready).toBe(true);
 h=globalThis.V43B5Reference(detail).body();expect(h).toContain('Préparation et prérequis');expect(h).not.toContain('Espaces de travail');expect(h).toContain('Prêt à l’ouverture');expect(h).toContain('Ouvert');
 h=globalThis.V43B5Reference({...detail,detailTab:'access'}).body();expect(h).toContain('Équipe et accès au marché');expect(h).toContain('Responsable KM');expect(h).toContain('Équipe locale · collaborateurs et agents');
 h=globalThis.V43B5Reference({...detail,detailTab:'network'}).body();expect(h).toContain('Réseau de relais');expect(h).toContain('Non disponible');
});
test('Marchés : autorité locale explicite et refus inter-marchés avant lectures',async()=>{
 const delegated={...caps,central:false,role:'market_operator',markets:[{market_code:'KM',capabilities:['team.read']}]};
 const read=jest.fn(async()=>({market:{code:'KM',name:'Comores',currency:'KMF'},members:[{full_name:'Equipe KM'}]}));
 expect(await a.load(read,{caps:delegated,id:'markets',market:'CG'})).toEqual({denied:true});expect(read).not.toHaveBeenCalled();
 const s=await a.load(read,{caps:delegated,id:'markets',market:'KM'});expect(s.selected.code).toBe('KM');expect(s.selected.leadKnown).toBe(false);
 expect(read.mock.calls.every(([u])=>u==='/api/market-delegation/markets/KM/team')).toBe(true);
});

test('B5 communications : stable identity, exact scope and source projection',async()=>{
 const id='invoice:11111111-1111-4111-8111-111111111111';
 const record={id,kind:'doc',category:'Facture',market_code:'KM',reference:'FAC-1',client_id:'22222222-2222-4222-8222-222222222222',order_reference:'K000001',emitted_at:'2026-11-29T10:00:00Z',state:'generated',pdf_ready:true,amount:'12 EUR'};
 const fetch=jest.fn(async()=>({records:[record],total:1,market_code:'KM'}));
 const delegated={...caps,central:false,role:'market_operator',markets:[{market_code:'KM',capabilities:['client.read']}]};
 expect(await a.load(fetch,{caps:delegated,id:'communications',market:'CG'})).toEqual({denied:true});expect(fetch).not.toHaveBeenCalled();
 const s=await a.load(fetch,{caps:delegated,id:'communications',market:'KM'});
 expect(s.communicationRows[0]).toMatchObject({id,reference:'FAC-1',pdfReady:false});
 jest.isolateModules(()=>require('../../public/dashboards/v43/communications/b5-reference.js'));
 const h=globalThis.V43B5Reference({...s,communicationSelected:id}).body();
 expect(h).toContain('FAC-1');expect(h).not.toContain('data-b5-cc-download=');
 const central=await a.load(fetch,{caps,id:'communications',market:'KM'});
 expect(globalThis.V43B5Reference({...central,communicationSelected:id}).body()).toContain('Télécharger le PDF privé');
 const wrong=await a.load(async()=>({records:[{...record,market_code:'CG'}],total:1,market_code:'KM'}),{caps:delegated,id:'communications',market:'KM'});
 expect(wrong.communicationRows).toBeNull();
 const incomplete=await a.load(async()=>({records:[],total:1,market_code:'KM'}),{caps,id:'communications',market:'KM'});
 expect(incomplete.communicationRows).toBeNull();
});

test('B5 communications : registre complet après 2000 émissions',async()=>{
 const records=Array.from({length:2101},(_,i)=>({
  id:'invoice:11111111-1111-4111-8111-'+String(i).padStart(12,'0'),
  kind:'doc',category:'Facture',market_code:'KM',reference:'FAC-'+i
 }));
 const read=jest.fn(async url=>{
  const {searchParams}=new URL(url,'https://komerce.test');
  expect(searchParams.get('market')).toBe('KM');
  const limit=Number(searchParams.get('limit'));
  const offset=Number(searchParams.get('offset'));
  return{records:records.slice(offset,offset+limit),total:records.length,market_code:'KM'};
 });
 const result=await a.load(read,{caps,id:'communications',market:'KM'});
 expect(result.communicationRows).toHaveLength(2101);
 expect(result.communicationRows.at(-1).reference).toBe('FAC-2100');
 expect(read).toHaveBeenCalledTimes(11);
});

test('B5 communications : référence documentaire échappée dans le titre',()=>{
 const id='invoice:11111111-1111-4111-8111-111111111111';
 const state=a.build({caps,id:'communications',market:'KM',data:{communications:[
  {id,kind:'doc',category:'Facture',market_code:'KM',reference:'FACT <A> & B'}
 ]}});
 jest.isolateModules(()=>require('../../public/dashboards/v43/communications/b5-reference.js'));
 const html=globalThis.V43B5Reference({...state,communicationSelected:id}).body();
 expect(html).toContain('<h2>Détail · FACT &lt;A&gt; &amp; B</h2>');
});

test('B5 Communications filtre par identifiant de compte et refuse une réponse hors dossier',async()=>{
 const clientId='11111111-1111-4111-8111-111111111111';
 const record={id:'invoice:11111111-1111-4111-8111-111111111111',kind:'doc',category:'Facture',market_code:'KM',client_id:clientId};
 const read=jest.fn(async()=>({records:[record],total:1,market_code:'KM'}));
 const args={caps,id:'communications',market:'KM',clientId};
 expect((await a.load(read,args)).communicationRows).toHaveLength(1);
 expect(new URL(read.mock.calls[0][0],'https://komerce.test').searchParams.get('client_id')).toBe(clientId);
 const outside=await a.load(async()=>({records:[{...record,client_id:null}],total:1,market_code:'KM'}),args);
 expect(outside.communicationRows).toBeNull();
 read.mockClear();
 expect((await a.load(read,{...args,clientId:'+2693210000'})).communicationRows).toBeNull();
 expect(read).not.toHaveBeenCalled();
});

test('B5 utilisateurs : annuaire complet au-delà de 2 000 comptes pour un rôle',async()=>{
 const users=Array.from({length:2101},(_,i)=>({id:String(i),role:'agent_hub',full_name:'Agent '+i}));
 const read=jest.fn(async url=>{
  if(url.endsWith('/central/team-matrix'))return null;
  const {searchParams}=new URL(url,'https://komerce.test');
  const limit=Number(searchParams.get('limit')),offset=Number(searchParams.get('offset'));
  return searchParams.get('role')==='agent_hub'?{total:users.length,users:users.slice(offset,offset+limit)}:{total:0,users:[]};
 });
 const result=await a.load(read,{caps,id:'users'});
 expect(result.users).toHaveLength(2101);
 expect(result.users.at(-1).name).toBe('Agent 2100');
});

test('B5 utilisateurs : une page répétée est refusée',async()=>{
 const users=Array.from({length:100},(_,i)=>({id:String(i),role:'admin',full_name:'Compte '+i}));
 const read=async url=>url.endsWith('/central/team-matrix')?null:{total:200,users};
 const result=await a.load(read,{caps,id:'users'});
 expect(result.users).toBeNull();
});

test('Utilisateurs délégués : équipe locale relue sur le marché team.read uniquement', async () => {
 const delegated={role:'market_operator',central:false,destinations:['users','markets'],markets:[
  {market_code:'KM',capabilities:['team.read']},{market_code:'CG',capabilities:['network.read']},
 ]};
 const read=jest.fn().mockResolvedValue({market:{code:'KM'},members:[{full_name:'Agent',user_role:'agent_relais',status:'ACTIVE'}]});
 const state=await a.load(read,{caps:delegated,id:'users'});
 expect(state.localRows).toEqual([['Agent','Agent relais','KM','Actif']]);
 expect(read.mock.calls).toEqual([['/api/market-delegation/markets/KM/team']]);
 await expect(a.load(read,{caps:delegated,id:'users',market:'CG'})).resolves.toEqual({denied:true});
});

test('Support : accès aux procédures sans accès au cockpit de recette', async () => {
 const read=jest.fn();
 const state=await a.load(read,{caps:{role:'support',central:false,destinations:['docs'],markets:[]},id:'docs'});
 jest.isolateModules(()=>require(path.join(V43,'docs','b5-reference.js')));
 const body=globalThis.V43B5Reference(state).body();
 expect(body).toContain('data-b5-doc-guide');
 expect(body).not.toContain('target="_top"');
 expect(body).not.toContain('data-b5-golden');
 expect(read).not.toHaveBeenCalled();
});

test('dossier marché : seuls les gestionnaires projetés accèdent aux formulaires canoniques', async () => {
 const delegated={role:'market_operator',central:false,destinations:['markets'],markets:[
  {market_code:'KM',capabilities:['team.read','network.read']},
 ]};
 const read=async url=>{
  if(url.endsWith('/team'))return {market:{code:'KM'},members:[],actor_capabilities:['team.read','team.invite']};
  if(url.endsWith('/network/relais'))return {market:{code:'KM'},relais:[],actor_capabilities:['network.read','network.update']};
  if(url.endsWith('/network/relais-agents'))return {agents:[]};
  throw Error(url);
 };
 const state=await a.load(read,{caps:delegated,id:'markets',market:'KM'});
 expect(state.selected).toMatchObject({code:'KM',teamActions:true,networkActions:true});
 jest.isolateModules(()=>require(path.join(V43,'markets','b5-reference.js')));
 const render=(detailTab,selected=state.selected)=>globalThis.V43B5Reference({...state,selected,detailTab}).body();
 expect(render('access')).toContain('data-b5-market-manager="team"');
 expect(render('network')).toContain('data-b5-market-manager="network"');
 expect(render('access',{...state.selected,teamActions:false})).not.toContain('data-b5-market-manager="team"');
 expect(render('network',{...state.selected,networkActions:false})).not.toContain('data-b5-market-manager="network"');
});

test('Prestataires délégués : registre marché et droit de gestion distincts', async () => {
 const delegated={role:'market_operator',central:false,destinations:['providers'],markets:[
  {market_code:'KM',capabilities:['network.read']},{market_code:'CG',capabilities:['provider.manage']},
  {market_code:'DJ',capabilities:['team.read']},
 ]};
 const read=jest.fn(async url=>{
  const code=url.split('/')[4];
  return {market:{code},providers:[{name:'Transport '+code,status:'active'}],
    actor_capabilities:code==='CG'?['provider.manage']:['network.read']};
 });
 const state=await a.load(read,{caps:delegated,id:'providers'});
 expect(read.mock.calls.map(([url])=>url)).toEqual([
  '/api/market-delegation/markets/KM/network/providers','/api/market-delegation/markets/CG/network/providers',
 ]);
 jest.isolateModules(()=>require(path.join(V43,'providers','b5-reference.js')));
 const html=globalThis.V43B5Reference(state).body();
 expect(html).toContain('Transport KM');
 expect(html).toContain('data-market-code="CG"');
 expect(html).not.toContain('data-market-code="KM"');
});

test('gestion centrale des invitations : autorité explicite et absence de lecture globale pour le délégué',async()=>{
 const read=async url=>{
  if(url==='/api/admin/users/markets')return{markets:[{code:'KM'}]};
  if(url.endsWith('/central/team-matrix'))return{authority:'dashboard_global_access_grants',markets:[]};
  return{total:0,users:[]};
 };
 expect((await a.load(read,{caps,id:'users'})).canManageUsers).toBe(true);
 expect((await a.load(url=>url==='/api/admin/users/markets'?Promise.reject(Error('403')):read(url),{caps,id:'users'})).canManageUsers).toBe(false);
 const calls=[];
 const delegated={role:'market_operator',central:false,destinations:['users'],markets:[{market_code:'KM',capabilities:['team.read']}]};
 const result=await a.load(async url=>{calls.push(url);return{market:{code:'KM'},members:[]};},{caps:delegated,id:'users'});
 expect(result.canManageUsers).toBe(false);
 expect(calls).not.toContain('/api/admin/users/markets');
});

test('plans de gestion bornés et relectures exactes',()=>{
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472',p='/api/market-delegation/markets/KM/';
 const plan=a.managementPlan('KM','team',p+'team/'+id+'/capabilities','PUT',{capabilities:['team.read']});
 expect(plan.capabilities).toEqual(['team.grant','team.revoke']);
 const data={market:{code:'KM'},members:[{membership_id:id,status:'ACTIVE',capabilities:['team.read']}]};
 expect(plan.verify(data)).toBe(true);
 expect(plan.verify({...data,market:{code:'CG'}})).toBe(false);
 expect(plan.verify({...data,members:[{...data.members[0],capabilities:['team.grant']}]})).toBe(false);
 expect(a.managementPlan('KM','provider',p+'network/relais','POST',{})).toBeNull();
 const revoke=a.managementPlan('KM','team',p+'team/'+id,'DELETE');
 expect(revoke.verify({market:{code:'KM'},members:[{membership_id:id,status:'REVOKED'}]})).toBe(true);
 const agent=a.managementPlan('KM','network',p+'network/relais/'+id+'/agents','POST',{user_id:id});
 expect(agent.verify({agents:[{id,relais_id:id}]})).toBe(true);
});

test('modification réseau : relecture du même objet et des champs modifiés',()=>{
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472',p='/api/market-delegation/markets/KM/network/relais/'+id;
 const plan=a.managementPlan('KM','network',p,'PUT',{name:'Nouveau'},{relais:{id,name:'Nouveau'}});
 expect(plan.capabilities).toEqual(['network.update']);
 expect(plan.verify({market:{code:'KM'},relais:[{id,name:'Nouveau'}]})).toBe(true);
 expect(plan.verify({market:{code:'KM'},relais:[{id,name:'Ancien'}]})).toBe(false);
 expect(a.managementPlan('KM','network',p,'PUT',{is_active:true})).toBeNull();
});

test('cycle de vie central : préparation et relecture exacte, pas de fermeture irréversible',()=>{
 const base='/api/admin/markets/KM/lifecycle',market={id:'m1',code:'KM',lifecycle_status:'PROVISIONING',is_active:false};
 const body={status:'ACTIVE'},before={market,readiness:{ready_for_activation:true}};
 const after={...market,lifecycle_status:'ACTIVE',is_active:true};
 const p=a.centralMarketPlan('KM',base,'POST',body,{after});
 expect(a.centralMarketAllowed(p,before,body)).toBe(true);
 expect(a.centralMarketAllowed(p,{...before,readiness:{ready_for_activation:false}},body)).toBe(false);
 expect(p.verify({market:after})).toBe(true);
 expect(p.verify({market:{...after,code:'CG'}})).toBe(false);
 expect(a.centralMarketPlan('CG',base,'POST',body)).toBeNull();
 expect(a.centralMarketPlan('KM',base,'POST',{status:'CLOSED'})).toBeNull();
});

test('suspension du marché : is_active reste vrai ; mandat indépendant',()=>{
 const market={id:'m1',code:'KM',is_active:true,lifecycle_status:'ACTIVE'};
 const after={...market,lifecycle_status:'SUSPENDED'};
 const p=a.centralMarketPlan('KM','/api/admin/markets/KM/lifecycle','POST',{status:'SUSPENDED'},{after});
 expect(a.centralMarketAllowed(p,{market},{status:'SUSPENDED'})).toBe(true);
 expect(p.verify({market:after})).toBe(true);
 expect(p.verify({market:{...after,is_active:false}})).toBe(false);
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472';
 const assignment={id,status:'ACTIVE'},before={market,assignment};
 const q=a.centralMarketPlan('KM','/api/admin/markets/KM/assignment/status','POST',{status:'SUSPENDED'},{assignment_id:id,status:'SUSPENDED'});
 expect(q.verify({market,assignment:{id,status:'SUSPENDED'}},before)).toBe(true);
 expect(q.verify({market,assignment:{id,status:'SUSPENDED'}},{market,assignment:{id:'other'}})).toBe(false);
});

test('gestion réseau : demande, accusé et lecture doivent concorder',()=>{
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472',base='/api/market-delegation/markets/KM/network/',market={code:'KM'};
 const bad={id,name:'Autre',phone:'456',status:'pending'};
 expect(a.managementPlan('KM','provider',base+'providers/'+id,'PUT',{name:'Demandé'},{provider:bad}).verify({market,providers:[bad]})).toBe(false);
 expect(a.managementPlan('KM','provider',base+'providers','POST',{name:'Demandé',phone:'123'},{provider:bad}).verify({market,providers:[bad]})).toBe(false);
 const relay={id,name:'Demandé',phone:'123',address:'Adresse',agent_name:null,island_code:'ANJ',is_active:true};
 const body={name:' Demandé ',phone:'123',address:'Adresse',agent_name:'',island_code:'anj'};
 const plan=a.managementPlan('KM','network',base+'relais','POST',body,{relais:relay});
 expect(plan.verify({market,relais:[relay]})).toBe(true);
 expect(plan.verify({market,relais:[{...relay,address:'Autre'}]})).toBe(false);
});
test('invitation membre existant : union des droits avant et demandés, aucun droit supplémentaire',()=>{
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472',url='/api/market-delegation/markets/KM/team/invitations',market={code:'KM'};
 const member={membership_id:id,status:'ACTIVE',email:'test@example.invalid',capabilities:['network.read']};
 const body={email:member.email,capabilities:['team.read']},before={members:[member]};
 const receipt={kind:'membership',membership:{id},capabilities:member.capabilities};
 expect(a.managementPlan('KM','team',url,'POST',body,receipt,before).verify({market,members:[member]})).toBe(false);
 const expected=['network.read','team.read'];
 expect(a.managementPlan('KM','team',url,'POST',body,{...receipt,capabilities:expected},before).verify({market,members:[{...member,capabilities:expected}]})).toBe(true);
});


test('RM5712: le boot préserve les entrées de gestion déléguées, distinctes des contrôles centraux',()=>{
 const boot=fs.readFileSync(path.join(__dirname,'../../scripts/v43-front/b5-boot.js'),'utf8');
 expect(boot).not.toContain("'[data-b5-market-manager],[data-b5-market-control],[data-b5-doc-guide]')||[]) control.remove()");
 expect(boot).toContain('!permitted||details.code!==code||!state.codes.includes(code)');
 const pricing=fs.readFileSync(path.join(__dirname,'../../scripts/v43-front/catalog/catalog-boot.js'),'utf8');
 expect(pricing).toContain('void appendPriceEntry(current,market)');
 expect(pricing).toContain("['pricing.decide','pricing.activate','catalog.expose'].every");
});
