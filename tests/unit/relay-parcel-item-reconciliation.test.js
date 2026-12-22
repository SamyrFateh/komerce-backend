'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {projectRelayReceiptToClientParcels: project}=require('../../services/relay-parcel-item-reconciliation');
function client(shipped, received, parcels){return {query:jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{physically_shipped:shipped,attested_received:received}]}).mockResolvedValueOnce({rows:parcels}).mockResolvedValue({rows:[]})};}
const parcel={id:'p',quantity:3,qty_packed:3,qty_shipped:0,qty_received:0};
test('projects only physically shipped quantities',async()=>{const c=client(2,3,[parcel]);expect(await project(c,'i')).toEqual({projected_received:2,parcels_updated:1});expect(c.query.mock.calls[3][1]).toEqual(['p',2,2]);});
test('refuses missing packing proof without update',async()=>{const c=client(2,1,[{...parcel,qty_packed:1}]);await expect(project(c,'i')).rejects.toMatchObject({code:'RELAY_PARCEL_PACKING_PROOF_MISSING'});expect(c.query).toHaveBeenCalledTimes(3);});
test('refuses regression without update',async()=>{const c=client(1,1,[{...parcel,qty_shipped:2,qty_received:2}]);await expect(project(c,'i')).rejects.toMatchObject({code:'RELAY_PARCEL_RECEIPT_REGRESSION'});expect(c.query).toHaveBeenCalledTimes(3);});
