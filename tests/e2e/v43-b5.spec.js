'use strict';
/** @e2e v43-b5.spec.js — B5 : autorisations, lectures et navigation, fixtures uniquement */
const path=require('path');const {test,expect}=require('@playwright/test');
const V43=path.join(__dirname,'../../public/dashboards/v43');
const ORIGIN='http://komerce.test';
const caps={role:'admin',central:true,destinations:['docs','settings','providers','users','markets','communications','cash','eco','hub'],markets:[{market_code:'KM',capabilities:[]}]};
async function mount(page,id,session=caps,reads=[]){
 await page.route(ORIGIN+'/**',async r=>{const u=new URL(r.request().url());if(r.request().method()!=='GET')return r.fulfill({status:405});
 if(u.pathname.startsWith('/dashboards/v43/'))return r.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
 if(u.pathname.startsWith('/dashboards/canonical/'))return r.fulfill({path:path.join(V43,'../canonical',u.pathname.slice('/dashboards/canonical/'.length))});
 reads.push(u.pathname);
 if(u.pathname==='/admin/documentation')return r.fulfill({path:path.join(V43,'../canonical/documentation.html')});
 if(u.pathname==='/api/auth/me')return r.fulfill({json:{role:session.role}});
 if(u.pathname==='/api/purchasing')return r.fulfill({json:{purchase_orders:[]}});
 if(u.pathname==='/api/purchasing/open-lines')return r.fulfill({json:{lines:[]}});
 if(u.pathname.endsWith('/session/capabilities'))return r.fulfill({json:session});
 if(u.pathname.endsWith('/config'))return r.fulfill({json:{market_code:'KM',name:'Comores',created_at:'2025-01-01'}});
 if(u.pathname.endsWith('/network/relais'))return r.fulfill({json:{market:{code:'KM'},relais:[{name:'Relais test',address:'Adresse test',is_active:true}]}});
 if(u.pathname==='/api/admin/communications')return r.fulfill({json:{market_code:u.searchParams.get('market'),total:2,records:[{id:'invoice:11111111-1111-4111-8111-111111111111',kind:'doc',category:'Facture',market_code:'KM',reference:'FAC-1',client_id:'22222222-2222-4222-8222-222222222222',client_name:'Client de recette',order_reference:'K000001',emitted_at:'2026-11-29T10:00:00Z',state:'generated',pdf_ready:true,amount:'12 EUR'},{id:'outbound:33333333-3333-4333-8333-333333333333',kind:'notif',category:'Commandes',market_code:'KM',event:'order_created',channel:'WhatsApp',state:'sent',order_reference:'K000001',emitted_at:'2026-11-29T10:01:00Z'}]}});
 if(u.pathname==='/api/admin/markets')return r.fulfill({json:{markets:[{code:'KM',name:'Comores',currency:'KMF',lifecycle_status:'ACTIVE',assignment_status:'ACTIVE'},{code:'DJ',name:'Djibouti',currency:'DJF',lifecycle_status:'PLANNED'}]}});
 if(u.pathname.endsWith('/control-plane'))return r.fulfill({json:{market:{code:'KM',business_timezone:'Indian/Comoro'},assignment:{status:'ACTIVE'},readiness:{ready_for_activation:true,platform:{ready:true,blockers:[]},operations:{ready:true,blockers:[]}}}});
 if(u.pathname.endsWith('/team'))return r.fulfill({json:{market:{code:'KM'},members:[]}});
 if(u.pathname.endsWith('/central/team-matrix'))return r.fulfill({json:{authority:'dashboard_global_access_grants',markets:[{market:{code:'KM'},members:[{full_name:'Equipe KM',user_role:'market_operator',status:'ACTIVE',is_operating_lead:true}]}]}});
 if(u.pathname==='/api/admin/users'){const role=u.searchParams.get('role');return r.fulfill({json:role==='agent_hub'?{total:1,users:[{role,full_name:'Agent test',email:'agent@example.test',account_activation_required:true,market_scopes:[{market_code:'KM'}]}]}:{total:0,users:[]}});}
 if(u.pathname.endsWith('/providers/capabilities'))return r.fulfill({json:{providers:[{provider:'p',records:[{capability:'x',highest_proof:'E2E',runtime_decision:{allowed:false,reason:'GAP'}}]}]}});
 return r.fulfill({status:404});});
 await page.goto(ORIGIN+'/dashboards/v43/'+id+'/index.html');}
test('Documentation : parcours autorisé, pas de lecture métier',async({page})=>{const reads=[];await mount(page,'docs',caps,reads);await expect(page.getByRole('heading',{name:'Procédures par responsabilité'})).toBeVisible();await expect(page.locator('[data-km-nav="hub"]')).toBeVisible();await expect(page.locator('[data-km-nav="shipping"]')).toHaveCount(0);expect(reads).toEqual(['/api/market-delegation/session/capabilities']);});
test('Paramètres : renvois propriétaires du rendu final, aucun onglet central redondant',async({page})=>{const reads=[];await mount(page,'settings',caps,reads);await expect(page.getByText('Référentiel de devises et autorité FX')).toBeVisible();await expect(page.locator('[data-b5-tab]')).toHaveCount(0);expect(reads).toEqual(['/api/market-delegation/session/capabilities']);});
test('Certifications : registre direct, décision runtime, aucun onglet central redondant',async({page})=>{const reads=[];await mount(page,'providers',caps,reads);const row=page.locator('.km-certifications tbody tr');await expect(row).toHaveCount(1);await row.getByRole('button',{name:/^Voir /}).click();await expect(page.locator('dialog[open]').getByText('Refusé · GAP')).toBeVisible();await page.getByRole('button',{name:'Fermer'}).click();await expect(page.locator('details')).toHaveCount(0);await expect(page.locator('[data-b5-tab]')).toHaveCount(0);expect(reads).toEqual(['/api/market-delegation/session/capabilities','/api/admin/providers/capabilities']);});
test('Mon marché : ses informations sont remplies et « Gérer l’équipe » ouvre le registre',async({page})=>{
 const session={role:'market_operator',central:false,destinations:['markets'],markets:[{market_code:'KM',capabilities:['team.read','team.invite','network.read','market_config.read']}]};
 await mount(page,'markets',session);
 const member={membership_id:'11111111-1111-4111-8111-111111111111',user_id:'22222222-2222-4222-8222-222222222222',status:'ACTIVE',is_operating_lead:true,full_name:'Responsable KM',email:'r@example.test',user_role:'market_operator',capabilities:['team.read']};
 await page.route('**/api/auth/me',r=>r.fulfill({json:{id:'22222222-2222-4222-8222-222222222222',role:'market_operator'}}));
 await page.route('**/markets/KM/team',r=>r.fulfill({json:{market:{code:'KM',name:'Comores',currency:'KMF'},members:[member],invitations:[],actor_capabilities:['team.read','team.invite'],actor_grantable_capabilities:['team.read']}}));
 await page.route('**/markets/KM/config',r=>r.fulfill({json:{market_code:'KM',name:'Comores',created_at:'2026-12-01T00:00:00Z',lifecycle_status:'ACTIVE',business_timezone:'Indian/Comoro'}}));
 await page.route('**/network/relais-agents',r=>r.fulfill({json:{agents:[]}}));
 await page.route('**/api/admin/dashboard/context',r=>r.fulfill({json:{actor:{id:'22222222-2222-4222-8222-222222222222',role:'market_operator'},access:{mode:'market',allowedMarkets:['KM'],defaultMarket:'KM',canViewGlobal:false,capabilities:['team.read','team.invite']},markets:[{code:'KM',name:'Comores',currency:'KMF',is_active:true}]}}));
 await page.reload();
 await expect(page.getByText('Mon équipe et mon réseau')).toBeVisible();
 await expect(page.getByText('Responsable KM')).toBeVisible();
 await expect(page.getByText('Indian/Comoro').first()).toBeVisible();
 await expect(page.locator('main')).not.toContainText('Non disponible');
 await page.getByRole('button',{name:'Voir l’équipe'}).click();
 await page.locator('[data-b5-market-manager="team"]').click();
 await expect(page.locator('[data-v44-market-post]')).toContainText('Membres');
 await expect(page.locator('[data-v44-market-post]')).not.toContainText('Gestion indisponible');
 await expect(page.getByRole('button',{name:'+ Inviter un collaborateur'})).toBeVisible();
});
test('Accès direct sans destination : refus sans lecture métier',async({page})=>{const reads=[];await mount(page,'settings',{...caps,destinations:[]},reads);await expect(page.locator('[data-v43-denied]')).toBeVisible();expect(reads).toEqual(['/api/market-delegation/session/capabilities']);});

// Comparaison finale de ce premier sous-lot à données équivalentes. Les lectures
// fournisseur et réseau ne sont pas assimilées à une preuve réelle : fixtures de test.
const {compare}=require('./pixel-v42/diff');
const REF=path.join(__dirname,'../../docs/recette/v43-r1/Komerce_V43_R1_centre_documents_notifications.html');
const OUT=path.join(__dirname,'../../docs/recette/v43-r1/pixel');
const fs=require('fs');
const pixelCases=[
 ['docs',''],['settings',''],['providers',''],['users',''],['markets',''],
 ['communications','Documents émis','communications-documents'],
 ['communications','Notifications émises','communications-notifications'],
 ['communications','Suivi des émissions','communications-suivi']
];
for(const [id,tab,label=id] of pixelCases){
 test('pixel B5/'+id+(tab?' · '+tab:''),async({browser})=>{
  test.skip(!process.env.PIXEL_V43,'mesure de provenance finale');
  const c1=await browser.newContext({viewport:{width:1440,height:900}}),c2=await browser.newContext({viewport:{width:1440,height:900}});
  try{
   const pm=await c1.newPage(),pa=await c2.newPage();
   await pm.clock.setFixedTime(new Date('2026-11-30T09:00:00Z'));await pm.goto('file://'+REF);
   const fixture=await pm.evaluate(({id,tabName})=>{
    role='admin';market=['users','markets','communications'].includes(id)?'ALL':'KM';page=id;tab=tabName;render();
    const teamRows=id==='markets'?mkRows.map(row=>({market:{code:row.code},members:row.lead?[{full_name:row.lead,is_operating_lead:true}]:[]})):
      Object.entries(auditTeams).map(([code,rows])=>({market:{code},members:rows.map(row=>({full_name:row.name,user_role:row.profile,status:row.state}))}));
    const marketRows=id==='markets'?mkRows.map(row=>({code:row.code,name:row.name,currency:row.currency,lifecycle_status:row.status,assignment_status:row.assignment})):[];
    const users=id==='users'?l5UserList().map(u=>({full_name:u.name,email:u.email,role:u.role,market_scopes:u.scopes.map(code=>({market_code:code})),account_activation_required:u.state==='Invitation préparée'})):[];
    const communications=id==='communications'?ccScoped().map((row,i)=>({
      id:(row.kind==='doc'?'transaction':row.channel==='In-app'?'inapp':'outbound')+':11111111-1111-4111-8111-'+String(i).padStart(12,'0'),
      kind:row.kind,category:row.cat,market_code:row.m,reference:row.id,client_id:row.client,order_reference:row.ord,
      emitted_at:row.date.replace(' ','T')+':00Z',state:row.state,event:row.event,channel:row.channel,amount:row.amount
    })):[];
    return {destinations:rights[role].slice(),users,marketRows,teamRows,communications,config:{market_code:'KM',name:markets.KM[0],created_at:'Non chargée'},
      network:{market:{code:'KM'},relais:(auditRelays.KM||[]).map(r=>({name:r.name,address:r.address,is_active:r.state==='Actif'}))},
      certifications:{providers:id==='providers'?[...document.querySelectorAll('#main .table tbody tr')].map(tr=>{const cells=[...tr.cells].map(td=>td.innerText);return{provider:cells[0],records:[{capability:cells[1],highest_proof:cells[2],runtime_decision:null}]};}):[]}};
   },{id,tabName:tab});
   await pa.clock.setFixedTime(new Date('2026-11-30T09:00:00Z'));
   await pa.route(ORIGIN+'/**',async r=>{const u=new URL(r.request().url());if(r.request().method()!=='GET')return r.fulfill({status:405});
    if(u.pathname.startsWith('/dashboards/v43/'))return r.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
    if(u.pathname.endsWith('/session/capabilities'))return r.fulfill({json:{...caps,destinations:fixture.destinations,markets:['KM','CM','CG'].map(market_code=>({market_code,capabilities:[]}))}});
    if(u.pathname.endsWith('/config'))return r.fulfill({json:fixture.config});
    if(u.pathname.endsWith('/network/relais'))return r.fulfill({json:fixture.network});
    if(u.pathname.endsWith('/providers/capabilities'))return r.fulfill({json:fixture.certifications});
    if(u.pathname==='/api/admin/users'){const users=fixture.users.filter(u0=>u0.role===u.searchParams.get('role'));return r.fulfill({json:{users,total:users.length}});}
    if(u.pathname==='/api/admin/markets')return r.fulfill({json:{markets:fixture.marketRows}});
    if(u.pathname.endsWith('/central/team-matrix'))return r.fulfill({json:{authority:'dashboard_global_access_grants',markets:fixture.teamRows}});
    if(u.pathname==='/api/admin/communications')return r.fulfill({json:{market_code:null,total:fixture.communications.length,records:fixture.communications}});
    return r.fulfill({status:404});});
   await pa.goto(ORIGIN+'/dashboards/v43/'+id+'/index.html');await expect(pa.locator('#main > *').first()).toBeVisible();
   if(id==='communications'&&tab!=='Documents émis')await pa.getByRole('button',{name:tab,exact:true}).click();
   for(const p of [pm,pa]){await p.evaluate(()=>document.fonts.ready);await p.addStyleTag({content:'::-webkit-scrollbar{display:none}html{scrollbar-width:none}'});}
   const a=await pm.locator('#main').screenshot(),b=await pa.locator('#main').screenshot();
   const result=compare(a,b,path.join(OUT,'b5--'+label+'.diff.png'));
   // Compare homologous panels without masking content. Keep the whole-page measurement above.
   const mockPanels=pm.locator('#main > section.panel');
   const appPanels=pa.locator('#main > section.panel');
   const panelCount=await mockPanels.count();
   await expect(appPanels).toHaveCount(panelCount);
   const panels=[];
   for(let i=0;i<panelCount;i++){
    const title=await mockPanels.nth(i).locator('h2').innerText();
    if(id!=='users')await expect(appPanels.nth(i).locator('h2')).toHaveText(title);
    panels.push({title,...compare(await mockPanels.nth(i).screenshot(),await appPanels.nth(i).screenshot())});
   }
   const residuals={
    docs:['Mention de maquette en pied retirée.','Lien du cockpit raccordé et notice adaptée.'],
    settings:['Mention de maquette en pied retirée.'],
    users:['États d’activation issus du registre serveur, actions indisponibles et mentions de simulation retirées.'],
    markets:['Niveaux de readiness, référents et contrôles sans champ serveur correspondant affichés Non disponible. Les actions d’écriture restent indisponibles.'],
    communications:['Identifiants canoniques typés, horodatage avec secondes et libellés de statut serveur. Mention de simulation remplacée par la notice du registre.'],
    providers:['Bandeau de simulation et pied de version du prototype retirés.','Périmètre du registre global affiché.','Décision runtime absente affichée Non disponible.','Notice de raccordement remplacée par la source effectivement consultée.']
   };
   const report={id,tab,...result,panels,residuals:residuals[id]};
   fs.mkdirSync(OUT,{recursive:true});
   fs.writeFileSync(path.join(OUT,'b5--'+label+'.json'),JSON.stringify(report,null,2));
   console.log('B5 PIXEL '+id+' '+JSON.stringify(report));
  }finally{await c1.close();await c2.close();}
 });
}

test('Utilisateurs : registre central, équipes locales, recherche et mutations désactivées',async({page})=>{
 const reads=[];await mount(page,'users',caps,reads);
 await expect(page.getByText('Agent test')).toBeVisible();
 await expect(page.getByText('Equipe KM')).toBeVisible();
 await expect(page.getByRole('button',{name:'+ Nouvel utilisateur'})).toBeDisabled();
 await page.locator('#l5-query').fill('absent');await page.locator('#l5-query').press('Tab');
 await expect(page.getByText('Aucun utilisateur dans ce périmètre.')).toBeVisible();
 expect(reads.filter(x=>x==='/api/admin/users')).toHaveLength(7);
});
test('Utilisateurs : responsable local refusé sans lecture centrale',async({page})=>{
 const reads=[];await mount(page,'users',{...caps,role:'market_operator',central:false},reads);
 await expect(page.locator('[data-v43-denied]')).toBeVisible();
 expect(reads).toEqual(['/api/market-delegation/session/capabilities']);
});

test('Marchés : registre, dossier propriétaire et accès, sans écriture',async({page})=>{
 const reads=[];await mount(page,'markets',caps,reads);
 await expect(page.getByRole('heading',{name:'Gestion des marchés'})).toBeVisible();
 await expect(page.getByText('Djibouti')).toBeVisible();
 const create = page.locator('[data-b5-market-control="new"]');
 await expect(create).toHaveCount(1); await expect(create).toBeEnabled();
 await page.locator('[data-b5-market-open="KM"]').click();
 await expect(page.getByText('Préparation et prérequis d’ouverture')).toBeVisible();
 await expect(page.getByText('Prêt à l’ouverture')).toBeVisible();
 const readiness=page.locator('[data-market-readiness]');
 await expect(readiness.getByRole('heading',{name:'Plateforme'})).toBeVisible();
 await expect(readiness.getByRole('heading',{name:'Exploitation'})).toBeVisible();
 await expect(readiness).not.toContainText('Non vérifié');
 await page.getByRole('button',{name:'Équipe & accès'}).click();
 await expect(page.getByRole('heading',{name:'Équipe et accès au marché'})).toBeVisible();
 await expect(page.getByText('Equipe KM').first()).toBeVisible();
 expect(reads).toContain('/api/admin/markets/KM/control-plane');
 await page.getByRole('button',{name:'Réseau & relais'}).click();await expect(page.getByRole('heading',{name:'Réseau de relais'})).toBeVisible();
 await page.getByRole('button',{name:'← Marchés'}).click();
 await expect(page.getByRole('heading',{name:'Gestion des marchés'})).toBeVisible();
});

test('Communications : documents, notifications, filtres et états distincts',async({page})=>{
 const reads=[];await mount(page,'communications',caps,reads);
 await expect(page.getByText('FAC-1',{exact:true})).toBeVisible();
 await expect(page.getByRole('cell',{name:'Client de recette',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Consulter',exact:true})).toHaveCount(0);
 await page.locator('#cc-query').fill('Client de recette');
 await expect(page.getByRole('button',{name:'Consulter FAC-1',exact:true})).toBeVisible();
 await page.locator('#cc-query').fill('');
 await page.getByRole('button',{name:'Consulter FAC-1',exact:true}).click();
 await expect(page.getByRole('button',{name:'Télécharger le PDF privé'})).toBeVisible();
 await page.getByRole('button',{name:'Notifications émises'}).click();
 await expect(page.getByText('Commande enregistrée')).toBeVisible();
 await expect(page.getByRole('row').filter({hasText:'Commande enregistrée'}).getByText('Envoyé',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Suivi des émissions'}).click();
 await expect(page.getByText('Notifications envoyées')).toBeVisible();
 await page.locator('#cc-query').fill('absent');
 await expect(page.getByText('Aucun résultat dans ce périmètre.')).toBeVisible();
 expect(reads).toEqual(['/api/market-delegation/session/capabilities','/api/admin/communications']);
});
test('Communications : délégué, aucun bouton PDF',async({page})=>{
 const reads=[];await mount(page,'communications',{...caps,central:false,role:'market_operator',markets:[{market_code:'KM',capabilities:['client.read']}]},reads);
 await expect(page.getByText('FAC-1')).toBeVisible();
 await page.getByRole('button',{name:'Consulter FAC-1',exact:true}).click();
 await expect(page.getByRole('button',{name:'Télécharger le PDF privé'})).toHaveCount(0);
});

test('les cinq entrées Work ne chargent aucun contrôleur Canonical au repos',async({page})=>{
 const requests=[];
 page.on('request',req=>{if(/\/canonical\/(?:css|js)\//.test(req.url()))requests.push(req.url());});
 const entries=['markets','users','providers','purchase','docs'];
 await mount(page,entries[0],{...caps,contextual:['purchase']});
 for(const [index,id] of entries.entries()){
  if(index)await page.goto(ORIGIN+'/dashboards/v43/'+id+'/index.html');
  await expect(page.getByRole('heading',{level:1}).first()).toBeVisible();
  expect(requests).toEqual([]);
 }
});

test('Documentation et Achats conservent leurs lectures sans cadre historique',async({page})=>{
 const assets=[];page.on('request',req=>{if(req.url().includes('/dashboards/canonical/'))assets.push(req.url());});
 await mount(page,'docs',{...caps,contextual:['purchase']});
 await expect(page.getByRole('heading',{level:1})).toBeVisible();
 await expect(page.locator('[data-b5-doc-guide], iframe')).toHaveCount(0);
 await page.goto(ORIGIN+'/dashboards/v43/purchase/index.html');
 await expect(page.getByRole('heading',{name:'Bons de commande'})).toBeVisible();
 await expect(page.locator('details,iframe')).toHaveCount(0);
 expect(assets).toEqual([]);
});


test('Utilisateurs : fiche native et affectation exacte avec preuve, sans cadre historique',async({page})=>{
 const origin='http://localhost:3917',actor='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222';
 let active=[],writes=[];
 const user={id:target,role:'market_operator',full_name:'Responsable test',email:'responsable@example.test',account_activation_required:false};
 let proof=null;
 await page.route(origin+'/**',async r=>{
  const req=r.request(),u=new URL(req.url()),method=req.method();
  if(u.pathname.startsWith('/dashboards/v43/'))return r.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
  if(u.pathname.endsWith('/session/capabilities'))return r.fulfill({json:caps});
  if(u.pathname==='/api/auth/me')return r.fulfill({json:{id:actor,role:'admin'}});
  if(u.pathname==='/api/admin/users/markets')return r.fulfill({json:req.headers()['x-recovery-user-operation']?{user_recovery:proof}:{markets:[{code:'KM',name:'Comores'}]}});
  if(u.pathname.endsWith('/central/team-matrix'))return r.fulfill({json:{authority:'dashboard_global_access_grants',markets:[]}});
  if(u.pathname==='/api/admin/users')return r.fulfill({json:u.searchParams.get('role')===user.role?{total:1,users:[{...user,market_scopes:active}]}:{total:0,users:[]}});
  if((u.pathname==='/api/admin/users/'+target+'/password'&&method==='PUT')||(u.pathname==='/api/admin/users/'+target&&method==='DELETE')){
   const operation=method==='PUT'?'password':'anonymize';
   proof={state:'COMMITTED',actor_id:actor,correlation_id:req.headers()['x-correlation-id'],operation,target_id:target,market_codes:[],scope_role:null,user_id:target,invitation_sent:null};
   writes.push({operation,actor:req.headers()['x-delegation-actor'],preparation:req.headers()['x-management-preparation']});
   if(operation==='anonymize'){user.full_name='[Compte supprimé]';user.email='deleted_'+target+'@komerce.deleted';user.account_activation_required=true;active=[];}
   return r.fulfill({json:{success:true,user_id:target,...(operation==='anonymize'?{type:'soft_delete'}:{})}});
  }
  if(u.pathname==='/api/admin/users/'+target+'/role'&&method==='PUT'){
   writes.push({body:req.postDataJSON(),actor:req.headers()['x-delegation-actor'],preparation:req.headers()['x-management-preparation']});
   user.role=req.postDataJSON().role;active=[];return r.fulfill({json:{success:true,user}});
  }
  if(u.pathname==='/api/admin/users/'+target+'/market-scopes'){
   if(method==='POST'){
    writes.push({body:req.postDataJSON(),actor:req.headers()['x-delegation-actor'],preparation:req.headers()['x-management-preparation']});
    active=[{market_code:'KM',scope_role:'viewer'}];return r.fulfill({json:{success:true}});
   }
   return r.fulfill({json:{user,active,history:active}});
  }
  return r.fulfill({status:403});
 });
 await page.goto(origin+'/dashboards/v43/users/index.html');
 await expect(page.getByRole('button',{name:'+ Inviter un responsable marché'})).toBeEnabled();
 // A4: the native invitation must render as a bounded, labelled dialog before any write.
 for(const width of [1440,900,390]){
  await page.setViewportSize({width,height:844});
  await page.getByRole('button',{name:'+ Inviter un responsable marché'}).click();
  const invite=page.getByRole('dialog',{name:'Invitation et affectation'});
  await expect(invite.getByRole('heading',{name:'Inviter un responsable marché'})).toBeVisible();
  await expect(invite.getByLabel('Nom complet',{exact:true})).toBeVisible();
  await expect(invite.getByLabel('Nom complet',{exact:true})).toHaveCSS('min-height','48px');
  await expect(invite.getByRole('button',{name:'Créer son accès'})).toBeVisible();
  expect(await invite.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1&&b.top>=-1&&b.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;})).toBe(true);
  await invite.getByRole('button',{name:'← Retour aux utilisateurs',exact:true}).click();
  await expect(invite).toHaveCount(0);
  await expect(page.getByRole('button',{name:'+ Inviter un responsable marché'})).toBeFocused();
 }
 expect(writes).toEqual([]);
 await page.setViewportSize({width:390,height:844});
 const userLink=page.getByRole('button',{name:'Responsable test',exact:true});
 await expect(userLink).toHaveClass('km-user-identity');
 const register=page.locator('.l5-identities');
 await expect(register).toHaveClass(/km-business-table/);
 await expect(register).toHaveCSS('display','block');
 await expect(register.locator('tbody tr').filter({has:userLink}).locator('td[data-label="Profil"]')).toBeVisible();
 expect(await register.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
 await userLink.focus();
 await page.keyboard.press('Enter');
 const dialog=page.locator('dialog[open]');
 await expect(dialog.getByRole('heading',{name:'Responsable test'})).toBeVisible();
 await expect(dialog.locator('iframe')).toHaveCount(0);
 await expect(dialog).toHaveClass(/km-central-users-dialog/);
 expect(await dialog.evaluate(el=>{const b=el.getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1&&b.top>=-1&&b.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1;})).toBe(true);
  await dialog.locator("summary").filter({hasText:"Gérer les affectations"}).click(); await expect(dialog.locator("details.km-user-context-action[open]")).toHaveCount(1);
 await dialog.getByLabel('Niveau',{exact:true}).selectOption('viewer');
 await dialog.getByRole('button',{name:'Enregistrer l’affectation'}).click();
 await expect(dialog.getByText('Affectation enregistrée et relue.')).toBeVisible();
 await expect(dialog.getByRole('list',{name:'Affectations actives'}).getByText('Comores · Lecture',{exact:true})).toBeVisible();
 expect(writes).toEqual([{body:{market_code:'KM',scope_role:'viewer'},actor,preparation:'user-v43'}]);
 expect(await page.evaluate(a=>localStorage.getItem('km-v43-central-management:'+a),actor)).toBeNull();
  await dialog.locator("summary").filter({hasText:"Modifier le profil"}).click(); await expect(dialog.locator("details.km-user-context-action[open]")).toHaveCount(1);
 await dialog.getByLabel('Nouveau profil',{exact:true}).selectOption('finance');
 page.once('dialog',d=>d.accept());
 await dialog.getByRole('button',{name:'Confirmer le changement de profil'}).click();
 await expect(dialog.getByText('Profil et affectations enregistrés et relus.')).toBeVisible();
 await expect(dialog.getByText('Profil : Finance',{exact:true})).toBeVisible();
 await expect(dialog.getByRole('list',{name:'Affectations actives'}).getByText('Aucune délégation de marché enregistrée pour ce profil.',{exact:true})).toBeVisible();
 expect(writes[1]).toEqual({body:{role:'finance'},actor,preparation:'user-v43'});
  await dialog.locator("summary").filter({hasText:"Réinitialiser le mot de passe"}).click(); await expect(dialog.locator("details.km-user-context-action[open]")).toHaveCount(1);
 await dialog.getByLabel('Nouveau mot de passe',{exact:true}).fill('TestSecret987');
 await dialog.getByLabel('Confirmer le mot de passe',{exact:true}).fill('TestSecret987');
 page.once('dialog',d=>d.accept());
 await dialog.getByRole('button',{name:'Réinitialiser le mot de passe'}).click();
 await expect(dialog.getByText('Mot de passe réinitialisé ; preuve serveur relue.')).toBeVisible();
 await expect(dialog.getByLabel('Nouveau mot de passe',{exact:true})).toHaveValue('');
 expect(writes[2]).toEqual({operation:'password',actor,preparation:'user-v43'});
  await dialog.locator("summary").filter({hasText:"Supprimer l’utilisateur"}).click(); await expect(dialog.locator("details.km-user-context-action[open]")).toHaveCount(1);
 await dialog.getByLabel('Saisir l’adresse e-mail du compte pour confirmer').fill('responsable@example.test');
 page.once('dialog',d=>d.accept());
 await dialog.getByRole('button',{name:'Supprimer définitivement'}).click();
 await expect(dialog.getByText('Utilisateur supprimé.')).toBeVisible();
 await expect(dialog.getByText('Utilisateur supprimé : accès coupé et coordonnées effacées.')).toBeVisible();
 expect(writes[3]).toEqual({operation:'anonymize',actor,preparation:'user-v43'});
 expect(await page.evaluate(a=>localStorage.getItem('km-v43-central-management:'+a),actor)).toBeNull();
 await dialog.getByRole('button',{name:'← Retour aux utilisateurs',exact:true}).click();
 await expect(page.locator('dialog[open]')).toHaveCount(0);
});


for(const width of [1440,390])test('Inviter un responsable : pays en cases, puis message prêt à envoyer '+width,async({page})=>{
 const origin='http://localhost:3917',actor='11111111-1111-4111-8111-111111111111',target='22222222-2222-4222-8222-222222222222',writes=[];let proof=null,created=null;
 await page.setViewportSize({width,height:900});await page.addInitScript(()=>{window.copied='';Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.copied=t;}}});});
 await page.route(origin+'/**',async r=>{const req=r.request(),u=new URL(req.url()),method=req.method();
  if(u.pathname.startsWith('/dashboards/v43/'))return r.fulfill({path:path.join(V43,u.pathname.slice('/dashboards/v43/'.length))});
  if(u.pathname.startsWith('/dashboards/canonical/assets/flags/'))return r.fulfill({path:path.join(V43,'..',u.pathname.slice('/dashboards/'.length))});
  if(u.pathname.endsWith('/session/capabilities'))return r.fulfill({json:caps});
  if(u.pathname==='/api/auth/me')return r.fulfill({json:{id:actor,role:'admin'}});
  if(u.pathname==='/api/admin/users/markets')return r.fulfill({json:req.headers()['x-recovery-user-operation']?{user_recovery:proof}:{markets:[{code:'CM',name:'Cameroun'},{code:'KM',name:'Comores'},{code:'CG',name:'Congo'},{code:'WM',name:'E2E-CASH Market 37fe6d'},{code:'YT',name:'Mayotte'}]}});
  if(u.pathname.endsWith('/central/team-matrix'))return r.fulfill({json:{authority:'dashboard_global_access_grants',markets:[]}});
  if(method==='POST'){const body=req.postDataJSON(),operation=u.pathname.endsWith('/resend-invitation')?'resend':'invite';writes.push({operation,body});
   proof={state:'COMMITTED',actor_id:actor,correlation_id:req.headers()['x-correlation-id'],operation,target_id:operation==='invite'?null:target,market_codes:operation==='invite'?body.market_codes:[],scope_role:operation==='invite'?'manager':null,user_id:target,invitation_sent:null};
   if(operation==='invite'){created={id:target,role:body.role,full_name:body.full_name,email:body.email,account_activation_required:true};return r.fulfill({status:201,json:{...created,invitation_sent:false,market_scopes:body.market_codes.map(c=>({market_code:c,scope_role:'manager'}))}});}
   return r.fulfill({json:{success:true,user_id:target,invitation_sent:false,activation_link:'https://komerce.test/activate-account.html#token=abc'}});}
  if(u.pathname==='/api/admin/users')return r.fulfill({json:{total:0,users:[]}});
  if(u.pathname==='/api/admin/users/'+target+'/market-scopes'){const active=[{market_code:'CG',scope_role:'manager'}];return r.fulfill({json:{user:created,active,history:active,activation_link_available:true}});}
  return r.fulfill({status:403});});
 await page.goto(origin+'/dashboards/v43/users/index.html');await page.getByRole('button',{name:'+ Inviter un responsable marché'}).click();
 const dialog=page.locator('dialog[open]');await expect(dialog.getByRole('checkbox')).toHaveCount(4);await expect(dialog).not.toContainText('E2E');
 await dialog.getByLabel('Nom complet',{exact:true}).fill('Marie Test');await dialog.getByLabel('Adresse e-mail',{exact:true}).fill('marie@example.test');
 await dialog.getByRole('button',{name:'Créer son accès'}).click();await expect(dialog).toContainText('Choisissez au moins un pays.');expect(writes).toEqual([]);
 await dialog.locator('.km-invite-grid label').filter({hasText:'Congo'}).click();
 expect(await dialog.evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1);if(process.env.KOMERCE_SHOT)await page.screenshot({path:process.env.KOMERCE_SHOT+width+'-1.png'});
 await dialog.getByRole('button',{name:'Créer son accès'}).click();await expect(dialog.getByRole('heading',{name:'L’accès de Marie Test est créé'})).toBeVisible();
 expect(writes).toEqual([{operation:'invite',body:{full_name:'Marie Test',email:'marie@example.test',role:'market_operator',market_codes:['CG'],invite:true}}]);
 await dialog.getByRole('button',{name:'Préparer le message à lui envoyer'}).click();await expect(dialog.getByLabel('Message à envoyer')).toHaveValue(/Bonjour Marie[\s\S]*Congo[\s\S]*#token=abc/);
 expect(await page.evaluate(()=>window.copied)).toContain('komerce.co/admin avec marie@example.test');if(process.env.KOMERCE_SHOT)await page.screenshot({path:process.env.KOMERCE_SHOT+width+'-2.png'});
 await dialog.getByRole('button',{name:'Inviter une autre personne'}).click();await expect(dialog.getByLabel('Nom complet',{exact:true})).toHaveValue('');
});

test('Communications embarquées : lien commande exact, sans écriture',async({page})=>{
 const reads=[];
 await mount(page,'communications',{...caps,destinations:[...caps.destinations,'orders']},reads);
 await page.route(ORIGIN+'/shell-test-communications',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><script>
 window.messages=[];
 addEventListener('message',e=>{
  if(e.origin!==location.origin||e.source!==document.querySelector('iframe').contentWindow)return;
  if(e.data.type==='km-v43-b5-ready')e.source.postMessage({type:'km-v43-b5-market',market:'KM'},location.origin);
  if(e.data.type==='km-v43-order-open')window.messages.push(e.data);
 });
 </script><iframe src="/dashboards/v43/communications/index.html"></iframe>`}));
 await page.goto(ORIGIN+'/shell-test-communications');
 const frame=page.frameLocator('iframe');
 const order=frame.getByRole('row').filter({hasText:'FAC-1'}).getByRole('button',{name:'Ouvrir la commande K000001',exact:true});
 await expect(order).toBeVisible();
 await order.focus();await order.press('Enter');
 await expect.poll(()=>page.evaluate(()=>window.messages)).toEqual([{type:'km-v43-order-open',reference:'K000001',orderMarket:'KM'}]);
});

test('Achats : registre lisible et filtrable, sans montant ni quantité inventés',async({page})=>{
 await mount(page,'purchase',{...caps,contextual:['purchase']});
 await page.route('**/api/purchasing',r=>r.fulfill({json:{purchase_orders:[
  {id:'6ad859ba-0000',order_ref:'CG-1',supplier_name:'Atelier <b>Baba</b>',status:'confirmed',qty:4,received_qty:1,supplier_total_price:'12.5',supplier_currency:'EUR',created_at:'2026-12-26T10:00:00Z'},
  {id:'2e99fae7-0000',supplier_name:'CJ',status:'notified',qty:null,supplier_total_price:null,created_at:null}]}}));
 await page.goto(ORIGIN+'/dashboards/v43/purchase/index.html');
 const rows=page.locator('tbody tr');await expect(rows).toHaveCount(2);
 await expect(rows.first()).toContainText('PO-6AD8');await expect(rows.first()).toContainText('Atelier <b>Baba</b>');await expect(rows.first()).toContainText('1 / 4 reçus');await expect(rows.first()).toContainText('12,50 EUR');
 await expect(rows.nth(1)).toContainText('Bon groupé');await expect(rows.nth(1)).toContainText('Non renseigné');
 await page.getByLabel('État').selectOption({label:'Envoyé'});await expect(rows).toHaveCount(1);await expect(rows).toContainText('PO-2E99');
 await page.getByLabel('Rechercher un bon de commande').fill('introuvable');await expect(page.getByText('Aucun bon ne correspond.')).toBeVisible();
});
