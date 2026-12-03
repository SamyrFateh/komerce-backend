/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Manifeste imprimable Hub : projection après fermeture et relecture, échappement, aucune donnée inventée.
 * @komerce-arch v43-front
 */
'use strict';
const {boxManifest}=require('../../public/dashboards/v43/hub/hub-views');
const box={market:'KM',reference:'BOX-1',state:'PACKED',gross_weight_kg:4.5,id:'private-unit',contents:[{order:'K000001',po:'PO-1',product:'Lampe <script>alert(1)</script>',relay:'AJ01',rail:'SEA',quantity:2,allocation_id:'private-allocation'}]};
test('le document contient uniquement les références et faits relus, échappés',()=>{
 const html=boxManifest(box);
 expect(html).toContain('Manifeste · BOX-1');
 expect(html).toContain('4.5 kg');
 expect(html).toContain('K000001');
 expect(html).toContain('PO-1');
 expect(html).toContain('Lampe &lt;script&gt;alert(1)&lt;/script&gt;');
 expect(html).toContain('AJ01');
 expect(html).toContain('<td>2</td>');
 expect(html).not.toMatch(/<script>|private-unit|private-allocation|Manifeste V0/);
 expect(boxManifest({...box,contents:[{order:'K000001',quantity:1}]})).toContain('Non projeté');
});
test('refus de document pour un état ouvert, contenu incomplet ou poids non projeté',()=>{
 for(const bad of [{state:'OPEN'},{gross_weight_kg:null},{gross_weight_kg:0},{contents:[]},{contents:[{quantity:1}]},{contents:[{order:'K000001',quantity:0}]}])expect(boxManifest({...box,...bad})).toBeNull();
});
