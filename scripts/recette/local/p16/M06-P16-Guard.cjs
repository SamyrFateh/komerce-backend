/** @komerce-arch-lite
 * @role g6-local-recipe-network-guard-m06-on-p16
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose --require guard of the M06-on-P16 replay and of its child processes: loopback HTTP+PG of the P16 registry entry only, never listen, installs the in-memory retargeting loader.
 * @impact-areas recette, safety
 */
'use strict';
const net=require('node:net');
const {allowedConnect}=require('../orchestrator/target-registry.cjs');
require('../orchestrator/m06-on-p16.cjs').installLoader();
const original=net.Socket.prototype.connect;
function allowed(args){
 const a=Array.isArray(args[0])?args[0]:args;const o=a[0];
 const port=o&&typeof o==='object'?o.port:o,host=o&&typeof o==='object'?o.host:a[1];
 return allowedConnect('P16',host,port)&&!(o&&o.path);
}
net.Socket.prototype.connect=function(...args){
 if(!allowed(args))throw Object.assign(Error('LOCAL_NETWORK_DENIED'),{code:'LOCAL_NETWORK_DENIED'});
 return original.apply(this,args);
};
net.Server.prototype.listen=function(){throw Object.assign(Error('LOCAL_RUNNER_LISTEN_DENIED'),{code:'LOCAL_RUNNER_LISTEN_DENIED'});};
module.exports={allowed};
