'use strict';
/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief B5 : consomme le rendu généré exact pour chaque destination, échappement et refus.
 */
const fs=require('fs'),path=require('path');
const a=require('../../scripts/v43-front/b5-adapter');
const base=path.join(__dirname,'../../public/dashboards/v43');
const caps={central:true,role:'admin',markets:[{market_code:'KM',capabilities:[]}],destinations:['docs','settings','providers','markets','cash','eco','hub']};
function body(id,state){const win={};new Function('window',fs.readFileSync(path.join(base,id,'b5-reference.js'),'utf8'))(win);return win.V43B5Reference(state).body();}
test('Paramètres : valeurs non disponible et texte échappé, navigation propriétaire',()=>{
 const s=a.build({caps:{...caps,role:'market_operator',central:false,markets:[{market_code:'KM',capabilities:['market_config.read']}]},id:'settings',data:{config:[{code:'KM',result:{market_code:'KM',name:'<img onerror=alert(1)>',created_at:null}}]}});
 const h=body('settings',s);expect(h).toContain('&lt;img');expect(h).not.toContain('<img');expect(h).toContain('Non disponible');expect(h).toContain('data-km-nav="markets"');
});
test('Prestataires : décisions runtime et preuves réelles, aucun statut fabriqué',()=>{
 const s=a.build({caps,id:'providers',tab:'Certifications',data:{certifications:{providers:[{provider:'P',records:[{capability:'C',highest_proof:'E2E',runtime_decision:{allowed:false,reason:'GAP'}}]}]}}});
 const h=body('providers',s);expect(h).toContain('Refusé · GAP');expect(h).toContain('E2E');expect(h).not.toContain('Exemple transporteur');
 expect(body('providers',a.build({caps,id:'providers',tab:'Certifications'}))).toContain('Non disponible');
});
test('Documentation : pas de lien propriétaire hors périmètre',()=>{const h=body('docs',a.build({caps:{...caps,destinations:['docs','hub']},id:'docs'}));expect(h).toContain('data-km-nav="hub"');expect(h).not.toContain('data-km-nav="markets"');});
