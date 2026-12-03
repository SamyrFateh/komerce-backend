'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');

function buildRecords({html,js,ast,headings}){
  const referenceSha256=sha(html);
  if(referenceSha256!=='0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98')throw Error('Dossiers : référence non conforme');
  const statements=['panel','table','tabs','infoRows','recordContent'].map(name=>{
    const nodes=ast.program.body.filter(node=>node.type==='FunctionDeclaration'&&node.id.name===name);
    if(nodes.length!==1)throw Error('Dossiers : déclaration ambiguë '+name);
    return {name,source:js.slice(nodes[0].start,nodes[0].end)};
  });
  const map=Object.fromEntries(statements.map(({name,source})=>[name,source]));
  const transforms={};
  function replace(name,key,before,after){
    if(map[name].split(before).length!==2)throw Error('Dossiers : transformation ambiguë '+key);
    map[name]=map[name].replace(before,after);
    transforms[key]=1;
  }
  replace('tabs','tab-csp','onclick="chooseTab(\'${t}\')"','data-record-tab="${esc(t)}"');
  replace('table','remove-prototype-drawer',' data-open onclick="detail(${i})"','');
  replace('table','escape-headings','<th>${c}</th>','<th>${esc(c)}</th>');
  replace('table','record-open',"${r.map(c=>`<td>${esc(c)}</td>`).join('')}</tr>",
    "${r.map(c=>`<td>${esc(c)}</td>`).join('')}${E.list&&E.canOpen(i)?`<td><button class=\"open-row\" data-record-row=\"${i}\">Ouvrir ↗</button></td>`:E.list?'<td>—</td>':''}</tr>");
  const labels={orders:['Synthèse','Articles','Paiements','Traçabilité'],clients:['Synthèse','Commandes','Historique']};
  for(const list of Object.values(labels)){
    const anchor="['"+list.join("','")+"']";
    if(!map.recordContent.includes(anchor))throw Error('Dossiers : onglets de référence absents');
  }
  const headingCode='const headings={orders:()=>`'+headings.orders.template+'`,clients:()=>`'+headings.clients.template+'`};';
  const code="'use strict';\n/* Généré depuis V43 R1. */\nwindow.V43RecordsView=function(E){let tab=E.tab;const esc=E.esc;\n"+
    ['panel','table','tabs','infoRows'].map(key=>map[key]).join('\n')+
    '\n'+headingCode+'\nreturn {heading:headings[E.id],panel,table,tabs,infoRows,labels:'+JSON.stringify(labels)+'};};\n';
  const runtime=fs.readFileSync(path.join(__dirname,'../v43-front/records-read.js'),'utf8');
  const files={'records/records-reference.js':code,'records/records-read.js':runtime};
  for(const id of ['orders','clients']){
    const title=id==='orders'?'Commandes':'Clients';
    files[id+'/index.html']='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body data-destination="'+id+'"><main id="main"></main><script src="/dashboards/v43/records/records-reference.js"></script><script src="/dashboards/v43/records/records-read.js"></script></body></html>\n';
    files[id+'/provenance.json']=JSON.stringify({destination:id,status:'partial',referenceSha256,statements:statements.map(({name,source})=>({selector:'fn:'+name,sha256:sha(source)})),transforms,headingSha256:headings[id].sha256,titlesSha256:headings[id].titlesSha256,generatedSha256:sha(code),readerSha256:sha(runtime)},null,1)+'\n';
  }
  return files;
}
module.exports={buildRecords};
