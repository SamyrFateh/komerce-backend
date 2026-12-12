'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {progression,boxSummary}=require('../../public/dashboards/v44/bridge/logistics-presentation');
test('progression: seule l’étape attestée est active, pas de preuve inventée',()=>{
 const html=progression('arrived');
 expect(html).toContain('aria-current="step">Arrivée');
 expect(html.match(/aria-current="step"/g)).toHaveLength(1);
 expect(progression('unknown')).not.toContain('aria-current');
 expect(progression('unknown')).toContain('non projetée');
});
test('registre KOMBOX: une ouverte parmi treize n’est pas treize ouvertes',()=>{
 expect(boxSummary([{state:'open'},...Array.from({length:12},()=>({state:'sealed'}))])).toBe('13 KOMBOX · 1 ouverte(s) · 12 fermée(s)');
 expect(boxSummary([{state:'departed'}])).toContain('1 autre(s)');
});

test('miniature physique : uniquement le média projeté sur la même origine, jamais un substitut externe',()=>{
 const {mediaUrl}=require('../../public/dashboards/v44/bridge/logistics-presentation');
 const origin='https://komerce.test';
 expect(mediaUrl('/media/product.png',origin)).toBe(origin+'/media/product.png');
 expect(mediaUrl('https://komerce.test/media/product.png',origin)).toBe(origin+'/media/product.png');
 for(const url of [null,'','https://other.test/product.png','//other.test/img','javascript:alert(1)','data:image/png;base64,abc','https://user@komerce.test/img'])expect(mediaUrl(url,origin)).toBeNull();
});


test('contexte KOMBOX : un rail absent reste non projeté, jamais undefined',()=>{
 const {boxContext}=require('../../public/dashboards/v44/bridge/logistics-presentation');
 expect(boxContext('CG|—|')).toBe('CG · Relais non projeté · Transport non projeté');
 expect(boxContext('KM|AJ01|SEA')).toBe('KM · AJ01 · Maritime');
 expect(boxContext('CM|R1|AIR')).toBe('CM · R1 · Aérien express');
 expect(boxContext('CG|undefined|null')).not.toMatch(/undefined|null/);
});
