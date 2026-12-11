/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const path=require('node:path');
const {spawnSync}=require('node:child_process');
test('local TCP guard permits only the two pinned addresses and never listens',()=>{
 const guard=path.resolve(__dirname,'../../scripts/recette/local/runner-network-guard.cjs');
 const code=`
 const assert=require('node:assert/strict');
 const net=require('node:net');
 let calls=0;
 net.Socket.prototype.connect=function(){calls++;return this;};
 require(${JSON.stringify(guard)});
 for(const port of [3917,5433]){
  new net.Socket().connect(port,'127.0.0.1');
  new net.Socket().connect({port,host:'127.0.0.1'});
 }
 for(const args of [[443,'1.1.1.1'],[3912,'127.0.0.1'],[5433,'localhost'],[3917,'::1'],[3917],[{path:'pipe',host:'127.0.0.1',port:3917}]]){
  assert.throws(()=>new net.Socket().connect(...args),{code:'LOCAL_NETWORK_DENIED'});
 }
 assert.equal(calls,4);
 assert.throws(()=>net.createServer().listen(3917,'127.0.0.1'),{code:'LOCAL_RUNNER_LISTEN_DENIED'});
 `;
 const result=spawnSync(process.execPath,['-e',code],{encoding:'utf8',timeout:5000});
 expect(result.error).toBeUndefined();
 expect(result.status).toBe(0);
});
