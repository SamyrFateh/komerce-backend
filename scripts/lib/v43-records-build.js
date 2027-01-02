'use strict';

const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');

function buildRecords({html,js,ast,headings,list}){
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
  const labels={orders:['Synthèse','Articles','Paiements','Traçabilité'],clients:['Synthèse','Commandes','Historique']};
  for(const list of Object.values(labels)){
    const anchor="['"+list.join("','")+"']";
    if(!map.recordContent.includes(anchor))throw Error('Dossiers : onglets de référence absents');
  }
  const businessViews=ast.program.body.flatMap(node=>node.declarations||[]).find(node=>node.id.name==='businessViews');
  const clients=businessViews.init.properties.find(node=>node.key.name==='clients').value;
  const listTabs=clients.properties.find(node=>node.key.name==='tabs').value;
  const listCols=clients.properties.find(node=>node.key.name==='cols').value;
  const clientConfig=Object.fromEntries([['tabs',listTabs],['cols',listCols]].map(([key,node])=>[key,node.elements.map(item=>{
    if(item.type!=='StringLiteral')throw Error('Clients : libellé dynamique');
    return item.value;
  })]));
  const orderTabsAnchor = /tabs\(page==='relay'\?\[[^\]]+\]:(\['Toutes','Bloquées','Paiement en attente','Historique'\])\)/g;
  const orderTabMatches = [...js.matchAll(orderTabsAnchor)];
  if (orderTabMatches.length !== 1) throw Error('Commandes : onglets de référence absents ou ambigus');
  const orderTabs = orderTabMatches[0][1].match(/'[^']+'/g).map(item => item.slice(1, -1));
  const headingCode='const headings={orders:()=>`'+headings.orders.template+'`,clients:()=>`'+headings.clients.template+'`};';
  const code="'use strict';\n/* Généré depuis V43 R1. */\nwindow.V43RecordsView=function(E){let tab=E.tab;const esc=E.esc;\n"+
    ['panel','table','tabs','infoRows'].map(key=>map[key]).join('\n')+
    '\n'+headingCode+'\n'+list.code+'\nreturn {heading:headings[E.id],panel,table,tabs,infoRows,listTable,searchToolbar,clientConfig:'+JSON.stringify(clientConfig)+',orderTabs:'+JSON.stringify(orderTabs)+',labels:'+JSON.stringify(labels)+'};};\n';
  const runtime=fs.readFileSync(path.join(__dirname,'../v43-front/records-read.js'),'utf8');
  const files={'records/records-reference.js':code,'records/records-read.js':runtime};
  files['clients/clients-case-actions.js']=fs.readFileSync(path.join(__dirname,'../v43-front/clients-case-actions.js'),'utf8');
  // Demandes clientes : une seule source (canonique), servie aussi sous la page Clients.
  files['clients/client-requests.js']=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/js/client-requests.js'),'utf8');
  files['clients/client-requests.css']=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/client-requests.css'),'utf8')
    +fs.readFileSync(path.join(__dirname,'../v43-front/clients-requests.css'),'utf8');
  files['clients/clients-requests.js']=fs.readFileSync(path.join(__dirname,'../v43-front/clients-requests.js'),'utf8');
  for(const id of ['orders','clients']){
    const title=id==='orders'?'Commandes':'Clients';
    files[id+'/index.html']='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+title+'</title><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body data-destination="'+id+'"><main id="main"></main><script src="/dashboards/v43/records/records-reference.js"></script><script src="/dashboards/v43/records/records-read.js"></script>'+(id==='clients'?'<link rel="stylesheet" href="/dashboards/v43/clients/client-requests.css"><script src="/dashboards/v43/clients/client-requests.js"></script><script src="/dashboards/v43/clients/clients-requests.js"></script><script src="/dashboards/v43/clients/clients-case-actions.js"></script>':'')+'</body></html>\n';
    files[id+'/provenance.json']=JSON.stringify({destination:id,status:'partial',referenceSha256,statements:[...statements.map(({name,source})=>({selector:'fn:'+name,sha256:sha(source)})),...list.statements,{selector:'var:businessViews.clients',sha256:sha(js.slice(clients.start,clients.end))}],transforms,headingSha256:headings[id].sha256,titlesSha256:headings[id].titlesSha256,generatedSha256:sha(code),readerSha256:sha(runtime)},null,1)+'\n';
  }
  return files;
}
module.exports={buildRecords};
