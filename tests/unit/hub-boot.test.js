/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Hub boot : branchement des événements du contrôle de fermeture, aucune écriture directe.
 * @komerce-arch v43-front
 */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/hub/hub-boot.js'),'utf8');
async function mount({denied=false}={}){
 const fields={'[data-do="seal"]':{dataset:{id:'BOX'},disabled:true},'#sealChecked':{checked:false,disabled:false},'#weight':{value:''},'#sealStatus':{textContent:''}};
 const handlers={};
 const app={querySelector:s=>fields[s]||null,addEventListener:(type,fn)=>handlers[type]=fn,innerHTML:''};
 const state={_hub:{canWrite:true,boxes:[]},denied};
 const G={configure:jest.fn(),sealProblem:jest.fn((h,id,checked,weight)=>!checked?'Contrôle requis':Number(weight)>0?'':'Poids requis'),isBusy:jest.fn(()=>false)};
 const fetch=jest.fn();
 const window={V43HubAdapter:{load:jest.fn(async()=>state)},V43HubViews:{gestures:()=>''},V43HubWriter:{},V43HubGestures:G,V43HubRender:jest.fn(),addEventListener:jest.fn(),parent:{postMessage:jest.fn()}};
 const document={getElementById:id=>id==='app'?app:{innerHTML:''},addEventListener:jest.fn()};
 await vm.runInNewContext(source,{window,document,fetch,location:{origin:'https://komerce.test'},console});
 return {fields,handlers,state,G,fetch,window,app,document};
}
test('contrôle et poids : activation seulement après validation, sans requête',async()=>{
 const {fields:f,handlers:h,state,G,fetch}=await mount();
 const button=f['[data-do="seal"]'];
 h.input({target:{id:'weight'}});
 expect(button.disabled).toBe(true);
 f['#sealChecked'].checked=true;h.change({target:{id:'sealChecked'}});
 expect(button.disabled).toBe(true);
 f['#weight'].value='4.5';h.input({target:{id:'weight'}});
 expect(G.sealProblem).toHaveBeenLastCalledWith(state._hub,'BOX',true,'4.5');
 expect(button.disabled).toBe(false);
 G.isBusy.mockReturnValue(true);h.input({target:{id:'weight'}});expect(button.disabled).toBe(true);
 G.isBusy.mockReturnValue(false);f['#sealChecked'].disabled=true;h.change({target:{id:'sealChecked'}});
 expect(button.disabled).toBe(true);
 expect(fetch).not.toHaveBeenCalled();
});
test('rendu sans atelier et événement étranger ne déclenchent pas le contrôle',async()=>{
 const {fields,handlers,G}=await mount();
 handlers.change({target:{id:'other'}});
 delete fields['#weight'];handlers.input({target:{id:'weight'}});
 expect(G.sealProblem).not.toHaveBeenCalled();
});
test('poste refusé : ni rendu opérationnel ni handlers',async()=>{
 const {window,handlers,app}=await mount({denied:true});
 expect(window.V43HubRender).not.toHaveBeenCalled();
 expect(handlers).toEqual({});
 expect(app.innerHTML).toContain('Poste non disponible');
});

test('le boot branche le manifeste uniquement au geste et conserve le contrôle serveur',async()=>{
 const {G,fetch}=await mount();
 expect(G.configure).toHaveBeenCalledWith(expect.objectContaining({showManifest:expect.any(Function),reread:expect.any(Function)}));
 expect(fetch).not.toHaveBeenCalled();
});

test('aucune lecture qualité sans bloc de réception actif',async()=>{
 const {fetch}=await mount();
 expect(fetch).not.toHaveBeenCalled();
});

test('aucun montage ni lecture C14 hors dossier de départ',async()=>{
 const {fetch,app}=await mount();expect(app.querySelector('.dispatch-head')).toBeNull();expect(fetch).not.toHaveBeenCalled();
});

test('C14 : les actions du bandeau unifié V41/V42 sont recherchées hors du corps dispatch',()=>{
 expect(source).toContain("head.querySelector('.top')||app.querySelector('.v41-head .v41-actions')");
 expect(source).toContain("if(!top)return;");
});

test('C10 : aucun chargement d’étiquettes en dehors du dossier PO',async()=>{const {fetch}=await mount();expect(fetch).not.toHaveBeenCalled();});

test('C10 : impression via document canonique et aperçu limité aux images PNG, pas d’injection HTML',()=>{expect(source).toContain("W.printUrl(po.market,'articles',allocation)");expect(source).toContain('new DOMParser().parseFromString');expect(source).toContain('alias.textContent=x.alias');});

test('retours V3 : aucun GET en dehors du dossier',async()=>{const {fetch}=await mount();expect(fetch).not.toHaveBeenCalled();});

test('Exceptions : aucune lecture hors de la destination active',async()=>{const {fetch}=await mount();expect(fetch).not.toHaveBeenCalled();});

test('la consultation Hub échappe au montage des écrivains et accepte le marché envoyé par le shell', async () => {
 const state={boardOnly:true,markets:['KM'],rows:[]};
 const handlers={};
 const app={addEventListener:jest.fn()};
 const parent={postMessage:jest.fn()};
 const boardConsultation=jest.fn(()=>'<h2>Suivi</h2>');
 const window={parent,V43HubAdapter:{load:async()=>state},V43HubViews:{boardConsultation},
  addEventListener:(type,fn)=>{handlers[type]=fn;}};
 const origin='https://komerce.test';
 await vm.runInNewContext(source,{window,document:{getElementById:()=>app},location:{origin}});
 expect(parent.postMessage).toHaveBeenCalledWith({type:'km-v43-hub-ready'},origin);
 expect(boardConsultation).toHaveBeenCalledWith(state,'ALL','',{busy:false,detail:'',notice:''});
 handlers.message({source:parent,origin,data:{type:'km-v43-market',market:'CG'}});
 expect(boardConsultation).toHaveBeenCalledTimes(1);
 handlers.message({source:parent,origin,data:{type:'km-v43-market',market:'KM'}});
 expect(boardConsultation).toHaveBeenLastCalledWith(state,'KM','',{busy:false,detail:'',notice:''});
});

test('listes de choix : valeur hors liste refusée avant tout envoi ; choix valide transmis tel quel',async()=>{
 const {window,document}=await mount();
 const click=document.addEventListener.mock.calls.filter(([type])=>type==='click').map(([,fn])=>fn).pop();
 const run=jest.fn(async()=>({ok:false,status:403,message:'Refus serveur'}));
 window.V43HubWriter.run=run;window.V43HubWriter.receiptQuality=jest.fn((market,unit,f)=>({market,unit,f}));
 window.V43HubViews.picksValid=jest.fn(()=>false);
 const out={textContent:''};
 const button={disabled:false,nextElementSibling:out,getAttribute:()=>'receiptQuality',closest:()=>({getAttribute:()=>'receiptQuality',querySelectorAll:()=>[{name:'target',value:'KM|po1'},{name:'unit_id',value:'u1'}]})};
 const event={target:{closest:sel=>sel==='[data-w]'?button:null}};
 await click(event);
 expect(out.textContent).toBe('Choisissez un élément dans la liste (aucune saisie libre).');
 expect(run).not.toHaveBeenCalled();
 window.V43HubViews.picksValid.mockReturnValue(true);
 await click(event);
 expect(window.V43HubWriter.receiptQuality).toHaveBeenCalledWith('KM','u1',expect.objectContaining({unit_id:'u1',purchase_order_id:'po1'}));
 expect(run).toHaveBeenCalledTimes(1);
});
