'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const source=read('public/dashboards/v43/b5-boot.js');
function render(id,state,kind,code){
 const button={dataset:{b5MarketManager:kind,marketCode:code},remove:jest.fn()};
 const central={remove:jest.fn()};
 const main={dataset:{},querySelectorAll:s=>s.includes('data-b5-market-control')?[central]:[button]};
 const start=source.indexOf('function renderState()'),end=source.indexOf('function wrapLegacyActions()',start);
 const run=new Function('window','document','main','id','state','tab','query','filter','detailTab','communicationSelected','communicationFilter','orderReference','clientId',source.slice(start,end)+';renderState();');
 run({V43B5Reference:()=>({body:()=>'',heading:()=>'',tab:()=>''})},{body:{dataset:{}}},main,id,state,'','','','','',{},'','');
 return {button,central};
}
test.each([['team','teamActions'],['network','networkActions']])('%s : autorisation effective et marché exact', (kind,flag)=>{
 const state={selected:{code:'KM',[flag]:true},codes:['KM']};
 expect(render('markets',state,kind,'KM').button.remove).not.toHaveBeenCalled();
 expect(render('markets',state,kind,'CM').button.remove).toHaveBeenCalled();
 expect(render('markets',{...state,selected:{code:'KM',[flag]:false}},kind,'KM').button.remove).toHaveBeenCalled();
 expect(render('markets',{...state,codes:['CM']},kind,'KM').button.remove).toHaveBeenCalled();
 expect(render('markets',state,kind,'KM').central.remove).toHaveBeenCalled();
});
test('prestataires : la gestion est limitée au marché autorisé',()=>{
 const state={codes:['KM'],providerMarkets:[{code:'KM',canManage:true},{code:'CM',canManage:true}]};
 expect(render('providers',state,'provider','KM').button.remove).not.toHaveBeenCalled();
 expect(render('providers',state,'provider','CM').button.remove).toHaveBeenCalled();
});
