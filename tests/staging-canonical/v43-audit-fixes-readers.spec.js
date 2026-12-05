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
const ROOT = path.resolve('test-results/staging-chromium/evidence/v43-audit-fixes-readers');
test.use({ screenshot: 'off', trace: 'off', video: 'off' });
const NP = 'Non projeté';
const normalize = v => String(v ?? NP).replace(/\s+/g, ' ').trim();
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const eligible = (session,cap) => (session.markets || []).filter(m => /^[A-Z]{2}$/.test(m.market_code) && (session.role === 'admin' && session.central === true || m.capabilities?.includes(cap))).map(m=>m.market_code);
const urlFor = (p) => new URL(p,ORIGIN);
const validScope = (payload, code) => code==='ALL' ? payload?.scope?.mode==='global' : payload?.scope?.mode==='market' && payload?.scope?.market?.code===code;

test('V43 corrections S1/C1/P1 : preuves indépendantes des populations réelles', async ({page},info) => {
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
      const ep='/api/admin/dashboard/orders/index'+(orderMarket==='ALL'?'':'/market/'+orderMarket);
      const oldEp='/api/admin/dashboard/orders'+(orderMarket==='ALL'?'':'/market/'+orderMarket);
      const old=await page.request.get(oldEp);
      check('orders_baseline_api',old.ok());
      const baseline=await old.json();
      const specs=[['Toutes','all'],['Bloquées','blocked'],['Paiement en attente','pending_payment'],['Historique','history']];
      for(const [label,tab] of specs){
        const gesture=tab==='all'?()=>page.goto('/dashboards/v43/orders/index.html',{waitUntil:'domcontentloaded'}):()=>page.getByRole('button',{name:label,exact:true}).click();
        const data=await capture(ep,gesture,u=>u.searchParams.get('tab')===tab&&u.searchParams.get('page')==='1');
        const p=data.pagination;
        check('orders_contract_'+tab,validScope(data,orderMarket)&&data.simulation===null&&data.query?.tab===tab&&data.data_quality?.scope_enforced===true&&Array.isArray(data.orders)&&Number.isSafeInteger(p?.total)&&p.total>=0&&p.page===1&&p.page_size>0&&p.total_pages===Math.ceil(p.total/p.page_size));
        if(tab==='all')check('orders_total_independent',Number.isSafeInteger(baseline.summary?.total_orders)&&p.total===baseline.summary.total_orders,{total:p.total,baseline:baseline.summary?.total_orders??null});
        if(tab==='pending_payment')check('orders_pending_independent',Number.isSafeInteger(baseline.work_queues?.pending_cash_total)&&p.total===baseline.work_queues.pending_cash_total);
        const expectedRows=data.orders.map(o=>[o.reference,o.market_code??(orderMarket==='ALL'?null:orderMarket),o.status,o.ordered_units].map(normalize));
        check('orders_page_complete_'+tab,expectedRows.length===Math.min(p.total,p.page_size));
        await page.locator('[data-record-results]').waitFor();
        await waitRows('[data-record-results] tbody tr',expectedRows,4,'orders '+tab);
        const actual=await rows('[data-record-results] tbody tr');
        check('orders_population_'+tab,actual.length===expectedRows.length,{displayed:actual.length,total:p.total});
        await expect(page.locator('#match-count')).toContainText('sur '+p.total);
        if(p.total_pages>1){
          const next=await capture(ep,()=>page.getByRole('button',{name:'Suivant',exact:true}).click(),u=>u.searchParams.get('tab')===tab&&u.searchParams.get('page')==='2');
          check('orders_page2_'+tab,validScope(next,orderMarket)&&next.simulation===null&&next.pagination?.page===2&&next.query?.tab===tab&&Array.isArray(next.orders)&&next.orders.length===Math.max(0,Math.min(next.pagination.page_size,next.pagination.total-next.pagination.page_size)));
          await waitRows('[data-record-results] tbody tr',next.orders.map(o=>[o.reference,o.market_code??(orderMarket==='ALL'?null:orderMarket),o.status,o.ordered_units].map(normalize)),4,'orders page 2 '+tab);
        }
      }
      check('orders_g01_hidden',await page.getByRole('button',{name:'Ouvrir la recette checkout'}).count()===0);
    }else skip('orders_population','destination/capacité absente');
    if(central&&dest.includes('pilot')&&eligible(session,'dashboard.market.read').length>1){
      const unified=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/dashboard/unified'&&new URL(r.url()).searchParams.get('period')==='30');
      const tower=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin/dashboard/control-tower');
      await page.goto('/dashboards/v43/pilot/index.html',{waitUntil:'domcontentloaded'});
      const [u,t]=await Promise.all([unified,tower]);
      check('pilot_central_read',u.ok()&&t.ok());
      const ud=await u.json(),td=await t.json();
      check('pilot_real',ud.data_quality?.filters?.simulation_scope===null&&td.data_quality?.filters?.simulation_scope===null&&ud.decision_clocks?.flow?.period===30);
      const values=(ud.kpis_global||[]).concat(...(ud.view_blocks||[]).map(b=>b.kpis_summary||[]));
      for(const [key,apiKey,items] of [['alerts','alertes_critiques',values],['blocked','cmds_bloquees',td.kpis||[]],['delays','retards_critiques',values]]){
        const k=items.find(v=>v.key===apiKey);
        check('pilot_server_'+key,k?.unit==='count'&&Number.isFinite(Number(k.value))&&k.value!=null);
        await expect(page.locator('[data-kpi="'+key+'"] .value')).toHaveText(String(k.value));
        check('pilot_display_'+key,true,{value:Number(k.value)});
      }
      const paid=values.find(v=>v.key==='ca_encaisse');
      if(paid?.unit==='EUR'&&paid.value!=null){
        const amount=new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(Number(paid.value))+' EUR';
        await expect(page.locator('[data-kpi="paid"] .value')).toHaveText(amount);
      }else await expect(page.locator('[data-kpi="paid"] .value')).toHaveText(NP);
      const result=values.find(v=>v.key==='economic_period_result');
      const month=result?.data_quality?.period_start,status=result?.data_quality?.status;
      check('pilot_closure_contract',typeof month==='string'&&typeof status==='string');
      const title=page.locator('section.panel').filter({has:page.getByRole('heading',{name:'Clôture mensuelle',exact:true})}).locator('.title');
      await expect(title).not.toHaveText(NP);
      check('pilot_closure_rendered',await title.count()===1,{status,month});
      await expect(page.getByRole('heading',{name:'Comparatif des marchés autorisés'})).toBeVisible();
    }else skip('pilot_central','autorité centrale ou plusieurs marchés absents');
    if(dest.includes('sourcing')&&['admin','sourcing'].includes(role)){
      const ep='/api/admin/workspaces/sourcing/import-cockpit';
      await capture(ep,()=>page.goto('/dashboards/v43/sourcing/index.html',{waitUntil:'domcontentloaded'}));
      const data=await capture(ep,async()=>{await page.locator('[data-sl="tab"][data-ref="sources"]').click();},u=>!u.searchParams.has('run'));
      check('sources_registry',Array.isArray(data.source_controls));
      // Aucun filtre front : l'oracle part du registre intégral.
      const registry=data.source_controls;
      check('source_refs_contract',registry.every(x=>typeof x.source_ref==='string'&&x.source_ref.length>0)&&new Set(registry.map(x=>x.source_ref)).size===registry.length);
      const expectedRefs=registry.map(x=>x.source_ref).sort();
      await expect(page.locator('.sl-source')).toHaveCount(registry.length);
      await expect.poll(async()=>same((await page.locator('.sl-source [data-sl="source"]').evaluateAll(es=>es.map(e=>e.dataset.ref))).sort(),expectedRefs),{message:'Registre intégral des sources réelles'}).toBe(true);
      const expectedConnections=registry.map(x=>({ref:x.source_ref,label:x.state==='manual'?'Non applicable':x.connection?.verified===true?'Vérifiée':x.connection?.verified===false?'À vérifier':NP})).sort((a,b)=>a.ref.localeCompare(b.ref));
      await expect.poll(async()=>{
        const actual=await page.locator('.sl-source').evaluateAll(cards=>cards.map(card=>({
          ref:card.querySelector('[data-sl="source"]')?.dataset.ref,
          label:Array.from(card.querySelectorAll('.sl-kv dt')).find(n=>n.textContent.trim()==='Connexion')?.nextElementSibling?.textContent.trim()
        })));
        return actual.length===expectedConnections.length && expectedConnections.every(x=>actual.some(row=>row.ref===x.ref&&row.label===x.label));
      },{message:'État de connexion par source'}).toBe(true);
      const displayed=await page.locator('.sl-source').count();
      check('sources_population',displayed===registry.length,{displayed,registry:registry.length,independentSelectedRun:true,verified:registry.filter(x=>x.connection?.verified===true).length});
      if(registry.length){
        const first=page.locator('.sl-source [data-sl="source"]').first();
        const ref=await first.getAttribute('data-ref');
        await first.click();
        await expect.poll(async()=>page.locator('.sl-kv dt').evaluateAll(es=>es.find(e=>e.textContent==='Référence')?.nextElementSibling?.textContent)).toBe(ref);
      }
    }else skip('sources_population','destination/capacité absente');
    check('no_business_write',evidence.blockedWrites===0);
    const final=await page.request.get('/health/version');
    check('version_final',final.ok()&&(await final.json()).commit===expected);
  }finally{save();}
});
