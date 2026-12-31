'use strict';

/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const fs=require('fs');
const path=require('path');
const source=fs.readFileSync(path.join(__dirname,'..','..','public','dashboards','canonical','js','purchasing-workspace.js'),'utf8');

test('Achats fournisseurs garde une vue d’ensemble centrée sur les achats à traiter',()=>{
  expect(source).toContain("data-workspace-kind', 'purchasing");
  expect(source).toContain("'ACHATS FOURNISSEURS'");
  expect(source).toContain("'Achats fournisseurs'");
  expect(source).toContain("'Suivez les achats fournisseurs en cours et retrouvez les commandes terminées.'");
  expect(source).toContain('Lignes à acheter');
  expect(source).toContain('Sélectionnez les lignes d’un même fournisseur puis préparez la commande.');
});

test('les trois onglets PO expriment leur rôle métier sans modifier les clés de statut', () => {
  expect(source).toContain(`[['prepare', "Ordre d'Achat à envoyer"], ['ongoing', "Ordre d'Achat en Cours"], ['history', "Ordre d'Achat terminés"]]`);
  expect(source).toContain("activeStatuses = { prepare: ['draft'], ongoing: ['notified', 'confirmed'], history: ['hub_received', 'cancelled'] }");
});

test('l\'en-tête du workspace porte le rôle hero (cadre et illustration communs aux overviews)', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/purchasing-workspace.js'), 'utf8');
  expect(src).toContain("header.setAttribute('data-dashboard-role', 'hero')");
});

test('Achats : le nom du fournisseur ouvre la fiche Fournisseur 360 (admin) avec retour vers les achats', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', '..', 'public/dashboards/canonical/js/purchasing-workspace.js'), 'utf8');
  expect(src).toContain("context.user.role === 'admin'");
  expect(src).toContain("nav.withEntityReturnTo(`/admin/suppliers/${encodeURIComponent(group.supplier_id)}`, nav.currentReturnTarget(null), 'Retour aux achats')");
});

test('la confirmation manuelle permet plusieurs allocations tracées et vérifie leur couverture par ligne', () => {
  expect(source).toContain("data-purchase-add-allocation");
  expect(source).toContain("data-purchase-execution-seller");
  expect(source).toContain("data-purchase-execution-quantity");
  expect(source).toContain("data-purchase-execution-proof");
  expect(source).toContain('manualExecutions.push({ purchase_line_id: purchaseLineId, seller_label: sellerLabel');
  expect(source).toContain('manualExecutions ? { executions: manualExecutions }');
  expect(source).toContain('Les quantités des vendeurs doivent couvrir exactement la quantité confirmée de chaque article.');
});

test('V44 réutilise exactement le formulaire canonique exporté sans prix ou devise inventés',()=>{
  const workspace=require('../../public/dashboards/canonical/js/purchasing-workspace.js');
  const fn=workspace.renderConfirmForm;
  expect(typeof fn).toBe('function');
  expect(fn.toString()).toContain("line.expected_unit_price == null ? ''");
  expect(fn.toString()).toContain('data-purchase-add-allocation');
  expect(fn.toString()).toContain("activeScopes.has('G6-BUYER')");
  expect(source).toMatch(/renderConfirmForm\(doc,\s*[^,]+,\s*po,\s*[^,]+,\s*context\)/);
});


// Exercise the actual exported renderer, not a second confirmation implementation.
// A minimal DOM records event bindings; native form submission is deliberately
// never dispatched by the embedded button (the real V44 sandbox forbids it).
function confirmationFixture(embedded) {
  const nodes=[];
  function node(tag) {
    const el={tag,attrs:{},children:[],listeners:{},value:'',disabled:false,
      setAttribute(k,v){this.attrs[k]=v;},
      appendChild(child){this.children.push(child);if(this.tag==='select'&&this.children.length===1)this.value=child.value;return child;},
      addEventListener(type,fn){this.listeners[type]=fn;},
      querySelectorAll(){return [];},
      fire(type){const event={preventDefault:jest.fn()};this.listeners[type]?.(event);return event;}
    };nodes.push(el);return el;
  }
  const doc={createElement:node},slot=node('section'),feedback=node('p');
  const context={embedded,root:{querySelector:()=>feedback},busy:new Set(),act:jest.fn()};
  const po={id:'po-fixture',trigger_mode:'manual'};
  const lines=[{line_id:'line-1',order_reference:'KTEST01',market_code:'KM',quantity:3,
    expected_unit_price:null,supplier_currency:null,simulation_scope:'G6-BUYER'}];
  require('../../public/dashboards/canonical/js/purchasing-workspace.js').renderConfirmForm(doc,slot,po,lines,context);
  const find=k=>nodes.filter(n=>Object.hasOwn(n.attrs,k));
  const button=nodes.find(n=>n.attrs['data-workspace-action']==='confirm-po');
  const form=find('data-purchasing-confirm')[0];
  find('data-confirmed-price')[0].value='10';
  find('data-confirmed-currency')[0].value='EUR';
  find('data-purchase-proof-ref')[0].value='SIM-PROOF';
  for(let i=0;i<2;i++)find('data-purchase-add-allocation')[0].fire('click');
  for(let i=0;i<2;i++){
    find('data-purchase-execution-seller')[i].value='Seller '+i;
    find('data-purchase-execution-channel')[i].value='other';
    find('data-purchase-execution-quantity')[i].value=String(i+1);
    find('data-purchase-execution-amount')[i].value=String(10*(i+1));
    find('data-purchase-execution-currency')[i].value='EUR';
    find('data-purchase-execution-proof')[i].value='SIM-RECEIPT-'+i;
  }
  return {context,button,form,find,feedback};
}

test.each([true,false])('canonical confirmation retains one validated writer in embedded=%s', embedded=>{
  const {context,button,form,find,feedback}=confirmationFixture(embedded);
  expect(button.type).toBe(embedded?'button':'submit');
  const activate=()=>embedded?button.fire('click'):form.fire('submit');
  find('data-purchase-execution-quantity')[1].value='1';
  activate();
  expect(context.act).not.toHaveBeenCalled();
  expect(feedback.textContent).toContain('couvrir exactement');
  find('data-purchase-execution-quantity')[1].value='2';
  expect(activate().preventDefault).toHaveBeenCalled();
  expect(context.act).toHaveBeenCalledTimes(1);
  expect(context.act).toHaveBeenCalledWith(button,'confirm',expect.objectContaining({
    url:'/api/purchasing/po/po-fixture/confirm',body:{simulated:true,purchase_proof_ref:'SIM-PROOF',
      lines:[{purchase_line_id:'line-1',confirmed_quantity:3,confirmed_unit_price:10,confirmed_currency:'EUR'}],
      executions:[{purchase_line_id:'line-1',seller_label:'Seller 0',channel:'other',quantity:1,amount:10,currency:'EUR',proof_ref:'SIM-RECEIPT-0'},
        {purchase_line_id:'line-1',seller_label:'Seller 1',channel:'other',quantity:2,amount:20,currency:'EUR',proof_ref:'SIM-RECEIPT-1'}]}
  }));
  activate();form.fire('submit');
  expect(context.act).toHaveBeenCalledTimes(1);
});
