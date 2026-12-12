/** @komerce-arch-lite
 * @role g6-local-c04-fixture-admission
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Read-only exact C04 fixture inspection.
 * @impact-areas recette, sourcing, purchasing, safety
 */
'use strict';
const check=(v,code)=>{if(!v)throw Error(code)};
const shared=require('../../../services/g6-local-c04-qualified-fixtures');
async function inspect({db,req,env,identity}){
 const [target]=(await db.query("SELECT current_database() name,host(inet_server_addr()) host,inet_server_port() port,current_setting('transaction_read_only') ro")).rows;
 check(target?.name==='komerce_m06_test'&&target.host==='127.0.0.1'&&Number(target.port)===5433&&target.ro==='on','LOCAL_C04_READ_ONLY_LOCAL_REQUIRED');
 const {computeDbFingerprint}=req('./services/target-identity');
 const f=await computeDbFingerprint(db);check(f.database===target.name&&f.fingerprint===identity.db_fingerprint,'LOCAL_C04_DB_FINGERPRINT_DRIFT');
 const units=(await req('./services/g6-local-c04-qualified-fixtures').readTriplet(db,env)).map(({product_id,sku_id,supplier_id,canonical_unit_id,supplier_unit_ref,quantity,unit_price,currency})=>({product_id,sku_id,supplier_id,canonical_unit_id,supplier_unit_ref,quantity,unit_price,currency}));
 const end=await computeDbFingerprint(db);check(end.database===target.name&&end.fingerprint===identity.db_fingerprint,'LOCAL_C04_DB_FINGERPRINT_DRIFT');
 return {status:'SYNTHETIC_TRIPLET_QUALIFIED_READ_ONLY',market:'KM',units,expected_purchase_orders:3,scope:'FIXTURE_ADMISSION_ONLY',runtime_admitted:false,execution_authorized:false,external_effects:false};
}
module.exports={configuredSkuIds:shared.configuredSkuIds,assertTriplet:shared.assertTriplet,assertEvidence:shared.assertEvidence,inspect};
