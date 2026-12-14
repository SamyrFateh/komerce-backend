/* Local V44 visual link census. Uses the caller's authenticated, network-guarded context.
 * No form submission, no business mutation, no identity reveal. Explicitly reports unvisited controls.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const BASE='http://127.0.0.1:3917';
const SELECTOR='a[href],button,summary,[role=tab],[role=link],[role=button],select';
const stable=s=>crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex').slice(0,20);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function classify(c){
 const a=c.attrs||{},label=c.label||'';
 if(c.disabled)return 'DISABLED';
 if(c.tag==='a'){
  let u;try{u=new URL(a.href,BASE);}catch{return 'UNVERIFIED_LINK';}
  if(u.origin!==BASE)return 'EXTERNAL_NOT_VISITED';
  if(/\/(?:logout|login|scan|identity|download|export|delete|confirm|payment|pay)(?:\/|[.?]|$)/i.test(u.pathname)||a.download!==undefined)return 'SENSITIVE_OR_ACTION_LINK';
  return /^(?:\/admin(?:\/|$)|\/admin-next(?:\/|$)|\/dashboards\/(?:canonical|v43|v44)\/|\/g8-remboursements\.html$)/.test(u.pathname)?'NAVIGATION':'UNVERIFIED_LINK';
 }
 if(c.tag==='summary')return 'NAVIGATION';
 if(c.tag==='select')return ['market','scope'].includes(a.id)||a['aria-label']==='Sélectionner le périmètre marché'?'MARKET_SELECTOR':'FORM_FIELD_NOT_CHANGED';
 if(c.inForm||a['data-w']!==undefined||a.type==='submit'||/déconnect|scanner|identité|confirmer|valider|enregistrer|supprimer|annuler la|payer|rembourser|créer|envoyer|prendre en charge|résoudre|reporter/i.test(label))return 'BUSINESS_ACTION_NOT_EXECUTED';
 // Counter tasks may initiate physical pickup; do not activate them in a read-only census.
 if(a['data-counter-order']!==undefined)return 'BUSINESS_ACTION_NOT_EXECUTED';
 if(['data-v44-history-reference','data-client-order-ref','data-ops-order-ref','data-finance-order-ref','data-b5-central-users','data-b5-market-open','data-b5-market-back','data-b5-market-tab'].some(k=>a[k]!==undefined))return 'NAVIGATION';
 if(a['data-do']==='view'||a['data-do']==='open'||a['data-do']==='v43-tab')return 'NAVIGATION';
 if(['back','next','previous','retry','communications','exact'].includes(a['data-record-command']))return 'NAVIGATION';
 if(['registry','taxonomy','product','status','market-tab','back','page','reset'].includes(a['data-catalog-read']))return 'NAVIGATION';
 if(['tab','run','source','history','population','item','action-item','back','page'].includes(a['data-sl']))return 'NAVIGATION';
 if(c.classes?.some(k=>['kmc-v13-nav-button','kmc-v7-family','v44-object-link'].includes(k)))return 'NAVIGATION';
 if(a['data-km-click']&&/^(?:changePage|kmOpenDomain|shippingStation)\('[a-z_-]+'\)$/.test(a['data-km-click']))return 'NAVIGATION';
 if(a['data-km-nav']!==undefined||a.role==='tab'||[
 'data-v44-mock-entry','data-v44-shipping-entry','data-v44-mobile-entry','data-hub-post-view','data-hub-task','data-v44-transport-view','data-v44-transport-filter','data-v44-customs-filter','data-v44-journey-ref','data-record-tab','data-record-ref','data-b4-open','data-record-po','data-catalog-tab','data-catalog-ref','data-catalog-queue-page','data-ops-phase','data-v43-signal','data-pilot-market','data-tab','data-open-cost-detail','data-cockpit-select-product','data-cockpit-view-all'
 ].some(k=>a[k]!==undefined))return 'NAVIGATION';
 if(c.navContext||/^(ouvrir|voir|consulter|détail|retour|suivant|précédent|historique|rechercher|afficher|plus|moins|liste|menu)\b/i.test(label))return 'UNVERIFIED_CONTROL';
 return 'OTHER_CONTROL_NOT_EXECUTED';
}
function inspectDom(selector){
 const vis=n=>!!n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden'&&getComputedStyle(n).display!=='none'&&!n.closest('[hidden],[aria-hidden="true"]');
 const controls=[...document.querySelectorAll(selector)].map((n,index)=>{
  if(!vis(n))return null;
  const attrs=Object.fromEntries([...n.attributes].filter(a=>a.name.startsWith('data-')||['href','id','type','role','download','aria-label','aria-current','aria-pressed','aria-selected'].includes(a.name)).map(a=>[a.name,a.value]));
  const tag=n.tagName.toLowerCase(),label=(n.getAttribute('aria-label')||n.innerText||n.textContent||'').trim().replace(/\s+/g,' ').slice(0,180);
  return {index,tag,label,attrs,classes:[...n.classList],disabled:!!n.disabled||n.getAttribute('aria-disabled')==='true',inForm:!!n.closest('form,[data-wform]')&&!n.closest('[data-wform="readJourney"]'),navContext:!!n.closest('nav,.tabs,[role=tablist]'),persistent:!!n.closest('[data-v44-post-sidebar]'),open:tag==='summary'?!!n.parentElement.open:undefined,options:tag==='select'?[...n.options].filter(o=>!o.disabled).map(o=>({value:o.value,label:o.text})):undefined,value:tag==='select'?n.value:undefined};
 }).filter(Boolean);
 const headings=[...document.querySelectorAll('h1,h2,h3,[role=heading]')].filter(vis).map(n=>n.textContent.trim().replace(/\s+/g,' ').slice(0,160)).slice(0,100);
 return {controls,headings,shellMarket:document.querySelector('[data-v44-post-sidebar]')?document.getElementById('market')?.value??null:null,unavailable:!!document.querySelector('[data-v43-denied],[data-v43-read-error],[data-v44-pending]'),ready:document.readyState==='complete'};
}
function controlIdentity(c){
 const attrs={...c.attrs};delete attrs['aria-current'];delete attrs['aria-pressed'];delete attrs['aria-selected'];
 if(attrs['data-record-ref'])delete attrs['data-b4-open'];
 // Dynamic counters are not an identity when an explicit native selector exists.
 const hasNative=Object.keys(attrs).some(k=>k.startsWith('data-')||['href','id'].includes(k));
 return stable([c.tag,attrs,hasNative?'':c.label]);
}
async function inspect(page){
 const docs=[];let inspectionFailed=false;
 for(const [index,frame] of page.frames().entries()){
  try{
   if(index&&!(await (await frame.frameElement()).isVisible()))continue;
   const d=await frame.evaluate(inspectDom,SELECTOR);
   const url=frame.url(),key=index+'|'+url;
   const seen=new Map();
   for(const c of d.controls){
    c.key=controlIdentity(c);c.ordinal=seen.get(c.key)||0;seen.set(c.key,c.ordinal+1);
    c.frame=key;c.kind=classify(c);
   }
   docs.push({frame,key,url,...d});
  }catch{inspectionFailed=true;}
 }
 const signature=stable(docs.map(d=>[d.key,d.headings,d.shellMarket,d.unavailable,d.controls.map(c=>[c.key,c.ordinal,c.disabled,c.open,c.value,c.attrs['aria-current'],c.attrs['aria-pressed'],c.attrs['aria-selected']])]));
 return {docs,signature,controls:docs.flatMap(d=>d.controls),unavailable:inspectionFailed||!docs.length||docs.some(d=>d.unavailable)||!page.url().startsWith(BASE+'/')||new URL(page.url()).pathname.includes('login')};
}
function withinMarket(c,market){
 if(!market)return true;
 const a=c.attrs||{};
 if(a['data-pilot-market']!==undefined&&a['data-pilot-market']!==market)return false;
 for(const k of ['data-market','data-market-code','data-b5-market-open','data-shipping-market','data-order-market'])if(a[k]&&a[k]!==market)return false;
 if(c.tag==='a'){
  try{
   const u=new URL(a.href,BASE),h=new URLSearchParams(u.hash.slice(1));
   for(const v of [u.searchParams.get('market'),u.searchParams.get('market_code'),h.get('market'),h.get('shippingMarket')])if(v&&v!==market)return false;
  }catch{return false;}
 }
 return true;
}
function marketDrift(snapshot,market){
 return !!market&&(snapshot.docs||[]).some(d=>d.shellMarket!==null&&d.shellMarket!==undefined&&d.shellMarket!==market);
}
function edgeList(snapshot,market=null){
 if(marketDrift(snapshot,market))return [];
 const out=[];
 for(const c of snapshot.controls){
  if(c.kind==='MARKET_SELECTOR'){
   for(const option of c.options||[])if(option.value&&option.value!==c.value&&(!market||option.value===market))out.push({...c,option:option.value,label:c.label+' · '+option.label,kind:'NAVIGATION'});
  }else if(c.kind==='NAVIGATION'&&withinMarket(c,market)){
   // Click even an active tab once, and distinguish an attested already-open view.
   out.push(c);
  }
 }
 return out.sort((a,b)=>Number(b.persistent)-Number(a.persistent)||Number(a.tag==='summary')-Number(b.tag==='summary'));
}
async function apply(page,edge){
 const s=await inspect(page);
 const c=s.controls.find(n=>n.frame===edge.frame&&n.key===edge.key&&n.ordinal===edge.ordinal);
 if(!c||c.disabled)throw Error('CONTROL_NOT_REFOUND');
 const d=s.docs.find(n=>n.key===c.frame);
 const loc=d.frame.locator(SELECTOR).nth(c.index);
 if(edge.option!==undefined){await loc.selectOption(edge.option,{timeout:5000});return page;}
 const before=new Set(page.context().pages());
 await loc.click({timeout:5000});
 await page.waitForTimeout(500);
 const popup=page.context().pages().find(p=>!before.has(p));
 if(popup){await popup.waitForLoadState('domcontentloaded',{timeout:10000});return popup;}
 return page;
}
async function settle(page,pause){
 await page.waitForLoadState('domcontentloaded',{timeout:10000}).catch(()=>{});
 await page.waitForTimeout(pause);
 let last=null;
 for(let i=0;i<5;i++){
  const s=await inspect(page);if(last===s.signature)return s;
  last=s.signature;await page.waitForTimeout(350);
 }
 return inspect(page);
}
function reportHtml(report,dir){
 const rows=report.rows.filter(r=>r.linkCensus);
 const states=rows.filter(r=>r.kind==='SCREEN');
 const edges=rows.filter(r=>r.kind==='LINK');
 const stateMap=new Map(states.map(r=>[r.actor+'|'+r.state,r]));
 const picture=r=>(r?.views||[]).map(v=>'<a href="'+esc(v.capture)+'"><img loading="lazy" src="'+esc(v.capture)+'" alt="'+esc(v.width)+' px"><span>'+esc(v.width)+' px</span></a>').join('');
 const screenshots=states.map(r=>'<article data-filter="'+esc([r.actor,r.label,r.verdict].join(' '))+'"><h3>'+esc(r.actor+' · '+r.label)+'</h3><p>'+esc(r.verdict+' · '+r.state)+'</p><div class="shots">'+picture(r)+'</div><details><summary>Contrôles visibles ('+(r.inventory||[]).length+')</summary><ul>'+ (r.inventory||[]).map(c=>'<li>'+esc(c.kind+' · '+c.label)+'</li>').join('')+'</ul></details></article>').join('');
 const links=edges.map(r=>{const target=stateMap.get(r.actor+'|'+r.to);return '<tr data-filter="'+esc([r.actor,r.label,r.verdict].join(' '))+'"><td>'+esc(r.actor)+'</td><td>'+esc(r.sourceLabel)+'</td><td>'+esc(r.label)+'</td><td>'+esc(r.verdict)+' '+esc(r.reason||'')+'</td><td>'+esc(target?.label||'')+'</td><td>'+(target?.views?.[0]?'<a href="'+esc(target.views[0].capture)+'">Capture</a>':r.failureCapture?'<a href="'+esc(r.failureCapture)+'">Échec</a>':'—')+'</td></tr>';}).join('');
 const gaps=(report.gaps||[]).map(g=>'<li>'+esc([g.actor||g.role||'',g.reason,g.count??'',g.queuedStates??''].join(' '))+'</li>').join('');
 const html='<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce V44 — revue des raccordements</title><style>body{font:15px system-ui;margin:24px;color:#21374a;background:#f5f7fa}h1,h2{color:#133b49}input{width:min(90%,560px);padding:10px}article{padding:14px;background:white;border:1px solid #d5dfe6;margin:12px 0;border-radius:8px}.shots{display:flex;flex-wrap:wrap;gap:12px}.shots a{display:grid;max-width:31%;min-width:140px;gap:5px}.shots img{max-width:100%;max-height:450px;object-fit:contain;object-position:top;border:1px solid #ccd7e0}table{background:white;border-collapse:collapse;width:100%}td,th{padding:8px;text-align:left;border-bottom:1px solid #e0e7eb;overflow-wrap:anywhere}a{color:#096b62}small{color:#607080}[hidden]{display:none!important}</style><h1>V44 — galerie des écrans et raccordements</h1><p>Commit '+esc(report.sha)+' · '+states.length+' états capturés · '+edges.length+' liens examinés. Une ouverture constatée ne vaut pas validation visuelle ni validation du geste métier.</p><p><a href="report.json">Rapport JSON et lacunes</a></p><label>Filtrer par profil, écran, lien ou verdict <input id="q" type="search"></label><h2>Couverture et lacunes</h2><ul>'+gaps+'</ul><h2>Raccordements</h2><table><thead><tr><th>Profil</th><th>Origine</th><th>Lien</th><th>Verdict</th><th>Destination</th><th>Preuve</th></tr></thead><tbody>'+links+'</tbody></table><h2>Galerie des états</h2>'+screenshots+'<script>document.getElementById("q").addEventListener("input",e=>{const q=e.target.value.toLowerCase();document.querySelectorAll("[data-filter]").forEach(n=>n.hidden=!n.dataset.filter.toLowerCase().includes(q))})</script></html>';
 fs.writeFileSync(path.join(dir,'index.html'),html);
}
async function runActor({page,tag,role,report,dir,sizes,screenPause,save,blocked,errors,http,market=null,entryPath='/admin'}){
 const context=page.context(),root=page;
 const states=new Map(),queue=[],seenEdges=new Set(),visitedMenu=new Map();let currentPage=root;
 const start={blocked:blocked.length,errors:errors.length,http:http.length};
 const limit=1000;let attempted=0;
 const flush=()=>{save();reportHtml(report,dir);};
 async function register(p,s,trail,label){
  if(states.has(s.signature))return states.get(s.signature);
  const state=s.signature;
  const drift=marketDrift(s,market);
  const row={linkCensus:true,kind:'SCREEN',actor:tag,role,key:state,state,label:label||s.docs.flatMap(d=>d.headings).slice(0,3).join(' · ')||'Accueil',verdict:s.unavailable||drift?'FAIL':'CAPTURED_NOT_VISUALLY_REVIEWED',...(drift?{reason:'SHELL_MARKET_DRIFT'}:{}),views:[],inventory:s.controls.map(c=>({label:c.label,kind:c.kind,frame:c.frame,key:c.key,ordinal:c.ordinal}))};
  states.set(state,row);report.rows.push(row);
  for(const size of sizes){
   try{
    await p.setViewportSize(size);await p.waitForTimeout(screenPause);
    const file=tag+'-'+state+'-'+size.width+'.png';
    await p.screenshot({path:path.join(dir,file),fullPage:true,animations:'disabled',timeout:20000});row.views.push({width:size.width,capture:file});
   }catch{row.verdict='FAIL';row.reason='CAPTURE_FAILED';}
  }
  await p.setViewportSize(sizes[0]);await p.waitForTimeout(screenPause);
  const scope=s.controls.filter(c=>c.kind==='MARKET_SELECTOR').map(c=>[c.frame,c.value]);
  queue.push({state,trail,label:row.label,scope,edges:edgeList(s,market)});
  // Unknown links are explicit coverage gaps, not automatically clicked.
  for(const c of s.controls.filter(c=>['UNVERIFIED_LINK','UNVERIFIED_CONTROL','OTHER_CONTROL_NOT_EXECUTED','EXTERNAL_NOT_VISITED','SENSITIVE_OR_ACTION_LINK','DISABLED'].includes(c.kind))){
   report.rows.push({linkCensus:true,kind:'LINK',actor:tag,role,key:c.key,from:state,sourceLabel:row.label,label:c.label,verdict:c.kind,views:[]});
  }
  flush();return row;
 }
 async function replay(trail){
  for(const p of context.pages())if(p!==root)await p.close();
  await root.setViewportSize(sizes[0]);
  let response=await root.goto(entryPath);if(!response)response=await root.reload();if(response?.headers()['x-admin-generation']!=='v44-r0')throw Error('NOT_V44');
  await root.locator('#v44-r0-curtain').waitFor({state:'detached'});
  let p=root;if(marketDrift(await settle(p,screenPause),market))throw Error('SHELL_MARKET_DRIFT');
  for(const e of trail){p=await apply(p,e);if(marketDrift(await settle(p,screenPause),market))throw Error('SHELL_MARKET_DRIFT');}
  return p;
 }
 const initial=await settle(root,screenPause);await register(root,initial,[],'Accueil du profil');
 while(queue.length&&attempted<limit){
  const node=queue.shift();
  for(const edge of node.edges){
   const id=stable([node.state,edge.frame,edge.key,edge.ordinal,edge.option]);if(seenEdges.has(id))continue;
   if(attempted>=limit){report.gaps.push({actor:tag,reason:'LINK_CENSUS_LIMIT_REACHED',from:node.state,remaining:node.edges.length,queuedStates:queue.length});queue.length=0;break;}
   seenEdges.add(id);
   const menuKey=edge.persistent?stable([edge.key,edge.ordinal,edge.option,node.scope]):null;
   const previous=menuKey&&visitedMenu.get(menuKey);
   if(previous){report.rows.push({linkCensus:true,kind:'LINK',actor:tag,role,key:id,from:node.state,sourceLabel:node.label,label:edge.label,verdict:'SAME_PERSISTENT_MENU_LINK_ALREADY_VISITED',to:previous.to,proofEdge:previous.key,views:[]});continue;}
   attempted++;
   const row={linkCensus:true,kind:'LINK',actor:tag,role,key:id,from:node.state,sourceLabel:node.label,label:edge.label,verdict:'NOT_PROVEN',views:[]};report.rows.push(row);
   let p=root;
   const before={blocked:blocked.length,errors:errors.length,http:http.length};
   try{
    p=currentPage&&!currentPage.isClosed()&&((await inspect(currentPage)).signature===node.state)?currentPage:await replay(node.trail);
    const origin=await inspect(p);
    if(origin.signature!==node.state)throw Error('SOURCE_STATE_DRIFT');
    p=await apply(p,edge);currentPage=p;
    const next=await settle(p,screenPause);
    const target=await register(p,next,[...node.trail,edge],next.docs.flatMap(d=>d.headings).slice(0,3).join(' · ')||edge.label);
    row.to=target.state;
    const alreadyActive=edge.attrs['aria-current']==='page'||edge.attrs['aria-current']==='true'||edge.attrs['aria-pressed']==='true'||edge.attrs['aria-selected']==='true';
    row.verdict=next.unavailable||target.verdict==='FAIL'?'FAIL':next.signature===node.state?(alreadyActive?'ALREADY_OPEN_AFTER_CLICK':'NO_VISIBLE_CHANGE'):'OPENED';
    if(row.verdict==='NO_VISIBLE_CHANGE')row.reason='NO_DESTINATION_CHANGE_CONFIRMED';
    if(blocked.length>before.blocked||errors.length>before.errors||http.length>before.http){row.verdict='FAIL';row.reason='NETWORK_OR_RENDER_ERROR';}
    if(menuKey&&['OPENED','ALREADY_OPEN_AFTER_CLICK'].includes(row.verdict))visitedMenu.set(menuKey,{to:row.to,key:id});
   }catch(e){row.verdict='FAIL';row.reason=/^[A-Z_]+$/.test(e.message)?e.message:'NAVIGATION_FAILED';try{const file=tag+'-link-'+id+'-failure.png';await p.screenshot({path:path.join(dir,file),fullPage:true,animations:'disabled',timeout:5000});row.failureCapture=file;}catch{}}
   console.log('['+row.verdict+'] '+tag+' LINK '+edge.label);flush();
  }
 }
 if(queue.length)report.gaps.push({actor:tag,reason:'LINK_CENSUS_LIMIT_REACHED',queuedStates:queue.length});
 if(blocked.length>start.blocked||errors.length>start.errors||http.length>start.http)report.gaps.push({actor:tag,reason:'LINK_CENSUS_NETWORK_OR_RENDER_ERROR'});
 // Exercise the real mobile menu independently, not only its desktop counterpart.
 async function mobileHome(){
  for(const p of context.pages())if(p!==root)await p.close();
  await root.setViewportSize(sizes.at(-1));
  const response=await root.goto('/admin');
  if(response?.headers()['x-admin-generation']!=='v44-r0')throw Error('NOT_V44');
  await root.locator('#v44-r0-curtain').waitFor({state:'detached'});
  await settle(root,screenPause);
 }
 async function mobileMenu(){
  const menu=root.locator('#km-mobile-menu');
  await root.locator('.km-mobile-bar button').filter({hasText:'Menu'}).click();
  await menu.waitFor({state:'visible'});
  for(const detail of await menu.locator('details').all())if(!await detail.evaluate(n=>n.open))await detail.locator(':scope > summary').click();
  return menu;
 }
 if(sizes.some(s=>s.width<=390))try{
  await mobileHome();const menu=await mobileMenu();
  const links=await menu.locator('button').evaluateAll(ns=>ns.filter(n=>!!n.getClientRects().length&&n.textContent.trim()!=='Fermer').map(n=>({label:n.textContent.trim(),id:n.dataset.v44MobileEntry||null,disabled:n.disabled})));
  const menuState='mobile-menu';
  const file=tag+'-mobile-menu.png';
  await root.screenshot({path:path.join(dir,file),fullPage:true,animations:'disabled',timeout:15000});
  report.rows.push({linkCensus:true,kind:'SCREEN',actor:tag,role,state:menuState,key:menuState,label:'Menu mobile déployé',verdict:'CAPTURED_NOT_VISUALLY_REVIEWED',views:[{width:sizes.at(-1).width,capture:file}],inventory:links.map(l=>({label:l.label,kind:l.disabled?'DISABLED':'NAVIGATION'}))});
  const expected=await root.locator('[data-v44-mock-entry]').evaluateAll(ns=>ns.map(n=>[n.dataset.v44MockEntry,n.textContent.trim(),n.disabled]));
  const actual=links.filter(l=>l.id).map(l=>[l.id,l.label,l.disabled]);
  if(JSON.stringify(expected)!==JSON.stringify(actual))report.gaps.push({actor:tag,reason:'MOBILE_MENU_PARITY_DRIFT'});
  for(const l of links){
   const id=stable(['mobile',l.id,l.label]);
   const row={linkCensus:true,kind:'LINK',actor:tag,role,key:id,from:menuState,sourceLabel:'Menu mobile',label:l.label,verdict:l.disabled?'DISABLED':'NOT_PROVEN',views:[]};report.rows.push(row);
   if(l.disabled)continue;
   try{
    await mobileHome();const opened=await mobileMenu();const before={blocked:blocked.length,errors:errors.length,http:http.length};
    const control=l.id?opened.locator('[data-v44-mobile-entry]').filter({hasText:l.label}):opened.getByRole('button',{name:l.label,exact:true});
    if(await control.count()!==1)throw Error('MOBILE_LINK_AMBIGUOUS');
    await control.click();await settle(root,screenPause);
    const snap=await inspect(root);const state='mobile-'+id;const capture=tag+'-'+state+'.png';
    await root.screenshot({path:path.join(dir,capture),fullPage:true,animations:'disabled',timeout:15000});
    let confirmed=false;
    if(l.id){
     confirmed=await root.locator('[data-v44-mock-entry]').evaluateAll((ns,key)=>ns.some(n=>n.dataset.v44MockEntry===key&&n.getAttribute('aria-current')==='page'),l.id);
     if(l.id==='economy'&&new URL(root.url()).pathname==='/admin/workspaces/pricing')confirmed=true;
    }else{
     confirmed=await root.locator('[data-v44-post-sidebar] button').evaluateAll((ns,label)=>ns.some(n=>n.textContent.trim()===label&&n.getAttribute('aria-current')==='page'),l.label);
    }
    const ok=confirmed&&!snap.unavailable&&blocked.length===before.blocked&&errors.length===before.errors&&http.length===before.http;
    row.to=state;row.verdict=ok?'OPENED':'FAIL';if(!ok)row.reason='MOBILE_DESTINATION_NOT_CONFIRMED';
    report.rows.push({linkCensus:true,kind:'SCREEN',actor:tag,role,state,key:state,label:'Mobile · '+l.label,verdict:ok?'CAPTURED_NOT_VISUALLY_REVIEWED':'FAIL',views:[{width:sizes.at(-1).width,capture}],inventory:snap.controls.map(c=>({kind:c.kind,label:c.label}))});
   }catch(e){row.verdict='FAIL';row.reason=/^[A-Z_]+$/.test(e.message)?e.message:'MOBILE_NAVIGATION_FAILED';}
   flush();
  }
 }catch(e){report.gaps.push({actor:tag,reason:'MOBILE_LINK_CENSUS_FAILED'});}
 const actorRows=report.rows.filter(r=>r.actor===tag&&r.linkCensus&&r.kind==='LINK');
 const unresolved=actorRows.filter(r=>!['OPENED','ALREADY_OPEN_AFTER_CLICK','SAME_PERSISTENT_MENU_LINK_ALREADY_VISITED','DISABLED','EXTERNAL_NOT_VISITED','SENSITIVE_OR_ACTION_LINK'].includes(r.verdict));
 if(unresolved.length)report.gaps.push({actor:tag,reason:'LINK_CENSUS_UNRESOLVED',count:unresolved.length});
 for(const p of context.pages())if(p!==root)await p.close();
 flush();
}
module.exports={runActor,reportHtml,classify,controlIdentity,edgeList,withinMarket,marketDrift};
