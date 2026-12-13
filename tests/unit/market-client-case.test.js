'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
require('../helpers/canon-market-domain-modules').proveDeniedModule('market-client-case','KomerceMarketClientCase');

test('V2 return displays sold-line identifiers without asserting a physical return',async()=>{
  const {el,createModule}=require('../helpers/canon-market-domain-modules');
  const {global,api}=createModule('market-client-case','KomerceMarketClientCase');
  const original=global.fetch.getMockImplementation();
  global.fetch.mockImplementation(async(url,opts)=>url.endsWith('/context')?original(url,opts):({
    ok:true,json:async()=>({actor_capabilities:[],disputes:[
      {type:'product_return',status:'open',order_reference:'KM-MO01-B7Q4X00',order_reference_version:2,return_line_article_references:[{article_reference:'KM-MO01-B7Q4X02'}]},
      {type:'product_return',status:'open',order_reference:'KM-MO01-B7Q4X00',order_reference_version:2,return_line_article_references:[]},
    ]})
  }));
  const root=el('div');await api.mount({root,marketCode:'CM'});
  const flatten=n=>[n.textContent,...n.children.flatMap(flatten)];
  const output=flatten(root).join(' ');
  expect(output).toContain('pas une preuve de retour');
  expect(output).toContain('KM-MO01-B7Q4X02');
  expect(output).toContain('Références de la ligne indisponibles');
});
