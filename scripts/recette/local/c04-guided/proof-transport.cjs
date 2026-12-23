/** @komerce-arch-lite
 * @role c04-guided-proof-transport
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose P16-only transport double for the proof-image storage API (AGENTS 7.0.1): exact upload/delete endpoints answered locally, every other request untouched and still denied by the P16 network guard. Business engine, rights and PostgreSQL are never mocked.
 * @impact-areas recette, safety
 */
'use strict';
const crypto=require('node:crypto');
const UPLOAD='https://upload.imagekit.io/api/v1/files/upload',FILES='https://api.imagekit.io/v1/files/';
/** Loaded by --require in the P16 server only: refuses to arm anywhere else. */
function armed(env=process.env){
 try{
  const u=new URL(env.DATABASE_URL);
  return env.NODE_ENV==='test'&&env.KOMERCE_ENV==='test'&&String(env.PORT)==='3918'&&(env.KOMERCE_LOCAL_V44_ONLY==='1'||env.KOMERCE_LOCAL_RECIPE_ENABLED==='1')
   &&u.hostname==='127.0.0.1'&&u.port==='5433'&&u.pathname==='/komerce_p16_test'
   &&env.IMAGEKIT_PRIVATE_KEY==='LOCAL-RECIPE-NO-NETWORK'&&!Object.keys(env).some(k=>k.startsWith('RAILWAY_')&&env[k]);
 }catch{return false;}
}
async function reply(url,options={}){
 const target=String(url&&url.url||url),method=String(options.method||'GET').toUpperCase();
 const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
 if(target===UPLOAD&&method==='POST'&&options.body instanceof FormData){
  const file=options.body.get('file');if(!file||typeof file.arrayBuffer!=='function')return json(400,{message:'file'});
  const sha=crypto.createHash('sha256').update(Buffer.from(await file.arrayBuffer())).digest('hex');
  return json(200,{url:'https://ik.imagekit.io/recette-locale-fictive/'+sha+'.png',fileId:'local-'+sha.slice(0,24)});
 }
 if(target.startsWith(FILES+'local-')&&method==='DELETE')return new Response(null,{status:204});
 return null;
}
function install(env=process.env,scope=globalThis){
 if(!armed(env))return false;
 const original=scope.fetch;
 const marker=env.KOMERCE_C04_TRANSPORT_MARKER;if(marker)require('node:fs').writeFileSync(marker,JSON.stringify({pid:process.pid,port:3918,transport:'C04_PROOF'}));
 scope.fetch=async(url,options)=>(await reply(url,options))||original(url,options);
 return true;
}
if(require.main!==module)install();
module.exports={armed,reply,install,UPLOAD};
