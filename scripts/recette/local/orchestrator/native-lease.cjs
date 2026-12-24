'use strict';
// Reservation native d'un dossier (bail de tache relay_cash / relay_sav / ...), generique pour tous les parcours.
// - Ticket reseau strict : POST /api/relay/task-leases/<kind>/<reference> avec {operation} exact, meme acteur, meme dossier,
//   quotas par operation (claim 1, release 1, renew borne). Jamais d'en-tete injecte, jamais de verrou supprime :
//   c'est le bridge V44 qui porte X-Hub-Task-Session ; la recette ne fait que cliquer « Prendre en charge ».
const KINDS=new Set(['relay_cash','relay_sav']);
const LIMITS=Object.freeze({claim:1,release:1,renew:6});
function leasePath(kind,reference){return '/api/relay/task-leases/'+encodeURIComponent(kind)+'/'+encodeURIComponent(reference);}
function makeLeaseTicket({kind,reference,actorId,market,stepId}){
 if(!KINDS.has(kind)||!/^[A-Z]{2}-[A-Z0-9-]+$/.test(String(reference||''))||!actorId||!market||!stepId)throw Error('P16_LEASE_TICKET_INVALID');
 return {kind,reference,actorId,market,stepId,path:leasePath(kind,reference),used:{claim:0,release:0,renew:0},active:true};
}
function allowLease(t,{method,pathname,search,body,actorId,market}){
 if(!t||!t.active||method!=='POST'||pathname!==t.path||search||actorId!==t.actorId||market!==t.market)return false;
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1)return false;
 const op=body.operation;if(!Object.prototype.hasOwnProperty.call(LIMITS,op)||t.used[op]>=LIMITS[op])return false;
 if(op!=='claim'&&t.used.claim===0)return false;
 t.used[op]+=1;return true;
}
// Geste natif : la barre de reservation du dossier exact, clic « Prendre en charge », attente de « Pris en charge par vous ».
async function claimNative({scope,kind,reference,click,timeout=20000}){
 const bar=scope.locator('[data-v44-relay-order-lease='+JSON.stringify(kind)+']').first();
 await bar.waitFor({state:'visible',timeout});
 if((await bar.getAttribute('data-mine'))==='true')return bar;
 if((await bar.getAttribute('data-occupied'))==='true')throw Error('P16_LEASE_HELD_BY_OTHER_'+kind);
 const b=bar.locator('[data-v44-order-claim]');await b.waitFor({state:'visible',timeout});
 await click(b);
 const t0=Date.now();while(Date.now()-t0<timeout){if((await bar.getAttribute('data-mine'))==='true')return bar;await new Promise(r=>setTimeout(r,250));}
 throw Error('P16_LEASE_CLAIM_NOT_CONFIRMED_'+kind);
}
// Apres l'ecriture, le bridge libere seul le dossier : on attend la liberation (jamais forcee).
async function awaitReleased({scope,kind,ticket,timeout=15000}){
 const bar=scope.locator('[data-v44-relay-order-lease='+JSON.stringify(kind)+']').first();
 const t0=Date.now();while(Date.now()-t0<timeout){if(ticket.used.release>=1||(await bar.count()&&(await bar.getAttribute('data-mine'))!=='true'))return true;await new Promise(r=>setTimeout(r,250));}
 return false;
}
module.exports={KINDS,LIMITS,leasePath,makeLeaseTicket,allowLease,claimNative,awaitReleased};
