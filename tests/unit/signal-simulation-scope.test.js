'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'../..',p),'utf8');
const {EXCLUDE_SIMULATED_ORDER_SIGNALS_SQL:sql}=require('../../services/signal-simulation-scope');
test('filtre des litiges : preuve de rattachement réel et marché exact obligatoire',()=>{
 expect(sql).toContain("s.entity_type IS DISTINCT FROM 'dispute'");
 expect(sql).toContain('FROM disputes sd JOIN orders so ON so.id = sd.order_id');
 expect(sql).toContain('sd.id::text = s.entity_id::text AND so.simulation_scope IS NULL');
 expect(sql).toContain('so.market_id = s.market_id');
 expect(sql).toContain("s.entity_type = 'order'");
 expect(sql).toContain("s.entity_type = 'parcel'");
});
