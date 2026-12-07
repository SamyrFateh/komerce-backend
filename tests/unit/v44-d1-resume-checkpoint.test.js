'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {waitForCredentialBoundary,assertReceivedCheckpoint}=require('../../scripts/recette/canonical/v44-d1-resume-checkpoint');
test('waits across credential change second before login',async()=>{
 const read=jest.fn().mockResolvedValueOnce({credentials_changed_at:'2026-12-07T14:00:00.500Z',db_now:'2026-12-07T14:00:00.900Z'}).mockResolvedValueOnce({credentials_changed_at:'2026-12-07T14:00:00.500Z',db_now:'2026-12-07T14:00:01.001Z'});const pause=jest.fn(async()=>{});
 await waitForCredentialBoundary(read,pause);
 expect(pause.mock.calls).toEqual([[1100],[300]]);expect(read).toHaveBeenCalledTimes(2);
});
test('refuses missing, invalid or unchanged credential boundary',async()=>{
 const pause=async()=>{};
 await expect(waitForCredentialBoundary(async()=>({db_now:new Date()}),pause)).rejects.toThrow('CREDENTIAL_CHANGE_TIMESTAMP_REQUIRED');
 await expect(waitForCredentialBoundary(async()=>({credentials_changed_at:'invalid',db_now:'invalid'}),pause)).rejects.toThrow('CREDENTIAL_DB_CLOCK_INVALID');
 await expect(waitForCredentialBoundary(async()=>({credentials_changed_at:'2026-12-07T14:00:00.500Z',db_now:'2026-12-07T14:00:00.900Z'}),pause)).rejects.toThrow('CREDENTIAL_SECOND_BOUNDARY_NOT_REACHED');
});
const order={box:'box',ref:'D1',buyer:{relais_id:'relay'},qty:2},relay={id:'actor'},receipt={box_unit_id:'box',relais_id:'relay',received_by:'actor',proof_ref:'SIM-STAGING-D1-D1-relay-receipt',incident_id:null,expected_qty:2,received_qty:2},parcel={status:'available',shipped:2,collected:0};
test('reattests exact receipt with available parcel without a write',()=>{
 expect(()=>assertReceivedCheckpoint(order,relay,[receipt],parcel)).not.toThrow();
});
test.each([['box_unit_id','other'],['relais_id','other'],['received_by','other'],['proof_ref','other'],['incident_id','incident'],['expected_qty',3],['received_qty',1]])('rejects altered receipt %s',(key,value)=>{
 expect(()=>assertReceivedCheckpoint(order,relay,[{...receipt,[key]:value}],parcel)).toThrow('EXACT_PREVIOUS_RELAY_RECEIPT_REQUIRED');
});
test('refuses absent, duplicate or already-collected receipt checkpoint',()=>{
 expect(()=>assertReceivedCheckpoint(order,relay,[],parcel)).toThrow('PREVIOUS_RELAY_RECEIPT_REQUIRED');
 expect(()=>assertReceivedCheckpoint(order,relay,[receipt,receipt],parcel)).toThrow('RECEIPT_QUANTITY_DRIFT');
 expect(()=>assertReceivedCheckpoint(order,relay,[receipt],{...parcel,collected:1})).toThrow('PARCEL_ALREADY_COLLECTED');
 expect(()=>assertReceivedCheckpoint(order,relay,[receipt],{...parcel,status:'collected'})).toThrow('PARCEL_NOT_AVAILABLE');
});

// Contract across the issue trigger, business recipe and the exact-SHA reader guard.
test('authorized pickup resume uses one exact trigger and the admin-only stage reader',()=>{
 const fs=require('node:fs');const path=require('node:path');const root=path.resolve(__dirname,'../..');
 const read=p=>fs.readFileSync(path.join(root,p),'utf8');
 const title='[staging-op] v44-dashboard-d1-authorized-pickup-resume-815504dc';
 const business=read('scripts/recette/v44-dashboard-d1-consolidated.js');
 const readers=read('scripts/recette/v44-dashboard-parallel-readonly.js');
 const workflow=read('.github/workflows/staging-v44-dashboard-d1-consolidated.yml');
 expect(business).toContain("const TITLE='"+title+"'");
 expect(readers.split('\\n').find(x=>x.startsWith('const consolidated='))||readers).toContain("'"+title+"'");
 expect(workflow).toContain("github.event.issue.title == '"+title+"'");
 expect(business).not.toContain("stage(y,relay,'relay_received')");
 expect(business).toContain("await stage(y,admin,y.target==='in_transit'?'in_transit':'relay_received')");
 expect(business).toContain('assertReceivedCheckpoint(y,relay,receipts,await parcel(y))');
});
