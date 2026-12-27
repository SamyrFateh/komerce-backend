'use strict';
/** @test-kind unit @test-runner jest @test-requires none
 * @brief V43 administrative communications: scope, immutable PDF and projection.
 */
const {createHash}=require('node:crypto');
const registry=require('../../services/documents/communications-registry');
const km='11111111-1111-4111-8111-111111111111';
const doc='22222222-2222-4222-8222-222222222222';
const client='33333333-3333-4333-8333-333333333333';
const pdf=Buffer.from('%PDF-1.4\nproof');
const hash=createHash('sha256').update(pdf).digest('hex');
test('deny missing delegated authority, malformed filters and foreign market before registry query',async()=>{
 const executor={query:jest.fn()};
 await expect(registry.list(executor,{marketIds:[]})).rejects.toMatchObject({status:403});
 await expect(registry.list(executor,{marketIds:[km],clientId:'not-a-uuid'})).rejects.toMatchObject({status:400});
 expect(executor.query).not.toHaveBeenCalled();
 executor.query.mockResolvedValue({rows:[]});
 await expect(registry.list(executor,{marketIds:[km],marketCode:'CG'})).rejects.toMatchObject({status:403});
 expect(executor.query).toHaveBeenCalledTimes(1);
});
test('stable identifier, SQL filters, no raw recipient, detail, content or authentication secret',async()=>{
 const executor={query:jest.fn().mockResolvedValueOnce({rows:[{id:km}]}).mockResolvedValueOnce({rows:[{total:2,records:[
  {id:'outbound:'+doc,kind:'notif',source_type:'outbound',event:'order_created',state:'sent',channel:'whatsapp',client_id:client,market_code:'KM',recipient:'SECRET',detail:{otp:'123456'},pdf_ready:true},
  {id:'inapp:'+doc,kind:'notif',source_type:'inapp',event:'order.available',state:'acknowledged',market_code:'KM',message:'SECRET'}
 ]}]})};
 const result=await registry.list(executor,{marketIds:[km],marketCode:'KM',clientId:client,orderReference:'K000001',from:'2026-11-01',to:'2026-12-01',limit:10,offset:0});
 expect(result.records[0]).toMatchObject({id:'outbound:'+doc,client_id:client,state:'sent',channel:'WhatsApp',pdf_ready:false});
 expect(result.records[1]).toMatchObject({source:'inapp',state:'acknowledged',channel:'In-app'});
 expect(JSON.stringify(result)).not.toMatch(/SECRET|123456|recipient|detail/);
 const [sql,args]=executor.query.mock.calls[1];expect(sql).toContain('market_id=ANY($1::uuid[])');expect(sql).toContain("COALESCE(event,'') NOT IN ('otp_sent','magic_link_sent')");expect(sql).toContain('client_id=$3');expect(sql).not.toMatch(/\bn\.recipient\b|\bn\.detail\b|\bn\.message\b/);
 expect(args).toEqual([[km],'KM',client,'K000001','2026-11-01','2026-12-01',10,0]);
});
test('unknown log event and state are not copied as raw content',()=>{
 const row=registry.normalize({id:'outbound:'+doc,kind:'notif',source_type:'outbound',event:'https://secret',state:'123456',channel:'secret'}, {canDownload:true});
 expect(row).toMatchObject({event:'Autre événement',state:'unknown',channel:'Non disponible',pdf_ready:false});
 expect(JSON.stringify(row)).not.toContain('secret');
});
test('private PDF only if materialized, exact document type and valid checksum',async()=>{
 const executor={query:jest.fn().mockResolvedValue({rows:[{pdf_content:pdf,pdf_sha256:hash}]})};
 expect(await registry.readPdf(executor,{marketIds:null,marketCode:null,id:'invoice:'+doc})).toEqual(pdf);
 const [sql,params]=executor.query.mock.calls[0];expect(sql).toContain('o.market_id=ANY($1::uuid[])');expect(sql).toContain('m.code=$2');expect(params).toEqual([null,null,doc]);expect(sql.trim()).toMatch(/^SELECT/);
 executor.query.mockResolvedValue({rows:[{pdf_content:pdf,pdf_sha256:'wrong'}]});
 expect(await registry.readPdf(executor,{marketIds:null,marketCode:null,id:'invoice:'+doc})).toBeNull();
 executor.query.mockClear();
 expect(await registry.readPdf(executor,{marketIds:null,marketCode:null,id:'outbound:'+doc})).toBeNull();
 expect(executor.query).not.toHaveBeenCalled();
});


test('client label only for a proven linked order in a market, never the recipient',()=>{
 const row={id:'outbound:'+doc,kind:'notif',source_type:'outbound',event:'order_created',client_id:client,market_code:'KM',order_reference:'K000001',client_name:'Client test',recipient:'SECRET'};
 expect(registry.normalize(row,{canDownload:false})).toMatchObject({client_name:'Client test'});
 for(const key of ['market_code','order_reference','client_id'])expect(registry.normalize({...row,[key]:null},{canDownload:false}).client_name).toBeNull();
 expect(JSON.stringify(registry.normalize(row,{canDownload:false}))).not.toContain('SECRET');
});
