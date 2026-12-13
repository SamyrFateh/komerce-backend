/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const {boxExpectationSummary}=require('../../public/dashboards/canonical/js/relay-spaces');
test('manifest V42: distinguishes expected, pending, attested and missing',()=>{
  expect(boxExpectationSummary([{expected_in_box:3,attested:true,received:2},{expected_in_box:4,attested:false,received:null}]))
    .toEqual({expected:7,received:null,pending:4,missing:1,attestedLines:1});
  expect(boxExpectationSummary([{expected_in_box:2,attested:true,received:0}]))
    .toEqual({expected:2,received:0,pending:0,missing:2,attestedLines:1});
  expect(boxExpectationSummary([{expected_in_box:null,attested:true,received:null}]))
    .toEqual({expected:null,received:null,pending:0,missing:null,attestedLines:1});
});
test('la lecture seule annonce le manifeste au contrôleur sans mutation',()=>{
 const source=require('fs').readFileSync(require('path').join(__dirname,'../../public/dashboards/canonical/js/relay-spaces.js'),'utf8');
 expect(source).toContain('ctx.beforeRead?.()===false');expect(source).toContain('ctx.onRead?.(out)');
});

test('V2 KOMBOX reader displays exact projected units and warns on incomplete coverage',async()=>{
  const {el}=require('../helpers/canon-market-domain-modules');
  const doc={createElement:tag=>({...el(tag),removeAttribute(k){delete this.attrs[k];}})};
  const host=el('div');
  const out={box_reference:'BOX',shipment_reference:'SHIP',items:[{
    order_item_id:'i1',expected_in_box:2,attested:false,received:null,repere:'B',
    order_reference:'KM-MO01-B7Q4X00',order_short_reference:'B7Q4X00',
    article_references:[{article_reference:'KM-MO01-B7Q4X02',article_short_reference:'B7Q4X02'}],article_references_complete:false,
  }]};
  const jsonRequest=jest.fn().mockResolvedValue(out),onRead=jest.fn();
  const {section,read}=require('../../public/dashboards/canonical/js/relay-spaces').mountBoxReader(host,{document:doc,jsonRequest,endpoint:x=>x,onRead});
  const all=n=>[n,...n.children.flatMap(all)];
  all(section).find(n=>n.attrs['data-relay-box-scan']==='').value='OPAQUE';
  await read();
  const nodes=all(section);
  expect(nodes.find(n=>n.attrs['data-relay-article-reference']==='KM-MO01-B7Q4X02').textContent).toBe('B7Q4X02');
  expect(nodes.some(n=>n.textContent==='Références physiques non intégralement projetées')).toBe(true);
  expect(onRead).toHaveBeenCalledWith(out);
});
