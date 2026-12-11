/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs');
const {ASSET,URL,sha256,buildContract,fulfillSyntheticMedia}=require('../../scripts/recette/local/m06-synthetic-media');
const hash=sha256(fs.readFileSync(ASSET));
const base={schema_version:'2',supplier_product_id:'E2E-M06-DUO1-SP',supplier_name:'E2E-M06-DUO1-SUPPLIER (fixture locale)',sellable_units:[{supplier_unit_ref:'E2E-M06-DUO1-REF-U'}]};
test('synthetic media appends exactly one fixed asset and preserves unit facts',()=>{
 const c=buildContract(base,hash);
 expect(c.sellable_units).toEqual(base.sellable_units);
 expect(c.local_fixture_media).toMatchObject({fixture:'M06-LOCAL',simulated:true,asset_sha256:hash});
 expect(c.media[0].url).toBe(URL);
 expect(buildContract(c,hash)).toBe(c);
 expect(()=>buildContract(c,'other')).toThrow('LOCAL_MEDIA_PROVENANCE_MISMATCH');
 expect(()=>buildContract({...base,media:[{url:'https://real.example/item'}]},hash)).toThrow('LOCAL_MEDIA_EXISTING_CONFLICT');
 expect(()=>buildContract({...base,supplier_product_id:'real'},hash)).toThrow('LOCAL_MEDIA_SOURCE_CONTRACT_MISMATCH');
});
test('only exact fixture image GET is fulfilled from local bytes',async()=>{
 const route={request:()=>({url:()=>URL,method:()=> 'GET',resourceType:()=> 'image'}),fulfill:jest.fn()};
 expect(await fulfillSyntheticMedia(route)).toBe(true);
 expect(route.fulfill).toHaveBeenCalledWith({status:200,contentType:'image/svg+xml',body:fs.readFileSync(ASSET)});
 route.request=()=>({url:()=>URL+'?other',method:()=> 'GET',resourceType:()=> 'image'});
 expect(await fulfillSyntheticMedia(route)).toBe(false);
 expect(route.fulfill).toHaveBeenCalledTimes(1);
});
