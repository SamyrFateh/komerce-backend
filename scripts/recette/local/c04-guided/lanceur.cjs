/** @komerce-arch-lite
 * @role c04-certification-launcher-builder
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Builds the single downloadable PowerShell launcher: the reviewed certification modules embedded with their SHA-256, nothing downloaded at run time.
 * @db-read none
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),{sha}=require('./model.cjs');
const FILES=['model.cjs','oracles.cjs','prepare.cjs','server.cjs','gestes.cjs','autopilot.cjs'];
function build(dir=__dirname){
 const lines=FILES.map(f=>{const b=fs.readFileSync(path.join(dir,f));return ` '${f}'=@('${sha(b)}','${zlib.gzipSync(b,{level:9}).toString('base64')}')`;});
 const text=fs.readFileSync(path.join(dir,'Komerce-Certification.ps1'),'utf8');if(!text.includes('#__PAYLOAD__'))throw Error('CERT_GABARIT_INVALIDE');
 return text.replace('#__PAYLOAD__',()=>lines.join('\n')).replace(/\r?\n/g,'\r\n');
}
if(require.main===module){const out=process.argv[2];if(!out)throw Error('CERT_SORTIE_ABSENTE');fs.writeFileSync(out,build());console.log(out);}
module.exports={build,FILES};
