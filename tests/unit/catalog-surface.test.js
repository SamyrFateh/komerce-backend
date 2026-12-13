/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const adapter = require('../../scripts/v43-front/catalog/catalog-adapter');

test('un délégué ne peut lire le catalogue que sur un marché avec catalog.read', async () => {
  const caps = { role: 'market_operator', destinations: ['catalog'], markets: [
    { market_code: 'KM', capabilities: ['catalog.read'] },
    { market_code: 'CG', capabilities: ['operations.read'] },
  ] };
  const fetchJson = jest.fn().mockResolvedValue(caps);
  expect(adapter.scopes(caps)).toEqual(['KM']);
  await expect(adapter.loadMarket(fetchJson, 'CG')).resolves.toEqual({ denied: true });
  expect(fetchJson.mock.calls).toEqual([['/api/market-delegation/session/capabilities']]);
});

describe('décision d’exposition sur le marché', () => {
  const id = '8d881e23-6ba7-4b54-b106-9f4e61d98472';
  const caps = { role: 'market_operator', destinations: ['catalog'], markets: [
    { market_code: 'KM', capabilities: ['catalog.read'] },
  ] };
  const authorized = { market_codes: ['KM'] };
  const exposure = (status, editable = true) => ({
    market: { code: 'KM', currency: 'KMF' },
    actor_capabilities: editable ? ['catalog.expose'] : ['catalog.read'],
    exposure: [{ product_id: id, commercial_exposure: status, decision_recorded: true }],
    review_queue: { items: [{ product_id: id }] },
  });

  test.each([
    ['enable', 'DISABLED', 'ENABLED', 'PUT', '/catalog/exposure/', { commercial_exposure: 'ENABLED' }],
    ['disable', 'ENABLED', 'DISABLED', 'PUT', '/catalog/exposure/', { commercial_exposure: 'DISABLED' }],
    ['validate', 'DISABLED', 'ENABLED', 'POST', '/catalog/review/', {}],
  ])('%s relit le droit puis confirme le résultat sur le même produit', async (action, initial, final, method, segment, body) => {
    const fetchJson = jest.fn()
      .mockResolvedValueOnce(caps).mockResolvedValueOnce(authorized).mockResolvedValueOnce(exposure(initial))
      .mockResolvedValueOnce(caps).mockResolvedValueOnce(authorized).mockResolvedValueOnce(exposure(final));
    const request = jest.fn().mockResolvedValue({});
    const result = await adapter.decide(fetchJson, request, { market: 'KM', id, action });
    const suffix = action === 'validate' ? '/validate' : '';
    expect(request.mock.calls).toEqual([['/api/market-delegation/markets/KM' + segment + id + suffix, method, body]]);
    expect(fetchJson).toHaveBeenCalledTimes(6);
    expect(result.confirmed).toBe(true);
  });

  test('un lecteur ne peut pas déclencher de décision, même avec une référence valide', async () => {
    const fetchJson = jest.fn().mockResolvedValueOnce(caps).mockResolvedValueOnce(authorized)
      .mockResolvedValueOnce(exposure('DISABLED', false));
    const request = jest.fn();
    const result = await adapter.decide(fetchJson, request, { market: 'KM', id, action: 'enable' });
    expect(result.refused).toBe(true);
    expect(request).not.toHaveBeenCalled();
  });

  test('la perte de réponse relit sans répéter la décision', async () => {
    const fetchJson = jest.fn()
      .mockResolvedValueOnce(caps).mockResolvedValueOnce(authorized).mockResolvedValueOnce(exposure('DISABLED'))
      .mockResolvedValueOnce(caps).mockResolvedValueOnce(authorized).mockResolvedValueOnce(exposure('ENABLED'));
    const request = jest.fn().mockRejectedValue(new Error('offline'));
    const result = await adapter.decide(fetchJson, request, { market: 'KM', id, action: 'enable' });
    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ confirmed: true, feedback: 'Réponse de la décision indisponible.' });
  });
});

test('une première décision permet de rendre visible ou de masquer le produit', () => {
  const id='99afa496-357b-4249-b6a6-467f03a79220';
  const state={available:true,scope:'market',canExpose:true,exposure:[
    {product_id:id,commercial_exposure:'DISABLED',decision_recorded:false},
  ]};
  expect(adapter.decisionTarget(state,id,'enable')).toBe(state.exposure[0]);
  expect(adapter.decisionTarget(state,id,'disable')).toBe(state.exposure[0]);
  expect(adapter.decisionTarget({...state,canExpose:false},id,'enable')).toBeNull();
});

test('le lecteur Catalogue transmet recherche et page à la file de prix serveur', async () => {
 const caps={role:'market_operator',destinations:['catalog'],markets:[{market_code:'KM',capabilities:['catalog.read']}]};
 const read=jest.fn().mockResolvedValueOnce(caps).mockResolvedValueOnce({market_codes:['KM']})
   .mockResolvedValueOnce({market:{code:'KM',currency:'KMF'},ready_to_sell:{
     market:{code:'KM',currency:'KMF'},pagination:{offset:100,limit:100,total:250,has_more:true},items:[],
   }});
 const result=await adapter.loadMarket(read,'KM',{page:2,search:' lampe '});
 expect(read.mock.calls.at(-1)[0]).toContain('/KM/catalog/exposure?price_page=2&price_search=lampe');
 expect(result.ready.page).toMatchObject({offset:100,limit:100,has_more:true});
});

test('la recherche entrante utilise des paramètres distincts de la file de prix',async()=>{
 const caps={role:'market_operator',destinations:['catalog'],markets:[{market_code:'KM',capabilities:['catalog.read']}]};
 const read=jest.fn().mockResolvedValueOnce(caps).mockResolvedValueOnce({market_codes:['KM']})
   .mockResolvedValueOnce({market:{code:'KM'},review_queue:{total:150,items:[],
     pagination:{offset:100,limit:100,total:150,has_more:false}}});
 const state=await adapter.loadMarket(read,'KM',{page:3,search:'lampe',reviewPage:2,reviewSearch:'chemise'});
 expect(read.mock.calls.at(-1)[0]).toContain('price_page=3&price_search=lampe&review_page=2&review_search=chemise');
 expect(state.review.page).toMatchObject({offset:100,total:150,has_more:false});
});

test('la preuve prix exige le marché, la référence, l’id, le prix actif et l’exposition exacts',async()=>{
 const market={code:'KM',currency:'KMF'},row={product_id:'8d881e23-6ba7-4b54-b106-9f4e61d98472',product_ref:'KPR-100',local_price_active:true,local_price_status:'LOCAL_ACTIVE',proposed_price:{amount:12000,currency:'KMF'},exposure_enabled:true};
 const read=async url=>url.endsWith('capabilities')?{role:'market_operator',destinations:['catalog'],markets:[{market_code:'KM',capabilities:['catalog.read']}]}:url.endsWith('authorized-markets')?{market_codes:['KM']}:{market,ready_to_sell:{market,items:[row]}};
 await expect(adapter.verifyPrice(read,{market:'KM',row,amount:12000,exposed:true})).resolves.toBe(true);
 await expect(adapter.verifyPrice(read,{market:'KM',row,amount:12001,exposed:true})).resolves.toBe(false);
 await expect(adapter.verifyPrice(read,{market:'KM',row,amount:12000,exposed:false})).resolves.toBe(false);
 await expect(adapter.verifyPrice(read,{market:'CG',row,amount:12000,exposed:true})).resolves.toBe(false);
});

test('couverture : ne projeter que l’éligibilité visuelle exacte et le rang canonique',()=>{
 const caps={role:'admin',destinations:['catalog']},ref='KPR-000001';
 const d=adapter.buildDossier(caps,ref,{product_ref:ref,media:{gallery:[{media_id:'a',source_media_id:'s1',display_order:-1,url:'https://example.test/a.jpg'},{media_id:'b',source_media_id:'s2',url:'https://example.test/b.jpg'}],visual_fr:{results:[{source_media_id:'s1',ready:true},{source_media_id:'s2',ready:false}]}}});
 expect(d.media.gallery.map(x=>[x.media_id,x.display_order,x.cover_eligible])).toEqual([['a',-1,true],['b',null,false]]);
});

test('un gel qualité ne devient pas un masquage et interdit l’exposition depuis le lecteur',()=>{
 const id='8d881e23-6ba7-4b54-b106-9f4e61d98472';
 const state=adapter.buildMarket('KM',{market:{code:'KM',currency:'KMF'},actor_capabilities:['catalog.expose'],exposure:[{product_id:id,quality_frozen:true,commercial_exposure:'DISABLED',decision_recorded:true}]});
 expect(state.exposure[0].quality_frozen).toBe(true);expect(state.exposure[0].commercial_exposure).toBe('DISABLED');expect(adapter.decisionTarget(state,id,'enable')).toBeNull();
});
