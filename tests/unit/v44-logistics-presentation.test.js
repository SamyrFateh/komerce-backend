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
