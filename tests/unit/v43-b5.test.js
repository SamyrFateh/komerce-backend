'use strict';
/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @komerce-arch v43-front
 */
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {parse}=require('@babel/parser');
const {extractB5}=require('../../scripts/lib/v43-b5-reference');
const a=require('../../scripts/v43-front/b5-adapter');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const V43=path.join(__dirname,'../../public/dashboards/v43');
const caps={role:'admin',central:true,destinations:['docs','settings','providers','users','markets','cash','eco','hub'],markets:[{market_code:'KM',capabilities:[]}]};
test('B5 provenance : source gelée, manifestes, corps réellement consommés, pas de prototype',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../docs/recette/v43-r1/Komerce_V43_R1_centre_documents_notifications.html'),'utf8');
 const js=html.slice(html.indexOf('</style><script>')+'</style><script>'.length,html.lastIndexOf('</script>'));
 const generated=extractB5(js,parse(js,{sourceType:'script'}),sha);
 for(const [id,v] of Object.entries(generated)){
  const source=fs.readFileSync(path.join(V43,id,'b5-reference.js'),'utf8'),manifest=JSON.parse(fs.readFileSync(path.join(V43,id,'provenance.json'),'utf8'));
  expect(source).toBe(v.out);expect(manifest).toEqual(v.manifest);expect(manifest.referenceSha256).toBe(sha(html));
  require(path.join(V43,id,'b5-reference.js'));
  const r=globalThis.V43B5Reference({...a.build({caps,id}),title:'Titre',subtitle:'Sous-titre'});
  expect(r.body()).toContain('class="panel"');expect(r.heading()).toContain('Titre');expect(source).not.toMatch(/\son\w+=["']|auditRelays|localStorage|Exemple transporteur/);
 }
});
test('refus de destination et de marché avant toute lecture métier',async()=>{
 const fetch=jest.fn();expect(await a.load(fetch,{caps:{...caps,destinations:[]},id:'settings'})).toEqual({denied:true});
 expect(await a.load(fetch,{caps,id:'settings',market:'CG'})).toEqual({denied:true});expect(fetch).not.toHaveBeenCalled();
});
test('configuration : champs exacts, aucun zéro de remplacement, réponse autre marché refusée',async()=>{
 const read=jest.fn(async()=>({market_code:'KM',name:'Comores',created_at:'2025-01-01'}));
 const delegated={...caps,role:'market_operator',central:false,markets:[{market_code:'KM',capabilities:['market_config.read']}]};
 const s=await a.load(read,{caps:delegated,id:'settings',market:'KM'});expect(read).toHaveBeenCalledWith('/api/market-delegation/markets/KM/config');expect(s.configRows).toEqual([['KM','Comores','2025-01-01']]);
 const wrong=await a.load(async()=>({market_code:'CG',name:'Hors périmètre'}),{caps:delegated,id:'settings',market:'KM'});expect(wrong.configRows).toEqual([['KM','Non projeté','Non projeté']]);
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
 expect(s.localRows).toEqual([['Equipe KM','market_operator','KM','ACTIVE']]);
 expect(read.mock.calls.every(([u])=>!u.includes('role=client')&&!u.includes('role=support'))).toBe(true);
 jest.isolateModules(()=>require(path.join(V43,'users','b5-reference.js')));
 const h=globalThis.V43B5Reference(s).body();expect(h).toContain('Agent test');expect(h).toContain('Equipe KM');expect(h).not.toContain('Secret CG');expect(h).toContain('disabled');
});
test('Utilisateurs : réponse de rôle inattendu, registre non projeté',async()=>{
 const s=await a.load(async url=>url.endsWith('/central/team-matrix')?null:{total:1,users:[{role:'client',email:'secret@example.test'}]},{caps,id:'users'});
 expect(s.users).toBeNull();expect(s.localRows).toBeNull();
});
