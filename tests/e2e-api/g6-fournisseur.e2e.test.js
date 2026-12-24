'use strict';
/** @test-kind e2e
 * @test-runner jest
 * @test-requires postgres
 * N34: service réel, contraintes PostgreSQL réelles, rollback des fixtures.
 */
const {describeE2E,uuid,tag,assertTestDatabase}=require('../helpers/e2eDbKit');
const {ensureCentralHubSupplier,resolveCatalogSupplier}=require('../../services/suppliers/central-hub-supplier');
describeE2E('G6 N34 — identité fournisseur central et sélection explicite',({db})=>{
  it('G6 N34 — identité unique, protégée et vendeur réel conservé',async()=>{
    if(!['127.0.0.1','localhost','::1','[::1]'].includes(assertTestDatabase().host))throw new Error('Loopback only');
    const tx=await db.getClient();
    try{
      await tx.query('BEGIN');
      const hub=await ensureCentralHubSupplier(tx);
      expect(hub).toMatchObject({name:'Fournisseur central Hub',platform:'local',owner_scope:'hub',system_key:'central_hub',auto_order:false,is_active:true,deleted_at:null});
      const debt=async()=> (await tx.query('SELECT count(*)::int AS n FROM purchase_orders WHERE supplier_id=$1',[hub.id])).rows[0].n;
      const before=await debt();
      expect((await ensureCentralHubSupplier(tx)).id).toBe(hub.id);
      expect((await resolveCatalogSupplier(tx,{})).id).toBe(hub.id);
      for(const sql of ["UPDATE suppliers SET is_active=false WHERE id=$1","UPDATE suppliers SET name='G6 invalid' WHERE id=$1","DELETE FROM suppliers WHERE id=$1"]){
        await tx.query('SAVEPOINT n34');
        try{await expect(tx.query(sql,[hub.id])).rejects.toThrow(/CENTRAL_HUB_SUPPLIER_IMMUTABLE/);}
        finally{await tx.query('ROLLBACK TO SAVEPOINT n34');await tx.query('RELEASE SAVEPOINT n34');}
      }
      const real=uuid(),name=tag('G6-vendeur');
      await tx.query("INSERT INTO suppliers(id,name,platform,is_active) VALUES($1,$2,'local',true)",[real,name]);
      expect((await resolveCatalogSupplier(tx,{supplierId:real})).id).toBe(real);
      expect((await resolveCatalogSupplier(tx,{supplierName:name})).id).toBe(real);
      await tx.query('UPDATE suppliers SET is_active=false WHERE id=$1',[real]);
      await expect(resolveCatalogSupplier(tx,{supplierId:real})).rejects.toMatchObject({code:'CATALOG_SUPPLIER_INVALID'});
      expect(await debt()).toBe(before);
      const {rows}=await tx.query("SELECT id FROM suppliers WHERE system_key='central_hub'");
      expect(rows).toEqual([{id:hub.id}]);
      expect(await ensureCentralHubSupplier(tx)).toEqual(hub);
    }finally{await tx.query('ROLLBACK');tx.release();}
  });
});
