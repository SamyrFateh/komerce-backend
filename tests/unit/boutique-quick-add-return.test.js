'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../../public/boutique/js');
function load(name,exportName){
 const code=fs.readFileSync(path.join(root,name),'utf8').replace(/^export\s+(?=function|const)/gm,'');
 return new Function(code+'\nreturn '+exportName)();
}
const decision=load('view-models/modal-cart-product-model.js','quickAddDecision');
const selection=load('view-models/modal-selection-model.js','createModalSelection');
const p={id:'P',purchasable:true};
const unit=(sku,status,value)=>({sku_id:sku,stock_status:status,option_values:{Model:value},media_ids:[]});
const detail=units=>({inventory_model:'SKU',option_axes:[{key:'Model',values:[{value:'iPhone 13 Pro Max'},{value:'iPhone 17 Pro Max'}]}],sellable_units:units,media:[]});
test('simple and exactly one sellable SKU add without opening a PDP',()=>{
 const simple={inventory_model:'SIMPLE',option_axes:[],media:[]};
 expect(decision(p,simple,selection(simple))).toBe('ADD');
 const single=detail([unit('1','AVAILABLE','iPhone 13 Pro Max'),unit('2','OUT_OF_STOCK','iPhone 17 Pro Max')]);
 expect(decision(p,single,selection(single))).toBe('ADD');
});
test('multiple SKU choices and unavailable products never add speculatively',()=>{
 const multi=detail([unit('1','AVAILABLE','iPhone 13 Pro Max'),unit('2','ON_ORDER','iPhone 17 Pro Max')]);
 expect(decision(p,multi,selection(multi))).toBe('CHOOSE');
 const none=detail([unit('1','OUT_OF_STOCK','iPhone 13 Pro Max')]);
 expect(decision(p,none,selection(none))).toBe('UNAVAILABLE');
 expect(decision({...p,purchasable:false},multi,selection(multi))).toBe('UNAVAILABLE');
});
test('successful add closes PDP through the existing lifecycle; refused add does not',()=>{
 const source=fs.readFileSync(path.join(root,'b-modal-cart.js'),'utf8');
 expect(source).toContain("if (added) bus.emit('modal:close');");
 expect(source).toContain('else _syncModalQtyUI();');
});
test('desktop text options retain natural width instead of shrinking to one-letter columns',()=>{
 const css=fs.readFileSync(path.join(root,'../css/modal-product-lot4-hybrid.css'),'utf8');
 const rule=css.match(/#k-modal \.k-modal-buybox \.k-vg-sizes \.k-vp \{([^}]+)\}/)[1];
 expect(rule).toContain('flex: 0 1 auto');
 expect(rule).toContain('width: max-content');
 expect(rule).toContain('word-break: normal');
});
