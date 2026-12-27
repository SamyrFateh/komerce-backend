/** @komerce-arch-lite
 * @role c04-chromium-autopilot
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Chromium Ultimate Certification runner on the local P16 base: native logins, real screens, three circuits per market, independent read-only PostgreSQL proof, resumable hash-chained journal and one matrix. A step that was not played can never be PASS; human validation of the partner guide is never written here.
 * @db-read users, orders
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),net=require('node:net');
const M=require('./model.cjs'),O=require('./oracles.cjs'),P=require('./prepare.cjs'),S=require('./server.cjs'),gestures=require('./gestes.cjs');
const {need,err}=M,{BASE}=S;
const CIRCUIT_LABEL={IMPORT:'Import Hub',LOCAL:'Stock local',MIXED:'Mixte'},VERDICTS=['PASS','FAIL','BLOCKED','NOT_PROVEN'];
/** Rôles du mandat face aux rôles réels de KOMERCE : aucun rôle inventé, aucun droit ajouté. */
const ROLES=[['direction','Admin centrale (et douane)'],['responsable','Responsable marché (et décision économique)'],['client','Client'],['relais','Agent relais (et SAV)'],['direction_hub','Directeur Hub'],['hub','Agent Hub'],['transitaire','Transitaire'],['sourcing','Sourcing'],['finance','Finance']];
const VIEWS=[{name:'ordinateur',width:1440,height:900,target:40},{name:'tablette',width:768,height:1024,target:40},{name:'mobile',width:390,height:844,target:44}];
const keyOf=(market,circuit)=>circuit==='IMPORT'?market:market+'~'+circuit;
/** Seule règle de réussite : geste Chromium observé, PostgreSQL relu, capture présente. */
function stepVerdict({oracle,http,capture,error}){
 const missing=[...(oracle?.missing||[])];let verdict=oracle?.verdict||'NOT_PROVEN';
 if(!http?.ok){missing.push('REPONSE_HTTP_NON_OBSERVEE');if(verdict==='PASS')verdict='NOT_PROVEN';}
 if(!capture){missing.push('CAPTURE_ABSENTE');if(verdict==='PASS')verdict='NOT_PROVEN';}
 if(error&&verdict==='NOT_PROVEN'){verdict='BLOCKED';missing.unshift(error);}
 return {verdict,missing};
}
function parse(argv){
 const v=k=>argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1],list=(k,all)=>{const x=v(k)?v(k).toUpperCase().split(','):all;need(x.every(y=>all.includes(y)),'CERT_OPTION_'+k.toUpperCase());return x;};
 return {markets:list('marches',['CM','CG','KM']),circuits:list('circuits',['LOCAL','IMPORT','MIXED']),fresh:argv.includes('--nouvelle'),cases:argv.some(x=>x==='--cas'||x.startsWith('--cas=')),only:v('cas')?.split(',')||null,readonly:argv.includes('--verifier'),campaign:v('campagne')||null};
}
/** Matrice marchés × circuits × étapes × rôles, recalculée depuis le journal. */
function matrix(state,markets=Object.keys(M.MARKETS)){
 const rows=[];for(const market of markets)for(const circuit of Object.keys(M.CIRCUITS))for(const s of M.journey(circuit)){
  const t=state.steps[keyOf(market,circuit)+'/'+s.id]?.tech;rows.push({market,circuit,step:s.id,title:s.title,role:s.role,screen:s.screen,verdict:t&&VERDICTS.includes(t.verdict)?t.verdict:'NOT_PROVEN',missing:t?t.missing:['ETAPE_NON_EXECUTEE'],proof:t||null});}
 return rows;
}
const checksOf=entries=>{const m=new Map();for(const e of entries)if(e.type==='CHECK')m.set([e.data.kind,e.data.market,e.data.role,e.data.view||''].join('/'),e.data);return [...m.values()];};
/** Le serveur P16 doit ranger les preuves fictives localement, sinon la qualification fournisseur partirait vers l'extérieur. */
function proofStore(env){try{const x=JSON.parse(fs.readFileSync(env.KOMERCE_C04_TRANSPORT_MARKER,'utf8'));try{process.kill(x.pid,0);return true;}catch(e){return e.code==='EPERM';}}catch{return false;}}
/** Verrou d'exécution : un port de boucle locale, rendu par le système même après un arrêt brutal ; deux pilotes ne peuvent pas jouer la même base. */
const lock=(port=3931)=>new Promise((ok,ko)=>{const x=net.createServer(c=>c.destroy());x.once('error',e=>ko(e.code==='EADDRINUSE'?err('CERT_DEJA_EN_COURS'):e));x.listen(port,'127.0.0.1',()=>ok(()=>new Promise(r=>x.close(r))));});
/** Le serveur P16 doit porter les correctifs que la certification exige ; sinon rien n'est créé, aucune campagne n'est ouverte. */
function assertRuntime(root){const f=path.join(root,'services','purchasing-completion-service.js');need(fs.existsSync(f)&&fs.readFileSync(f,'utf8').includes('evaluation.mixed'),'CERT_RUNTIME_P16_TROP_ANCIEN');}
/** Le rapport ne sort jamais avec un secret du coffre. */
function assertNoSecret(text,vault){for(const a of Object.values(vault))need(!a?.password||!text.includes(a.password),'CERT_SECRET_DANS_RAPPORT');return text;}

async function main(env=process.env,argv=process.argv.slice(2)){
 const opt=parse(argv);if(env.KOMERCE_CERT_VISIBLE!=='1')env.C04_HEADLESS='1';
 assertRuntime(path.resolve(env.KOMERCE_RECIPE_RUNTIME||''));
 const {cache,chrome,vault,cfg,chromium,gate,db,link,fp}=await S.connect(env);
 const home=path.join(cache,'chromium-certification-'+fp);fs.mkdirSync(home,{recursive:true});const unlock=await lock();
 let pool=null;const say=(...a)=>console.log(new Date().toTimeString().slice(0,8),...a);
 try{
  const health=await(await fetch(BASE+'/health/version',{redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>{throw err('CERT_SERVEUR_P16_ABSENT');})).json();
  let A=await S.actors(db,vault,cfg);need(A.admin,'CERT_ADMIN_ABSENT');
  // ---- campagne : reprise par défaut, nouvelle campagne seulement sur demande explicite
  const pointer=path.join(home,'active.json'),abc='ABCDEFGHJKLMNPQRSTUVWXYZ23456789',newId=()=>'X'+[...crypto.randomBytes(5)].map(b=>abc[b%abc.length]).join('');
  const campaign=opt.campaign||(!opt.fresh&&fs.existsSync(pointer)?JSON.parse(fs.readFileSync(pointer,'utf8')).campaign:newId());need(M.CAMPAIGN.test(campaign),'C04_CAMPAIGN_ID');
  if(opt.campaign)need(fs.existsSync(path.join(home,campaign,'journal.jsonl')),'C04_CAMPAGNE_INCONNUE');
  const dir=path.join(home,campaign),J=M.journal(dir,{campaign,db_fingerprint:fp,buyer_id:cfg.C04_BUYER_ID,hub_id:cfg.C04_HUB_ID,scope:'CHROMIUM_CERTIFICATION'});
  fs.writeFileSync(pointer+'.tmp',JSON.stringify({campaign}));fs.renameSync(pointer+'.tmp',pointer);
  J.append('RUN',{commit:String(health.commit||'').slice(0,12),pilot_sha256:M.sha(['autopilot.cjs','gestes.cjs','oracles.cjs','model.cjs'].map(f=>fs.readFileSync(path.join(__dirname,f),'utf8')).join('')).slice(0,16),markets:opt.markets,circuits:opt.circuits});
  say('campagne '+campaign+' — base '+fp+' — marchés '+opt.markets.join(', '));
  let current=null;const jsErrors=[];
  const st=()=>M.state(J.read());
  const makePool=()=>S.chromiumPool({A,vault,env,chromium,chrome,campaign:()=>campaign,watched:l=>[...M.STEPS,...M.CERT_STEPS].some(s=>s.http.test(l)),
   log:(t,d)=>J.append(t,{...d,screen_market:d.market,market:current?.key||d.market}),fail:(w,e)=>say('  refus',w,e.code,(e.detail||'').slice(0,160))});
  // ---- comptes manquants : route officielle, base locale seulement, mot de passe fourni par le coffre
  const admin=P.session(BASE,{...A.admin,password:vault[A.admin.email].password},r=>{if(r.method!=='GET')J.append('PREP_HTTP',r);});await admin.login();
  for(const [role,email] of [['finance',env.KOMERCE_CERT_FINANCE],['sourcing',env.KOMERCE_CERT_SOURCING]]){
   if(opt.readonly||!email||A.KM[role]||!vault[email]?.password)continue;need(/@(komerce\.test|recette\.komerce\.invalid)$/.test(email),'CERT_COMPTE_DOMAINE');
   try{await admin.call('POST','/api/admin/users',{full_name:'Recette '+role,email,password:vault[email].password,role});say('compte de recette créé : '+role);}catch(e){say('compte '+role+' non créé : '+(e.detail||e.code));}
  }
  A=await S.actors(db,vault,cfg);pool=makePool();
  const G=gestures({open:pool.open,fresh:pool.fresh,db,gate});
  const shot=async(market,role,name)=>{const x=pool.ctxs.get(market+'/'+role);if(!x||x.page.isClosed())return null;const d=path.join(dir,'captures');fs.mkdirSync(d,{recursive:true});const f=name+'-'+Date.now()+'.png';await x.page.screenshot({path:path.join(d,f)});return {file:'captures/'+f,sha256:M.sha(fs.readFileSync(path.join(d,f))),url:x.page.url().replace(BASE,'').replace(/[?&]token=[^&]*/g,'')};};
  const done=(kind,market,role,view='')=>checksOf(J.read()).some(c=>c.kind===kind&&c.market===market&&c.role===role&&(c.view||'')===view&&c.verdict==='PASS');
  const check=(d)=>{J.append('CHECK',d);say('  '+[d.kind,d.market,d.role,d.view].filter(Boolean).join(' ')+' : '+d.verdict+(d.detail&&d.verdict!=='PASS'?' — '+d.detail.slice(0,200):''));};

  // ---- 1. comptes et connexion native, puis isolement entre marchés
  const accounts=async m=>{for(const [role] of ROLES){if(done('CONNEXION',m,role))continue;const a=A[m][role];
    if(!a){check({kind:'CONNEXION',market:m,role,verdict:'BLOCKED',detail:'compte de recette absent'});continue;}
    try{const x=await pool.open(m,role,role==='client'?'/boutique/?market='+m:'/admin',true);await x.page.waitForTimeout(2500);const post=(await G.txt(x.page)).trim();check({kind:'CONNEXION',market:m,role,account:a.email,db_role:a.role||null,verdict:post.length>40?'PASS':'FAIL',detail:post.length>40?'':'poste vide',capture:await shot(m,role,'connexion-'+m+'-'+role)});}
    catch(e){check({kind:'CONNEXION',market:m,role,account:a.email,verdict:'FAIL',detail:(e.code||'')+' '+(e.detail||e.message||'').split('\n')[0]});}}};
  const isolation=async m=>{
   const reads={responsable:x=>['/api/markets/'+x+'/local-stock','/api/market-delegation/markets/'+x+'/catalog/exposure','/api/admin/dashboard/orders/market/'+x+'?view=records&queue=all&page=1&search='],relais:x=>['/api/admin/workspaces/operations/market/'+x]};
   // Transitaire et Hub sont des rôles centraux par doctrine : ils voient tous les flux, mais ni le stock local ni les prix d'un marché.
   for(const role of ['transitaire','hub']){if(!A[m][role]||done('ISOLEMENT',m,role))continue;
    try{const {page}=await pool.open(m,role,'/admin'),r=[];for(const o of Object.keys(M.MARKETS))for(const u of reads.responsable(o).slice(0,2))r.push([u,(await page.request.get(BASE+u)).status()]);const leak=r.filter(x=>x[1]<400),refused=r.filter(x=>x[1]===403||x[1]===404);
     check({kind:'ISOLEMENT',market:m,role,verdict:leak.length?'FAIL':refused.length===r.length?'PASS':'NOT_PROVEN',detail:leak.length?'lecture acceptée : '+leak.map(x=>x[0]).join(', '):'rôle central : stock local et prix des 3 marchés refusés ('+refused.length+'/'+r.length+')'});
    }catch(e){check({kind:'ISOLEMENT',market:m,role,verdict:'BLOCKED',detail:e.code||e.message.split('\n')[0]});}}
   for(const role of Object.keys(reads)){if(!A[m][role]||done('ISOLEMENT',m,role))continue;
    try{const {page}=await pool.open(m,role,'/admin');const get=async u=>(await page.request.get(BASE+u)).status(),own=[],foreign=[];
     for(const u of reads[role](m))own.push([u,await get(u)]);for(const o of Object.keys(M.MARKETS))if(o!==m&&!(A[m][role].markets||[]).includes(o))for(const u of reads[role](o))foreign.push([u,await get(u)]);
     const open=own.filter(x=>x[1]===200).map(x=>x[0].replace('/'+m,'/')),leak=foreign.filter(x=>x[1]<400),strict=foreign.filter(x=>[403,404].includes(x[1])&&open.includes(x[0].replace(/\/(KM|CM|CG)(?=\/|\?|$)/,'/')));
     check({kind:'ISOLEMENT',market:m,role,verdict:leak.length?'FAIL':strict.length?'PASS':'NOT_PROVEN',detail:leak.length?'lecture étrangère acceptée : '+leak.map(x=>x[0]).join(', '):strict.length?strict.length+' lectures étrangères refusées, mêmes lectures acceptées sur '+m:'aucune lecture témoin acceptée : '+own.map(x=>x.join(' → ')).join(', ')});
    }catch(e){check({kind:'ISOLEMENT',market:m,role,verdict:'BLOCKED',detail:e.code||e.message.split('\n')[0]});}}};
  // ---- 2. admission des produits (routes natives) : préparation, jamais comptée comme preuve d'écran
  const prepare=async(m,circuit)=>{for(const p of M.products(campaign,m,circuit)){const r=await P.prepareProduct({db,p,admin,pricers:null,gate}),lack=r.missing.filter(x=>!['PRIX_AUTORISE','EXPOSITION'].includes(x));J.append('PREPARED',{market:keyOf(m,circuit),slot:p.slot,ok:!lack.length,missing:lack,product_ref:r.facts?.product_ref});need(!lack.length,'CERT_PRODUIT_NON_ADMIS');}};
  // ---- 3. parcours métier
  const play=async(m,circuit)=>{const key=keyOf(m,circuit),products=M.products(campaign,m,circuit),imports=products.filter(p=>p.source==='IMPORT').length;current={key};
   say('— '+m+' · '+CIRCUIT_LABEL[circuit]);
   try{need(proofStore(env),'C04_STOCKAGE_PREUVES_LOCAL_INACTIF');await prepare(m,circuit);}catch(e){say('  préparation bloquée : '+(e.detail||e.code||e.message));J.append('TECH',{market:key,step:'PRICE_PUBLICATION',verdict:'BLOCKED',missing:[e.code||'ERREUR',String(e.detail||'').slice(0,200)],pg:{},http:{ok:false,count:0,last:[]},capture:null});return false;}
   for(const s of M.journey(circuit)){
    const read=()=>s.seq<1?O.admission(db,{campaign,market:m,stepId:s.id,circuit},gate):O.verify(db,{campaign,market:m,circuit,stepId:s.id,bound:st().bound[key]});
    const cur=st(),prev=cur.steps[key+'/'+s.id]?.tech,want={...s,min:s.min?imports:s.id==='PRICE_PUBLICATION'?products.length:1},http=()=>S.httpProof(st(),key,want),before=await read();
    if(prev?.verdict==='PASS'){if(before.verdict==='PASS'){say('  '+s.id+' : acquis, relu');continue;}
     J.append('TECH',{market:key,step:s.id,verdict:'BLOCKED',missing:['ACQUIS_DIVERGENT',...before.missing],pg:before.pg,http:http(),capture:prev.capture});say('  '+s.id+' : BLOCKED — acquis divergent',before.missing.join(','));return false;}
    let error=null;const t=Date.now(),who=A[m][s.role],ok=()=>before.verdict==='PASS'&&http().ok&&(s.id!=='SAV_ORACLE'||sav());
    const sav=()=>http().last.some(x=>x.reference===cur.bound[key]?.order_reference&&x.items===products.length);
    if(before.verdict==='FAIL'||before.verdict==='BLOCKED')error='ETAT_AMBIGU';
    else if(!ok())try{need(who,'COMPTE_ABSENT');await G.play(s.id,{campaign,market:m,circuit,products,relay:A[m].relais?.relais,relayId:A[m].relais?.relais_id,forwarderId:A[m].transitaire?.id,ref:cur.bound[key]?.order_reference,orderId:cur.bound[key]?.order_id});}catch(e){error=e.code||'GESTE_ECRAN';J.append('GESTE_ERREUR',{market:key,step:s.id,code:error,detail:String(e.detail||e.message||'').slice(0,900)});say('    '+error+' '+String(e.detail||e.message||'').split('\n').slice(0,3).join(' ').slice(0,420));}
    let after=before;for(let i=0;i<4;i++){after=await read();if(after.verdict!=='NOT_PROVEN')break;await new Promise(r=>setTimeout(r,1200));}
    if(s.id==='BUYER'&&after.verdict==='PASS'&&!cur.bound[key])J.append('BIND',{market:key,order_id:after.pg.order_id,order_reference:after.pg.order_reference});
    if(s.id==='SAV_ORACLE'&&after.verdict==='PASS'&&!sav())after={...after,verdict:'NOT_PROVEN',missing:['SAV_ARTICLES_ELIGIBLES']};
    const capture=await shot(m,s.role,[m,circuit,s.id].join('-')).catch(()=>null),h=http(),v=stepVerdict({oracle:after,http:h,capture,error});
    {const x=pool.ctxs.get(m+'/'+s.role);if(x&&!x.page.isClosed())await G.release(x.page).catch(()=>{});}
    J.append('TECH',{market:key,step:s.id,...v,circuit,role:s.role,account:who?.email||null,before:{verdict:before.verdict,order_status:before.pg?.order_status||null,missing:before.missing},pg:after.pg,http:h,capture,ms:Date.now()-t});
    say('  '+s.id+' : '+v.verdict+' ('+Math.round((Date.now()-t)/1000)+' s)'+(v.missing.length?' — '+v.missing.join(', '):''));
    if(v.verdict!=='PASS')return false;
   }
   return true;};
  // ---- 4. contrôle responsive en lecture seule, sur les commandes déjà créées
  const responsive=async m=>{for(const role of ['responsable','relais','client']){if(!A[m][role])continue;for(const view of VIEWS){if(done('RESPONSIVE',m,role,view.name))continue;
    try{const {page}=await pool.open(m,role,role==='client'?'/boutique/?market='+m:'/admin');const errors=[],on=e=>errors.push(String(e.message).slice(0,120));page.on('pageerror',on);
     await page.setViewportSize({width:view.width,height:view.height});await page.reload({waitUntil:'domcontentloaded'});await page.waitForTimeout(4000);const r={over:0,small:[],logo:false,text:0};
     for(const f of page.frames()){const x=await f.evaluate(t=>{const vis=e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&getComputedStyle(e).visibility!=='hidden'&&!!e.offsetParent;};
       // Zone réellement cliquable : le navigateur dit quel élément reçoit le clic aux bords de la cible, visuel plus petit ou non.
       const zone=(e,t)=>{e.scrollIntoView({block:'center'});const b=e.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;return [-t/2+1,0,t/2-1].every(d=>{const n=document.elementFromPoint(x,y+d);return n&&(n===e||e.contains(n));});};
       return {over:Math.max(0,document.documentElement.scrollWidth-innerWidth),logo:[...document.querySelectorAll('header *,nav *,[class*="logo"],[class*="brand"],[aria-label]')].some(e=>vis(e)&&/komerce/i.test((e.innerText||'')+(e.getAttribute('aria-label')||'')+(e.getAttribute('alt')||''))),text:(document.body?.innerText||'').trim().length,
        small:[...document.querySelectorAll('button,select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),summary')].filter(e=>vis(e)&&!e.disabled&&e.getBoundingClientRect().height<t-0.5&&!zone(e,t)).map(e=>(e.innerText||e.getAttribute('aria-label')||e.name||e.id||e.tagName).replace(/\s+/g,' ').trim().slice(0,40)+' '+Math.round(e.getBoundingClientRect().height)+'px')};},view.target).catch(()=>null);
      if(x){r.over=Math.max(r.over,x.over);r.logo||=x.logo;r.text+=x.text;r.small.push(...x.small);}}
     page.off('pageerror',on);const small=[...new Set(r.small)],bad=[r.over>1&&'débordement '+r.over+' px',errors.length&&'erreur JS : '+errors[0],!r.logo&&'logo absent',r.text<40&&'écran vide',small.length&&small.length+' cible(s) sous '+view.target+' px : '+small.slice(0,8).join(', ')].filter(Boolean);
     check({kind:'RESPONSIVE',market:m,role,view:view.name,verdict:bad.length?'FAIL':'PASS',detail:bad.join(' ; '),capture:await shot(m,role,'responsive-'+m+'-'+role+'-'+view.name)});
    }catch(e){check({kind:'RESPONSIVE',market:m,role,view:view.name,verdict:'BLOCKED',detail:e.code||e.message.split('\n')[0]});}}
    await pool.ctxs.get(m+'/'+role)?.page.setViewportSize({width:1440,height:900}).catch(()=>{});}};

  for(const m of opt.markets){current=null;say('=== '+m);await accounts(m);await isolation(m);}
  if(!opt.readonly)for(const m of opt.markets){let hub=true;for(const c of opt.circuits){
   // Deux commandes import ouvertes sur le même marché se mélangeraient au Hub : la seconde attend que la première aboutisse.
   const imported=c!=='LOCAL';if(imported&&!hub){say('— '+m+' · '+CIRCUIT_LABEL[c]+' : reporté, le circuit import précédent du marché est bloqué');continue;}
   const done=await play(m,c);if(imported)hub=done;}current=null;}
  if(!opt.cases)for(const m of opt.markets)await responsive(m);
  need(!link.lost,'CERT_CONNEXION_PG_PERDUE');
  // ---- 5. cas particuliers du quotidien, sur leurs propres produits et commandes
  if(opt.cases&&!opt.readonly)for(const m of opt.markets){const K=require('./cas.cjs'),mine=K.own(campaign,m);say('=== '+m+' · cas particuliers');
   try{for(const p of Object.values(mine))await P.prepareProduct({db,p,admin,pricers:null,gate});}catch(e){check({kind:'CAS PREPARATION',market:m,role:'direction',verdict:'BLOCKED',detail:e.detail||e.code||e.message});continue;}
   current={key:m+'~CAS'};await K({G,open:pool.open,fresh:pool.fresh,db,base:BASE}).run({campaign,market:m,circuit:'CAS',relay:A[m].relais?.relais,relayId:A[m].relais?.relais_id,forwarderId:A[m].transitaire?.id,clientId:A[m].client?.id},{record:check,shot,only:opt.only});}
  const out=report({dir,campaign,fp,health,entries:J.read(),vault});J.append('EXPORT',{dir:path.basename(out.dir)});
  say('rapport : '+out.file);say('métier : '+out.report.totals.business.PASS+'/'+out.report.totals.business.total+' étapes PASS — responsive : '+out.report.totals.responsive.PASS+'/'+out.report.totals.responsive.total);
  return out;
 }finally{await pool?.close();await db.end().catch(()=>{});await unlock();}
}
const RESERVES=['Admission sourcing des produits : jouée par les routes natives (préparation), pas par l’écran Sourcing.','CJ_NATIVE : aucun fournisseur externe réel, l’achat et le paiement fournisseur sont simulés.','Commande 360° guidée et menu universel : à qualifier après le merge du chantier GPT gpt/v44-partner-guide-permanent.','Rôle SAV dédié : inexistant dans KOMERCE, le SAV est tenu par l’agent relais.'];
function report({dir,campaign,fp,health,entries,vault}){
 const rows=matrix(M.state(entries)),checks=checksOf(entries),count=l=>({...Object.fromEntries(VERDICTS.map(v=>[v,l.filter(x=>x.verdict===v).length])),total:l.length});
 const resp=checks.filter(c=>c.kind==='RESPONSIVE'),access=checks.filter(c=>c.kind!=='RESPONSIVE'),blockers=[...rows.filter(r=>['FAIL','BLOCKED'].includes(r.verdict)).map(r=>r.market+' · '+CIRCUIT_LABEL[r.circuit]+' · '+r.title+' : '+r.verdict+' — '+r.missing.join(', ')),...checks.filter(c=>c.verdict!=='PASS').map(c=>[c.kind,c.market,c.role,c.view].filter(Boolean).join(' · ')+' : '+c.verdict+' — '+(c.detail||''))];
 const rep={schema:'KOMERCE_V44_CHROMIUM_CERTIFICATION_V1',at:new Date().toISOString(),campaign,environment:'LOCAL_P16_ONLY',db_fingerprint:fp,runtime_commit_declared:health.commit||null,external_effects:false,totals:{business:count(rows),access:count(access),responsive:count(resp)},matrix:rows,access,responsive:resp,blockers,not_proven:RESERVES,journal_entries:entries.length,journal_head:entries.at(-1).hash};
 rep.verdict=rows.every(r=>r.verdict==='PASS')&&checks.length&&checks.every(c=>c.verdict==='PASS')?'PASS':'NOT_PROVEN';
 const e=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])),cap=c=>c?.file?`<a href="../../${e(c.file)}">capture</a>`:'',cell=v=>`<td class="${v}">${v}</td>`,out=path.join(dir,'exports',new Date().toISOString().replace(/[:.]/g,'-'));fs.mkdirSync(out,{recursive:true});
 const cols=Object.keys(M.MARKETS).flatMap(m=>Object.keys(M.CIRCUITS).map(c=>[m,c])),ids=[...new Map(rows.map(r=>[r.step,r])).values()].sort((a,b)=>M.step(a.step).seq-M.step(b.step).seq);
 const grid=ids.map(s=>`<tr><td>${e(s.title)}</td><td>${e((ROLES.find(r=>r[0]===s.role)||[])[1]||s.role)}</td>${cols.map(([m,c])=>{const r=rows.find(x=>x.market===m&&x.circuit===c&&x.step===s.step);return r?cell(r.verdict):'<td>—</td>';}).join('')}</tr>`).join('');
 const html=`<!doctype html><html lang="fr"><meta charset="utf-8"><title>Certification Chromium ${campaign}</title><style>body{font:15px system-ui;margin:32px;color:#17242b}table{border-collapse:collapse;margin:12px 0 28px}td,th{border:1px solid #d5dde1;padding:6px 9px;text-align:left;vertical-align:top}.PASS{background:#e3f4e8}.FAIL{background:#fbdcd8}.BLOCKED{background:#fdebc8}.NOT_PROVEN{background:#eef1f3}</style><h1>Certification Chromium V44 — ${campaign}</h1><p>Base locale P16 ${fp}. Métier : ${rep.totals.business.PASS}/${rep.totals.business.total}. Accès et isolement : ${rep.totals.access.PASS}/${rep.totals.access.total}. Responsive : ${rep.totals.responsive.PASS}/${rep.totals.responsive.total}. Verdict global : <b>${rep.verdict}</b>.</p>
<h2>Certification métier</h2><table><tr><th>Étape</th><th>Rôle</th>${cols.map(([m,c])=>`<th>${m}<br>${CIRCUIT_LABEL[c]}</th>`).join('')}</tr>${grid}</table>
<h2>Accès et isolement</h2><table><tr><th>Contrôle</th><th>Marché</th><th>Rôle</th><th>Compte</th><th>Verdict</th><th>Détail</th><th>Preuve</th></tr>${access.map(c=>`<tr><td>${c.kind}</td><td>${c.market}</td><td>${e(c.role)}</td><td>${e(c.account)}</td>${cell(c.verdict)}<td>${e(c.detail)}</td><td>${cap(c.capture)}</td></tr>`).join('')}</table>
<h2>Certification responsive (lecture seule)</h2><table><tr><th>Marché</th><th>Rôle</th><th>Écran</th><th>Verdict</th><th>Détail</th><th>Preuve</th></tr>${resp.map(c=>`<tr><td>${c.market}</td><td>${e(c.role)}</td><td>${c.view}</td>${cell(c.verdict)}<td>${e(c.detail)}</td><td>${cap(c.capture)}</td></tr>`).join('')}</table>
<h2>Non prouvé</h2><ul>${RESERVES.map(x=>'<li>'+e(x)+'</li>').join('')}</ul>
<h2>Preuves par étape</h2><table><tr><th>Marché</th><th>Circuit</th><th>Étape</th><th>Compte</th><th>Commande</th><th>Avant → après</th><th>HTTP</th><th>Verdict</th><th>Manque</th><th>Capture</th></tr>${rows.filter(r=>r.proof).map(r=>`<tr><td>${r.market}</td><td>${CIRCUIT_LABEL[r.circuit]}</td><td>${e(r.title)}</td><td>${e(r.proof.account)}</td><td>${e(r.proof.pg?.order_reference)}</td><td>${e(r.proof.before?.order_status||'—')} → ${e(r.proof.pg?.order_status||'—')}</td><td>${e(r.proof.http?.count)}</td>${cell(r.verdict)}<td>${e(r.missing.join(', '))}</td><td>${cap(r.proof.capture)}</td></tr>`).join('')}</table></html>`;
 fs.writeFileSync(path.join(out,'certification.json'),assertNoSecret(JSON.stringify(rep,null,2),vault));fs.writeFileSync(path.join(out,'certification.html'),assertNoSecret(html,vault));fs.copyFileSync(path.join(dir,'journal.jsonl'),path.join(out,'journal.jsonl'));
 return {dir:out,file:path.join(out,'certification.html'),report:rep};
}
if(require.main===module)main().then(o=>process.exit(o.report.verdict==='PASS'?0:2)).catch(e=>{console.error('[CERTIFICATION] BLOQUÉE : '+(e.code||'')+' '+String(e.detail||e.message||'').split('\n')[0]);process.exit(1);});
module.exports={main,parse,assertRuntime,stepVerdict,matrix,checksOf,keyOf,lock,assertNoSecret,report,ROLES,VIEWS};
