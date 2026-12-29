const test=require('node:test');
const assert=require('node:assert/strict');
const pattern=require('../../public/dashboards/canonical/js/cockpit-pattern.js');
test('les domaines métier exposent leurs définitions',()=>{
 for(const domain of ['sourcing','catalog','finance','economy','hub','relay']){
  const model=pattern.buildPresentationModel({domain});
  assert.ok(model.label);assert.equal(model.situation,null);
 }
 assert.throws(()=>pattern.buildPresentationModel({domain:'unknown'}));
});
test('la décoration conserve les classes et indique le domaine',()=>{
 const attrs={},node={className:'existing',setAttribute:(k,v)=>attrs[k]=v};
 pattern.decorateDashboard(node,'sourcing');
 assert.match(node.className,/existing/);assert.equal(attrs['data-cockpit-domain'],'sourcing');
});
