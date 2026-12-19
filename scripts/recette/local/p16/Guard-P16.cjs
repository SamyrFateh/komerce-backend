/** @komerce-arch-lite
 * @role g6-local-recipe-network-guard-p16
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Restrict P16 runner TCP connections to the loopback HTTP and PostgreSQL ports of the P16 registry entry; the other target is refused; never listen.
 * @impact-areas recette, safety
 */
'use strict';
const net=require('node:net');
const {allowedConnect}=require('../orchestrator/target-registry.cjs');
const original=net.Socket.prototype.connect;
function allowed(args){
 const a=Array.isArray(args[0])?args[0]:args;
 const o=a[0];
 const port=o&&typeof o==='object'?o.port:o;
 const host=o&&typeof o==='object'?o.host:a[1];
 return allowedConnect('P16',host,port)&&!(o&&o.path);
}
net.Socket.prototype.connect=function(...args){
 if(!allowed(args))throw Object.assign(Error('LOCAL_NETWORK_DENIED'),{code:'LOCAL_NETWORK_DENIED'});
 return original.apply(this,args);
};
net.Server.prototype.listen=function(){throw Object.assign(Error('LOCAL_RUNNER_LISTEN_DENIED'),{code:'LOCAL_RUNNER_LISTEN_DENIED'});};
module.exports={allowed};
