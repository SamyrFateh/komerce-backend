'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {progression,boxSummary}=require('../../public/dashboards/v44/bridge/logistics-presentation');
test('progression: seule l’étape attestée est active, pas de preuve inventée',()=>{
 const html=progression('arrived');
 expect(html).toContain('aria-current="step">Arrivée');
 expect(html.match(/aria-current="step"/g)).toHaveLength(1);
 expect(progression('unknown')).not.toContain('aria-current');
 expect(progression('unknown')).toContain('non disponible');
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


test('contexte KOMBOX : un rail absent reste non disponible, jamais undefined',()=>{
 const {boxContext}=require('../../public/dashboards/v44/bridge/logistics-presentation');
 expect(boxContext('CG|—|')).toBe('CG · Relais non disponible · Transport non disponible');
 expect(boxContext('KM|AJ01|SEA')).toBe('KM · AJ01 · Maritime');
 expect(boxContext('CM|R1|AIR')).toBe('CM · R1 · Aérien express');
 expect(boxContext('CG|undefined|null')).not.toMatch(/undefined|null/);
});


test('physical manifests: missing projection is not zero, only exact proof events count',()=>{
 const {manifestCounts,boxStatusLabel,proofLabel}=require('../../public/dashboards/v44/bridge/logistics-presentation');
 expect(manifestCounts(undefined)).toEqual([['Au manifeste',null],['Prises en charge',null],['Chargées',null]]);
 expect(manifestCounts([])).toEqual([['Au manifeste',0],['Prises en charge',0],['Chargées',0]]);
 expect(manifestCounts([{proofs:[{event_type:'CARRIER_ACCEPTED'},{event_type:'CARRIER_ACCEPTED'}]},{proofs:[]}])).toEqual([['Au manifeste',2],['Prises en charge',1],['Chargées',0]]);
 expect(manifestCounts([{proofs:[]},{}])).toEqual([['Au manifeste',2],['Prises en charge',null],['Chargées',null]]);
 expect(boxStatusLabel('loaded_awaiting_departure')).toContain('départ du dossier à confirmer');
 expect(boxStatusLabel('constructor')).toBe('Non disponible');
 expect(proofLabel('CARRIER_LOADED')).toBe('Chargement');
 expect(proofLabel('constructor')).toBe('Événement non reconnu');
});

test('Hub board group labels preserve missing destination without exposing undefined',()=>{
 const {boxContext}=require('../../public/dashboards/v44/bridge/logistics-presentation');
 expect(boxContext('KM||')).toBe('KM · Relais non disponible · Transport non disponible');
});
