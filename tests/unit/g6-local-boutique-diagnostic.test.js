/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {evaluate,diagnose}=require('../../scripts/recette/local/boutique-diagnostic');
const row={id:'11111111-1111-4111-8111-111111111111',sku_id:'22222222-2222-4222-8222-222222222222',name:'Fixture M06 locale',
 lifecycle_status:'active',is_active:true,is_available:true,sale_hold:false,has_image:true,sellable:true,exposed:true,price_active:true,sku_active:true,sku_stock:47,visible:true};
const list={found:true,status:200},detail={status:200,exact_unit:true,unit_available:true};
test('catalogue missing media is a separate diagnosis from checkout qualification',()=>{
 expect(evaluate({...row,has_image:false,visible:false},null,null)).toEqual(['CANONICAL_MEDIA_MISSING','CANONICAL_VISIBILITY_REFUSED']);
 expect(evaluate({...row,visible:true}, {found:false},{...detail,unit_available:false})).toEqual(['PUBLIC_LIST_PRODUCT_MISSING','PUBLIC_DETAIL_UNIT_UNAVAILABLE']);
 expect(evaluate({...row,sku_stock:2,price_active:false,exposed:false},list,detail)).toEqual(['MARKET_EXPOSURE_NOT_ENABLED','MARKET_PRICE_NOT_ACTIVE','EXACT_SKU_STOCK_UNAVAILABLE']);
 expect(evaluate(null,null,null)).toEqual(['FIXTURE_MISSING']);
});
test('uses exact fixture, canonical SQL and actual name-based listing, never grants certification',async()=>{
 const db={query:jest.fn().mockResolvedValue({rows:[row]})};
 const catalog={canonicalProductImageSql:jest.fn().mockReturnValue('p.image_url'),sellableCatalogUnitSql:jest.fn().mockReturnValue('TRUE'),publicCatalogVisibilitySql:jest.fn().mockReturnValue('TRUE')};
 const getJson=jest.fn().mockResolvedValueOnce({status:200,body:{products:[{id:row.id,product_ref:'E2E-M06-DUO1-LOCAL'}]}}).mockResolvedValueOnce({status:200,body:{sellable_units:[{sku_id:row.sku_id,stock_status:'AVAILABLE'}]}});
 const r=await diagnose({db,catalog,getJson});
 expect(db.query.mock.calls[0][1]).toEqual(['E2E-M06-DUO1-LOCAL','E2E-M06-DUO1-SKU','KM']);
 expect(catalog.publicCatalogVisibilitySql).toHaveBeenCalledWith('p',{marketCodeParamIndex:3});
 expect(getJson).toHaveBeenNthCalledWith(1,'/api/products?market=KM&search=Fixture+M06+locale&limit=1000');
 expect(getJson).toHaveBeenNthCalledWith(2,'/api/products/'+row.id+'/detail?market=KM');
 expect(r).toMatchObject({visibility_ready:true,verdict:'NOT_PROVEN',execution_authorized:false,reasons:[]});
 expect(JSON.stringify(r)).not.toContain(row.name);
});
test('ambiguous fixture stops without calling HTTP',async()=>{
 const getJson=jest.fn();
 const catalog={canonicalProductImageSql:()=> 'NULL',sellableCatalogUnitSql:()=> 'FALSE',publicCatalogVisibilitySql:()=> 'FALSE'};
 await expect(diagnose({db:{query:async()=>({rows:[row,row]})},catalog,getJson})).rejects.toThrow('LOCAL_FIXTURE_AMBIGUOUS');
 expect(getJson).not.toHaveBeenCalled();
});
