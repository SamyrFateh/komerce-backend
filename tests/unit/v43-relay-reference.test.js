/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Rendu extrait V43 du retrait : format V35, progression canonique, reprise sans inventer des scans individuels.
 * @komerce-arch v43-front
 */
'use strict';
const S=require('../../scripts/v43-front/relay-session.js');
const R=require('../../scripts/v43-front/relay-reader.js');
require('../../public/dashboards/v43/relay/relay-reference.js');
const h={esc:x=>String(x),btn:(label,action,id,cls,disabled)=>'<button data-do="'+action+'"'+(disabled?' disabled':'')+'>'+label+'</button>',stateTag:label=>'<i>'+label+'</i>',qrButton:id=>'<span>'+id+'</span>',v43Nav:()=>'<nav></nav>'};
const model={orders:[{ref:'K1',paid:true,facts:{total:3}}],kombox:{read:true,markets:{KM:{shipments:[{reference:'EXP-1',stage:'relay_received',receivable:false,boxes:[{ref:'B1',orders:[{ref:'K1',items:[{product:'Lampe',received:3,handed:0,missing:0}]}]}]}]}}}};
function template(){let html='';const content={querySelector:()=>null,append(frag){html+=frag.html;},get html(){return html;}};return {content,set innerHTML(v){html=v;},get innerHTML(){return html;}};}
beforeEach(()=>{S.clear();global.V43RelaySession=S;global.document={createElement:template};});
afterEach(()=>{S.clear();delete global.V43RelaySession;delete global.document;});
const render=()=>global.V43RelayReference(R.make(model,h,'pickup')).page();
test('le champ réel accepte le code V35 et le QR complet, pas six chiffres',()=>{
  S.prepare('K1');const html=render();
  expect(html).toContain('maxlength="37"');expect(html).toContain('inputmode="text"');expect(html).toContain('Code à 8 caractères ou QR');expect(html).not.toContain('maxlength="6"');
});
test('progression de la session sur trois unités serveur pour une ligne, et pas de confirmation sur reprise suspendue',()=>{
  S.prepare('K1');S.opened('S1',[{reference:'K1',available:3,scanned:2}]);const html=render();
  expect(html).toContain('2 / 3');expect(html).toContain('1 restant(s) à scanner');expect(html).toContain('Suivi individuel non disponible');
  expect(html).toContain('Confirmer la remise · 2 article(s)');S.suspend();const blocked=render();expect(blocked).not.toContain('Retrait autorisé');expect(blocked).not.toContain('data-do="pickup-finish"');
});

test('C19 : réception par KOMBOX, les autres cartons restent à réceptionner et le zéro attesté n’est pas disponible',()=>{
  const data={canScan:true,orders:[],kombox:{read:true,markets:{KM:{shipments:[{reference:'EXP',stage:'local_delivery',receivable:true,boxes:[
    {ref:'KB1',orders:[{ref:'K1',items:[{product:'A',received:1,handed:0},{product:'B',received:0,handed:0}]}]},
    {ref:'KB2',orders:[{ref:'K2',items:[{product:'C',received:null,handed:0}]}]}]}]}}}};
  const E=R.make(data,h,'tri');const [done,todo]=E.boxes();expect(done.relayDone).toBe(true);expect(todo.relayDone).toBe(false);expect(E.available(done.units[0])).toBe(true);expect(E.available(done.units[1])).toBe(false);
  data.receiptDraft={market:'KM',ship:'EXP',box:'KB2',items:[{itemId:'I',product:'C',expected:2,order:'K2'}],scans:[{labelId:'L',itemId:'I'}],proof:'BORD',gap:false};
  const D=R.make(data,h,'tri');expect(D.active()).toBe('KB2');expect(D.unitCode(D.boxContents(D.boxes()[1])[0])).toBe('1 / 2 scanné(s)');expect(D.gesture('Confirmer')).toContain('data-do="relay-finish"');
});
