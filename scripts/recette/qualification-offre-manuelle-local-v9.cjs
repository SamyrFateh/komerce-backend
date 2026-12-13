'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {checkQualifiedPayment:check}=require('../../services/payment-qualified-supplier-guard');
const row={product_id:'p',_resolved_sku_id:'s',quantity:3,_fulfillment_source:'IMPORT'};
const client={query:async(sql,params)=>{assert(sql.includes('FROM order_items WHERE order_id=$1'));assert.deepEqual(params,['o']);return {rows:[row]};}};
const read=p=>fs.readFileSync(path.resolve(__dirname,'../../'+p),'utf8');
let n=0;async function ok(name,f){await f();n++;console.log('[VERT] '+name);}
(async()=>{
await ok('Commande relue depuis PostgreSQL',async()=>{const r=await check({client,orderId:'o',check:async p=>{assert.equal(p.client,client);assert.deepEqual(p.items,[row]);return {ok:true};}});assert(r.ok);});
await ok('Offre expiree refusee avant encaissement',async()=>{const refusal={ok:false,status:409,body:{reason:'OBSERVATION_EXPIRED'}};assert.deepEqual(await check({client,orderId:'o',check:async()=>refusal}),refusal);});
await ok('Commande vide refusee',async()=>{const r=await check({client:{query:async()=>({rows:[]})},orderId:'o',check:async()=>{throw Error('Unexpected');}});assert.equal(r.body.reason,'ORDER_ITEMS_REQUIRED');});
await ok('Erreur SQL non masquee',async()=>assert.rejects(check({client:{query:async()=>{throw Error('DB error');}},orderId:'o'}),/DB error/));
await ok('Cash par reference avant visa et cycle',()=>{const s=read('services/payment-cash-confirm.js'),i=s.indexOf('const qualifiedPayment = await checkQualifiedPayment');assert(i>s.indexOf('const order = rows[0]'));assert(i<s.indexOf('const control = await prepareCashConfirmation'));assert(s.includes('body: qualifiedPayment.body'));});
await ok('Cash comptoir avant insertion collecte',()=>{const s=read('services/cash-operations.js'),i=s.indexOf('const qualifiedPayment = await checkQualifiedPayment');assert(i>=0&&i<s.indexOf('INSERT INTO cash_collections'));assert(s.includes('cash_control_blocked: true'));});
await ok('Stripe avant creation ou reutilisation intent',()=>{const s=read('routes/payments.js'),i=s.indexOf('const qualifiedPayment = await checkQualifiedPayment');assert(i>=0&&i<s.indexOf('const result = await createStripeIntent'));assert(i<s.indexOf("router.post('/stripe/webhook'"));});
await ok('PayPal avant creation et capture',()=>{const s=read('routes/payments-paypal.js');const create=s.indexOf('const result = await createPaypalOrder');const capture=s.indexOf('const result = await capturePaypalOrder');const i=s.indexOf('const qualifiedPayment = await checkQualifiedPayment');assert(i>=0&&create>i&&capture>create);const creation=s.slice(i,create);assert(creation.includes('if (!qualifiedPayment.ok) return res.status(qualifiedPayment.status).json(qualifiedPayment.body);'));const capturePrefix=s.slice(create,capture);const guard=capturePrefix.indexOf("const qualifiedPayment = await require('../services/payment-qualified-supplier-guard').checkQualifiedPayment({client:db,orderId:order.id});");assert(guard>=0);assert(capturePrefix.slice(guard).includes('if (!qualifiedPayment.ok) return res.status(qualifiedPayment.status).json(qualifiedPayment.body);'));});
await ok('PayPal deja paye garde idempotence',()=>{const s=read('routes/payments-paypal.js');assert(s.includes("if (order.payment_status !== 'paid') {\n      const qualifiedPayment"));});
console.log('QUALIFIED_PREPAYMENT_TESTS_PASS='+n);
})().catch(e=>{console.error(e);process.exitCode=1;});
