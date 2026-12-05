'use strict';
/** @e2e v43-b4-pixel.spec.js — mesures Chromium sur données de la référence gelée. */
const path=require('node:path');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const {test,expect}=require('@playwright/test');
const {compare}=require('./pixel-v42/diff');

const origin='http://komerce.test';
const files=path.join(__dirname,'../../public/dashboards/v43');
const reference=pathToFileURL(path.join(__dirname,'../../docs/recette/v43-r1/Komerce_V43_R1_centre_documents_notifications.html')).href;
const viewport={width:1440,height:900};
const scope={scope:{mode:'global',market:null}};
const caps={role:'admin',central:true,destinations:['catalog','sourcing','stock','orders','clients'],markets:[{market_code:'KM',capabilities:[]}]};
const cases=[
  {id:'catalog',view:'Registre produits',selector:'.cg-panel'},
  {id:'sourcing',view:'Sourcing Live',selector:'.sl-root'},
  {id:'stock',view:'Disponible',selector:'section.panel'},
  {id:'stock',view:'Invendus',selector:'section.panel'},
  {id:'orders',view:'Toutes',selector:'section.panel'},
  {id:'clients',view:'Comptes',selector:'section.panel'},
];

async function prepareReference(page,fixture){
  await page.goto(reference);
  return page.evaluate(({id:id0,view})=>{
      role='admin';
      market='ALL';
      tab=id0==='stock'?view:'';
      if(id0==='catalog')cg.filter='all';
      page=id0;
      render();
      const tableRows=()=>[...document.querySelectorAll('#main .table tbody tr')]
        .map(row=>[...row.cells].map(cell=>cell.innerText.trim()));
      if(id0==='catalog'){
        const status={editorial:'editorial_to_complete',family:'sourcing_category_review',approved:'catalog_approved',source:'source_to_normalize',watch:'sourcing_deferred',approval:'approval_pending'};
        return {catalog:{
          scope:{mode:'global_catalog_registry'},
          products:cgFixtures.map(p=>({candidate_ref:p.ref,product_ref:p.product,name:p.title||p.name,boutique_category_label:p.cat||null,boutique_subcategory_label:p.sub||null,work_status:status[p.status],requires_arbitration:cgWork(p)})),
          summary:{registry_total:cgFixtures.length,operator_arbitrations:cgFixtures.filter(cgWork).length},
          registry_page:{total:cgFixtures.length}
        }};
      }
      if(id0==='sourcing'){
        const run=slRuns.find(row=>row.ref===sl.run),c=slCounts(run),run_ref='KIR-000004';
        const [date,time]=run.date.split(' ');
        const started_at=date.split('/').reverse().join('-')+'T'+time+':00Z';
        return {sourcing:{source_controls:[],source_requests:[],lots:[{run_ref}],selected:{
          run_ref,provider:run.provider,source_ref:run.source,started_at,sourcing_status:run.status,
          action_items:run.items.filter(item=>item.action).map(item=>({supplier_product_id:item.ref,product_name:item.name,reason:item.reason})),
          accounting:{source_total:c.received,certified:c.ready,deferred:c.deferred,duplicates:0,rejected:c.discarded,catalogued:c.handoff,action_required:c.action}
        }}};
      }
      if(id0==='stock')return {stock:tableRows().map(([name,state])=>({name,commercial_exposure:state==='Disponible'?'LOCAL_ACTIVE':null})),
        unsold:tableRows().map(([product_name])=>({product_name,status:'available',channel:null}))};
      if(id0==='orders'){
        const statuses={'Disponible':'available','En transit':'in_transit','Remise effectuée':'collected','Bloquée':'blocked','Paiement en attente':'pending'};
        return {orders:tableRows().map(([reference,market_code,label])=>({reference,market_code,status:statuses[label]??null}))};
      }
      return {clients:tableRows().map(([name])=>({name}))};
  },fixture);
}

async function prepareApp(page,{id,view},data){
  await page.route(origin+'/**',async route=>{
    const url=new URL(route.request().url()),p=url.pathname;
    if(route.request().method()!=='GET')return route.fulfill({status:405});
    if(p==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:900px;border:0}</style><iframe src="/dashboards/v43/'+id+'/index.html"></iframe>'});
    if(p.startsWith('/dashboards/v43/'))return route.fulfill({path:path.join(files,p.slice('/dashboards/v43/'.length))});
    if(p==='/api/market-delegation/session/capabilities')return route.fulfill({json:caps});
    if(p==='/api/admin/workspaces/catalog'){
      if(url.searchParams.has('refinery_view'))return route.fulfill({json:{scope:{mode:'refinery_preparation'},refinery:{scope:'refinery_readonly_diagnostic',coverage:{},unprepared:[],recheck:[]},approval:[]}});
      return route.fulfill({json:data.catalog});
    }
    if(p==='/api/admin/workspaces/sourcing/import-cockpit')return route.fulfill({json:data.sourcing});
    if(p==='/api/markets/KM/local-stock')return route.fulfill({json:{market:{code:'KM'},stock:data.stock}});
    if(p==='/api/unsold')return route.fulfill({json:data.unsold});
    if(p==='/api/admin/dashboard/orders/index')return route.fulfill({json:{...scope,orders:data.orders,simulation:null,data_quality:{scope_enforced:true},query:{tab:'all',search:''},pagination:{page:1,page_size:25,total:data.orders.length,total_pages:Math.ceil(data.orders.length/25)}}});
    if(p==='/api/admin/entities/clients')return route.fulfill({json:{...scope,clients:data.clients,pagination:{total_pages:1}}});
    return route.fulfill({status:404});
  });
  await page.goto(origin+'/');
  const frame=page.frameLocator('iframe'),main=frame.locator('#main');
  const messages={catalog:'km-v43-catalog-market',stock:'km-v43-stock-market',orders:'km-v43-records-market',clients:'km-v43-records-market'};
  const send=()=>page.locator('iframe').evaluate((element,type)=>element.contentWindow.postMessage({type,market:'ALL'},location.origin),messages[id]);
  if(id==='catalog'){
    await expect(main).toHaveText('Périmètre en attente.');
    await send();
  }else if(messages[id]){
    await expect.poll(async()=>{await send();return main.locator('table').count();}).toBeGreaterThan(0);
  }
  if(id==='stock'&&view==='Invendus')await frame.getByRole('button',{name:'Invendus',exact:true}).click();
  await expect(frame.getByRole('heading',{name:view,exact:true})).toBeVisible();
  return frame;
}

for(const item of cases){
  test('B4 pixel '+item.id+' '+item.view,async({browser})=>{
    test.skip(!process.env.PIXEL_V43,'mesure des écarts sur la référence gelée');
    const before=await browser.newPage({viewport}),after=await browser.newPage({viewport});
    try{
      const data=await prepareReference(before,item);
      const frame=await prepareApp(after,item,data);
      await before.evaluate(()=>document.fonts.ready);
      await frame.locator('#main').evaluate(()=>document.fonts.ready);
      const key=item.id+'-'+item.view.toLowerCase().replace(/\W+/g,'-');
      const output=path.join(process.env.PIXEL_V43_B4_OUT||os.tmpdir(),'v43-b4-'+key+'.diff.png');
      const whole=compare(await before.locator('#main').screenshot(),await frame.locator('#main').screenshot(),output);
      const refPanel=before.locator('#main '+item.selector).filter({hasText:item.id==='orders'?'Toutes':item.view}).first();
      const appPanel=frame.locator('#main '+item.selector).filter({hasText:item.view}).first();
      const panel=compare(await refPanel.screenshot(),await appPanel.screenshot());
      console.log('B4 PIXEL '+JSON.stringify({id:item.id,view:item.view,whole:whole.pct,panel:panel.pct,referenceSize:whole.sizeMaquette,appSize:whole.sizeApp}));
    }finally{
      await before.close();
      await after.close();
    }
  });
}
