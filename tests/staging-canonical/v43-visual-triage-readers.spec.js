/**
 * @komerce-arch-lite
 * @role live-staging-v43-reader-proof
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Vérifier les projections réelles V43 du lot 2, en lecture seule, sans données personnelles dans le rapport.
 * @impact-areas dashboard, staging-only
 * @test-kind e2e @test-runner playwright @test-requires staging
 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { test, expect } = require('@playwright/test');
const ORIGIN = 'https://komerce-backend-production.up.railway.app';
const ROOT = path.resolve('test-results/staging-chromium/evidence/v43-readers');
test.use({ screenshot: 'off', trace: 'off', video: 'off' });
const NP = 'Non projeté';
const normalize = v => String(v ?? NP).replace(/\s+/g, ' ').trim();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const eligible = (session,cap) => (session.markets || []).filter(m => /^[A-Z]{2}$/.test(m.market_code) && (session.role === 'admin' && session.central === true || m.capabilities?.includes(cap))).map(m=>m.market_code);
const urlFor = (p) => new URL(p,ORIGIN);
const validScope = (payload, code) => code==='ALL' ? payload?.scope?.mode==='global' : payload?.scope?.mode==='market' && payload?.scope?.market?.code===code;

test('V43 lot 2 : données GET réellement reçues et affichées, sans mutation', async ({page},info) => {
  const role = info.project.name.replace(/-(mobile|desktop)$/,'');
  const expected = process.env.E2E_EXPECTED_DEPLOY_SHA;
  const evidence = { role, expected: expected || null, version: null, blockedWrites: 0, checks: {} };
  const save = () => { fs.mkdirSync(ROOT,{recursive:true}); fs.writeFileSync(path.join(ROOT,role+'.json'),JSON.stringify(evidence,null,2)); };
  const check = (id,pass,details={}) => { evidence.checks[id]={status:pass?'PASS':'FAIL',...details}; save(); if(!pass)throw Error('Écart de projection : '+id); };
  const skip = (id,reason) => { evidence.checks[id]={status:'NOT_APPLICABLE',reason}; save(); };
  await page.context().route('**/*',route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin!==ORIGIN)return route.abort();
    if(['GET','HEAD','OPTIONS'].includes(r.method()) || r.method()==='POST'&&u.pathname==='/api/auth/login')return route.continue();
    evidence.blockedWrites++; return route.abort();
  });
  const capture = async (endpoint,gesture,match=()=>true) => {
    const response = page.waitForResponse(r=>{const u=new URL(r.url());return u.origin===ORIGIN && u.pathname===endpoint && r.request().method()==='GET' && match(u);},{timeout:20000});
    const [r]=await Promise.all([response,gesture()]);
    if(!r.ok())throw Error('GET attendu refusé : '+endpoint+' ('+r.status()+')');
    return r.json();
  };
  const rows = selector => page.locator(selector).evaluateAll(trs=>trs.map(tr=>Array.from(tr.querySelectorAll('td'),td=>td.textContent.replace(/\s+/g,' ').trim())));
  const waitRows = async (selector,expectedRows,width,id) => {
    await expect.poll(async()=>same((await rows(selector)).map(r=>r.slice(0,width)),expectedRows),{message:'Projection des lignes : '+id,timeout:20000}).toBe(true);
  };
  try {
    const r=await page.request.get('/health/version');
    evidence.version=r.ok()?(await r.json()).commit:null;
    check('version',typeof expected==='string' && /^[a-f0-9]{40}$/i.test(expected) && evidence.version===expected);
    const prefix='E2E_'+role.toUpperCase()+'_';
    if(!process.env[prefix+'EMAIL']||!process.env[prefix+'PASSWORD'])throw Error('Identité de recette absente');
    await page.goto('/login.html?next=%2Fadmin',{waitUntil:'domcontentloaded'});
    await page.locator('#email').fill(process.env[prefix+'EMAIL']);
    await page.locator('#password').fill(process.env[prefix+'PASSWORD']);
    await page.locator('#btn-submit').click();
    await page.waitForURL(u=>u.pathname!=='/login.html',{timeout:20000});
    const sessionResponse=await page.request.get('/api/market-delegation/session/capabilities');
    check('session',sessionResponse.ok());
    const session=await sessionResponse.json();
    check('role',session.role===role);
    const central=session.role==='admin'&&session.central===true;
    const dest=session.destinations||[];
    const orderMarket=central?'ALL':eligible(session,'dashboard.market.read')[0];
    const clientMarket=central?'ALL':eligible(session,'client.read')[0];
    if(dest.includes('orders')&&orderMarket&&(central||role==='market_operator')){
      const ep='/api/admin/dashboard/orders'+(orderMarket==='ALL'?'':'/market/'+orderMarket);
      const data=await capture(ep,()=>page.goto('/dashboards/v43/orders/index.html',{waitUntil:'domcontentloaded'}));
      check('orders_scope',validScope(data,orderMarket)&&Array.isArray(data.priority_orders));
      const expectedRows=data.priority_orders.map(o=>[o.reference,o.market_code??(orderMarket==='ALL'?null:orderMarket),o.status].map(normalize));
      await page.locator('[data-record-results]').waitFor();
      await waitRows('[data-record-results] tbody tr',expectedRows,3,'orders');
      check('orders_population',true,{scope:orderMarket,displayed:expectedRows.length,kind:'PRIORITY_QUEUE_NOT_EXHAUSTIVE'});
      check('orders_partial_label',await page.getByText('Liste complète non projetée.',{exact:false}).count()===1);
      check('orders_g01_hidden',await page.getByRole('button',{name:'Ouvrir la recette checkout'}).count()===0);
      for(const tab of ['Bloquées','Paiement en attente','Historique']){
        await page.getByRole('button',{name:tab,exact:true}).click();
        await page.locator('[data-record-results] [data-projection="non-projete"]').waitFor();
        check('orders_'+tab,await page.locator('[data-record-results] tbody tr').count()===0);
      }
    }else skip('orders_population','destination/capacité absente');
    if(dest.includes('clients')&&clientMarket&&(central||role==='market_operator')){
      const ep='/api/admin/entities/clients'+(clientMarket==='ALL'?'':'/market/'+clientMarket);
      const data=await capture(ep,()=>page.goto('/dashboards/v43/clients/index.html',{waitUntil:'domcontentloaded'}),u=>u.searchParams.get('page')==='1');
      check('clients_scope',validScope(data,clientMarket)&&Array.isArray(data.clients)&&data.simulation===null);
      await page.locator('[data-record-results]').waitFor();
      const expectedRows=data.clients.map(c=>[c.name,null,c.last_order_at].map(normalize));
      await waitRows('[data-record-results] tbody tr',expectedRows,3,'clients');
      check('clients_population',data.clients.every(c=>Number.isSafeInteger(c.orders_total)&&c.orders_total>0),{scope:clientMarket,displayed:expectedRows.length,total:data.pagination?.total??null,kind:'ORDERS_BACKED_INDEX'});
      // L'index ne projette pas le rôle du compte. Aucun nom, téléphone ou rôle supposé dans la preuve.
      evidence.checks.clients_exclusion_internal_accounts={status:'NOT_PROVEN',reason:'Rôle du compte absent du contrat de projection ; ne pas déduire le rôle du nom.'}; save();
    }else skip('clients_population','destination/capacité absente');
    if(dest.includes('action')&&(central||role==='market_operator')){
      const code=eligible(session,'dashboard.market.read')[0];
      if(code){
        const ep='/api/admin/action-center/market/'+code;
        const data=await capture(ep,()=>page.goto('/dashboards/v43/action/index.html',{waitUntil:'domcontentloaded'}),u=>!u.searchParams.has('status'));
        check('alerts_scope',data.scope?.market?.code===code&&Array.isArray(data.signals));
        const refs=data.signals.filter(s=>s.status!=='resolved').map(s=>normalize(s.signal_ref));
        await page.locator('#main .v4-queue').waitFor();
        await expect.poll(async()=>{const actual=await rows('#main .v4-queue tbody tr');return same(actual.filter(r=>r.length>1).map(r=>r[0]),refs);},{message:'File des alertes réelles'}).toBe(true);
        check('alerts_population',true,{market:code,displayed:refs.length,total:data.pagination?.total??null});
        if(central){
          for(const tab of ['Déléguées','En retard']){
            await page.getByRole('button',{name:tab,exact:true}).click();
            await page.locator('#main [data-projection="non-projete"]').waitFor();
            check('alerts_'+tab,await page.locator('#main [data-v43-signal]').count()===0);
          }
        }
      }else skip('alerts_population','aucun marché autorisé');
    }else skip('alerts_population','destination ou profil superviseur absent');
    if(dest.includes('sourcing')&&['admin','sourcing'].includes(role)){
      const ep='/api/admin/workspaces/sourcing/import-cockpit';
      await capture(ep,()=>page.goto('/dashboards/v43/sourcing/index.html',{waitUntil:'domcontentloaded'}));
      const data=await capture(ep,async()=>{await page.locator('[data-sl="tab"][data-ref="sources"]').click();},u=>!u.searchParams.has('run'));
      check('sources_registry',Array.isArray(data.source_controls));
      const valid=data.source_controls.filter(s=>typeof s.source_ref==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(s.source_ref));
      const expectedRefs=valid.map(s=>s.source_ref).sort();
      await expect.poll(async()=>same((await page.locator('.sl-source [data-sl="source"]').evaluateAll(es=>es.map(e=>e.dataset.ref))).sort(),expectedRefs),{message:'Registre des sources réelles'}).toBe(true);
      // Compare also the actual connection label of each source, not a count computed only from the API.
      const expectedConnections=valid.map(s=>({ref:s.source_ref,label:s.state==='manual'?'Non applicable':s.connection?.verified===true?'Vérifiée':s.connection?.verified===false?'À vérifier':NP})).sort((a,b)=>a.ref.localeCompare(b.ref));
      await expect.poll(async()=>{
        const actual=await page.locator('.sl-source').evaluateAll(cards=>cards.map(card=>({
          ref:card.querySelector('[data-sl="source"]')?.dataset.ref,
          labels:Array.from(card.querySelectorAll('dt,dd,div,span'),n=>n.textContent.trim())
        })));
        return actual.length===expectedConnections.length && expectedConnections.every(s=>actual.some(row=>row.ref===s.ref&&row.labels.includes(s.label)));
      },{message:'État de connexion par source'}).toBe(true);
      check('sources_population',true,{displayed:expectedRefs.length,registry:data.source_controls.length,independentSelectedRun:true,verified:valid.filter(s=>s.connection?.verified===true).length});
    }else skip('sources_population','destination/capacité absente');
    check('no_business_write',evidence.blockedWrites===0);
    const final=await page.request.get('/health/version');
    check('version_final',final.ok()&&(await final.json()).commit===expected);
  }finally{save();}
});
