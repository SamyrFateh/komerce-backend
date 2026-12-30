/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const adapter = require('../../scripts/v43-front/catalog/catalog-adapter');

test('le contexte tous marchés initialise le catalogue délégué sur un marché catalog.read', async () => {
  const origin = 'https://komerce.test';
  const parent = { postMessage: jest.fn() };
  const listeners = {};
  const viewEvents = {};
  const elements = { main: { addEventListener: jest.fn() }, 'other-actions': {
    addEventListener: (event, handler) => { viewEvents[event] = handler; },
  } };
  const load = jest.fn().mockResolvedValue({ body: 'Catalogue', others: '' });
  const window = { parent, V43CatalogSurface: { load }, V43CatalogAdapter: adapter,
    addEventListener: (name, fn) => { listeners[name] = fn; } };
  const caps = { role: 'market_operator', destinations: ['catalog'], markets: [
    { market_code: 'CG', capabilities: ['operations.read'] },
    { market_code: 'KM', capabilities: ['catalog.read'] },
  ] };
  const fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => caps });
  const document = { getElementById: id => elements[id], addEventListener: jest.fn() };
  const code = fs.readFileSync(path.join(__dirname, '../../public/dashboards/v43/catalog/catalog-boot.js'), 'utf8');
  vm.runInNewContext(code, { window, document, fetch, URLSearchParams, location: { origin } });
  listeners.message({ origin, source: parent, data: { type: 'km-v43-catalog-market', market: 'ALL' } });
  await new Promise(setImmediate);
  expect(load).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ mode: 'market', market: 'KM' }));
  expect(elements.main.innerHTML).toBe('Catalogue');
  viewEvents.submit({preventDefault:jest.fn(),target:{
    matches:selector=>selector==='[data-catalog-queue-search]',dataset:{catalogQueueSearch:'price'},
    elements:{namedItem:()=>({value:' lampe '})},
  }});
  await new Promise(setImmediate);
  expect(load).toHaveBeenLastCalledWith(expect.any(Function),expect.objectContaining({
    market:'KM',filters:expect.objectContaining({page:1,search:'lampe'}),
  }));
  viewEvents.click({target:{closest:selector=>selector==='[data-catalog-queue-page]'?{dataset:{catalogQueue:'price',catalogQueuePage:'2'}}:null}});
  await new Promise(setImmediate);
  expect(load).toHaveBeenLastCalledWith(expect.any(Function),expect.objectContaining({
    market:'KM',filters:expect.objectContaining({page:2,search:'lampe'}),
  }));
  viewEvents.submit({preventDefault:jest.fn(),target:{
    matches:selector=>selector==='[data-catalog-queue-search]',dataset:{catalogQueueSearch:'review'},
    elements:{namedItem:()=>({value:' chemise '})},
  }});
  await new Promise(setImmediate);
  expect(load).toHaveBeenLastCalledWith(expect.any(Function),expect.objectContaining({
    market:'KM',filters:{page:2,search:'lampe',reviewPage:1,reviewSearch:'chemise'},
  }));
});

test('le bundle expose son adaptateur réel au boot navigateur',()=>{
 const window={};const bundle=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/catalog/catalog-surface.js'),'utf8');
 vm.runInNewContext(bundle,{window});expect(typeof window.V43CatalogAdapter.verifyPrice).toBe('function');
});

test('Catalogue local : composant canonique et reprise de réception explicite',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/catalog/index.html'),'utf8');
 const code=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/catalog/catalog-boot.js'),'utf8');
 expect(html).not.toContain('/dashboards/canonical/');
 expect(html).not.toContain('b5-legacy-frame.js');
 expect(code).toContain("['admin-context','market-local-offer']");
 expect(code).toContain('receiptMatches(result,p)');
 expect(code).toContain('locks.request(storeKey');
 expect(code).toContain("'X-Local-Stock-Actor':actor");
});

const source=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/catalog/catalog-boot.js'),'utf8');
const caps=['pricing.decide','pricing.activate','catalog.expose'];
async function mount(held,current=1,market='KM',existing=false){
 const details={isConnected:true,querySelector:()=>existing?{}:null,append:jest.fn()};
 const others={innerHTML:'catalog',querySelector:()=>details};
 const document={createElement:()=>({setAttribute:jest.fn(),addEventListener:jest.fn()})};
 const start=source.indexOf('  async function appendPriceEntry('),end=source.indexOf('  async function openPricing()',start);
 const fn=new Function('scope','generation','others','fetchJson','document','openPricing',source.slice(start,end)+';return appendPriceEntry;')('KM',1,others,async()=>({markets:[{market_code:'KM',capabilities:held}]}),document,()=>{});
 await fn(current,market);return details.append;
}
test('entrée prix restaurée seulement pour acteur capable et contexte courant',async()=>{
 expect(await mount(caps)).toHaveBeenCalledTimes(1);
 expect(await mount(caps.slice(0,2))).not.toHaveBeenCalled();
 expect(await mount(caps,2)).not.toHaveBeenCalled();
 expect(await mount(caps,1,'CM')).not.toHaveBeenCalled();
 expect(await mount(caps,1,'KM',true)).not.toHaveBeenCalled();
 // Back-office V44 : le prix se décide dans la fiche, l'ancienne entrée n'est pas proposée.
 globalThis.location={search:'?v44_shell=1'};
 try{expect(await mount(caps)).not.toHaveBeenCalled();}finally{delete globalThis.location;}
});

test('rattachement fournisseur : routes existantes, aucune ligne réécrite, relecture obligatoire',()=>{
 const boot=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../scripts/v43-front/catalog/catalog-boot.js'),'utf8'),part=boot.slice(boot.indexOf("'Rattachement fournisseur'")-1200,boot.indexOf('Rattachement enregistré et relu.'));
 expect(part).toContain('if(before&&(!mapped||bare))');
 expect(part).toContain('fresh.skus.some(x=>x.id===bare.id&&!x.sku)');
 expect(part).toContain('!fresh.suppliers.some(s=>s.matching_product_supplier_id)');
 expect(part.indexOf('const after=await links()')).toBeGreaterThan(part.indexOf("'/map'"));
 expect(part).toContain('Rattachement non confirmé par la relecture');
});

test('chaque décision du dossier rend un accusé que le poste reconnaît',()=>{
 const code=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/catalog/catalog-boot.js'),'utf8');
 const known=/visual\?\[([^\]]+)\]\.includes\(result\.code\)/.exec(code)[1];
 for(const service of ['catalog-supplier-video','catalog-demonstration']){
  const source=fs.readFileSync(path.join(__dirname,`../../services/${service}.js`),'utf8');
  for(const [,sent] of source.matchAll(/status: 200, code: '(\w+)'/g))expect(known).toContain(`'${sent}'`);
 }
});
