'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const EXPECTED='0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98';
const declarations=['slStatus','slBtn','slTag','slPanel','slKV'];
const functions=['slTable','slMetric','slOverview','slPassages','slSourcesView','slSourceDetail'];
function buildSourcing({html,js,ast}) {
 if(sha(html)!==EXPECTED)throw Error('Sourcing: frozen reference required');
 const body=ast.program.body;
 const picked=[...declarations.map(name=>({name,type:'VariableDeclaration'})),...functions.map(name=>({name,type:'FunctionDeclaration'}))].map(({name,type})=>{
  const hits=body.filter(n=>n.type===type&&(type==='FunctionDeclaration'?n.id.name===name:n.declarations.length===1&&n.declarations[0].id.name===name));
  if(hits.length!==1)throw Error(name+': '+hits.length+' statements');
  return {name,source:js.slice(hits[0].start,hits[0].end)};
 });
 const applied={};
 const replace=(name,from,to,n=1)=>{const entry=picked.find(x=>x.name===name);const count=entry.output.split(from).length-1;if(count!==n)throw Error(name+' transform '+from+': '+count);entry.output=entry.output.split(from).join(to);applied[name+':'+from]=count;};
 for(const x of picked)x.output=x.source;
 replace('slBtn','onclick="${fn}" ${disabled?\'disabled\':\'\'}','${E.attrs(fn,disabled)}');
 replace('slMetric','onclick="${fn}"','${E.attrs(fn)}');
 replace('slMetric','${n}','${esc(n??E.NP)}');
 replace('slOverview','onclick="${v===\'source\'?'+String.fromCharCode(96)+'slPush(\'source\',{source:\'${r.source}\'})'+String.fromCharCode(96)+':v===\'population\'?"slPush(\'population\',{kind:\'received\'})":'+String.fromCharCode(96)+'slPush(\'${v}\')'+String.fromCharCode(96)+'}"','${E.flowAttrs(v,r.source)}');
 replace('slOverview','c.ready>c.handoff','Number.isFinite(c.ready)&&Number.isFinite(c.handoff)&&c.ready>c.handoff');
 replace('slOverview',"c.action?slPanel","c.action&&r.items.length?slPanel");
 replace('slOverview',
  "r.items.filter(i=>i.action).map(i=>[esc(i.name),esc(i.reason),i.action==='source'?slBtn('Corriger la donnée source',`slPush('item',{item:'${i.ref}'})`):slBtn('Consulter le dossier',`slPush('item',{item:'${i.ref}'})`)])",
  "r.items.map(i=>[esc(i.name),esc(i.reason),E.actionLink(i)])");
 replace('slOverview',"esc(slStatus[r.status]||r.status)","esc(slStatus[r.status]||r.status||E.NP)");
 replace('slOverview',"['Certification fournisseur','Non projeté']","['Certification fournisseur',r.runtime]");
 replace('slOverview','Le verdict du serveur ne sera jamais déduit des compteurs de la maquette.','Verdict et compteurs fournis par le serveur.');
 replace('slPassages','onchange="sl.filter=this.value;render()"','data-sl-filter="filter"');
 replace('slPassages','onchange="sl.status=this.value;render()"','data-sl-filter="status"');
 replace('slPassages','onchange="sl.q=this.value;render()"','maxlength="120"');
 replace('slPassages','value="${s.ref}"','value="${esc(s.ref)}"');
 replace('slPassages','${slStatus[k]}','${esc(slStatus[k])}');
 replace('slPassages','c.received,c.ready,c.discarded,c.action,c.handoff','... [c.received,c.ready,c.discarded,c.action,c.handoff].map(v=>esc(v??E.NP))');
 replace('slSourcesView',"slStatus[s.state],s.on?'ok':''","slStatus[s.state]||s.state||E.NP,s.on===true?'ok':''");
 replace('slSourcesView',"s.ready?'Prête (simulation)':'À vérifier'","s.verified===true?'Vérifiée':s.verified===false?'À vérifier':E.NP");
 replace('slSourcesView',"s.on?'ON · Arrêter':'OFF · Activer'","s.on===true?'ON · Arrêter':s.on===false?'OFF · Activer':E.NP");
 replace('slSourceDetail',"['État',slStatus[s.state]]","['État',slStatus[s.state]||s.state]");
 replace('slSourceDetail',"s.on?'ON':'OFF'","s.on===true?'ON':s.on===false?'OFF':E.NP");
 replace('slSourceDetail','aucune capacité fournisseur réelle n’est présumée dans cette maquette.','aucune capacité fournisseur n’est présumée.');
 const code=picked.map(x=>x.output).join('\n');
 if(/\son(?:click|change|submit|keydown)=|localStorage|indexedDB|simulation|slFixtures/.test(code))throw Error('Sourcing: residual prototype handler');
 const generated="/* Generated from frozen V43 R1. */\n(function(root){'use strict';root.V43SourcingReference=function(E){const {esc,sl,slRuns,slSources}=E,slRun=()=>E.selected,slSource=()=>E.source,slCounts=r=>r.counts;\n"+code+"\nreturn {overview:slOverview,passages:slPassages,sources:slSourcesView,source:slSourceDetail,panel:slPanel,table:slTable,kv:slKV,button:slBtn};};})(window);\n";
 const runtime=fs.readFileSync(path.join(__dirname,'../v43-front/sourcing-read.js'),'utf8');
 const page='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Sourcing Live</title><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><script src="/dashboards/v43/sourcing/sourcing-reference.js"></script><script src="/dashboards/v43/sourcing/sourcing-read.js"></script></body></html>\n';
 const tools=fs.readFileSync(path.join(__dirname,'../v43-front/sourcing-tools.js'),'utf8');
 const style=['operations-workspace','import-runtime','sourcing-finish-v5']
   .map(name=>'<link rel="stylesheet" href="/dashboards/canonical/css/'+name+'.css">').join('');
 const dependencies=['primitives','import-runtime','sourcing-workspace']
   .map(name=>'<script src="/dashboards/canonical/js/'+name+'.js"></script>').join('');
 const toolsPage='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Komerce — Actions Sourcing</title>'
   +'<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css">'+style+'</head>'
   +'<body><nav aria-label="Actions Sourcing"><a href="./index.html">Retour à Sourcing Live</a> · <a href="./tools.html?view=sources">Sources</a> · <a href="./tools.html?mode=manual">Import manuel</a> · <a href="./tools.html?tab=candidates">Candidats</a> · <a href="./tools.html?mode=partners">Fournisseurs</a> · <a href="./tools.html?tab=portfolio">Portefeuille</a></nav><main id="sourcing-tools"></main>'
   +dependencies+'<script src="/dashboards/v43/sourcing/sourcing-tools.js"></script></body></html>\n';
 return {'sourcing/index.html':page,'sourcing/tools.html':toolsPage,'sourcing/sourcing-tools.js':tools,'sourcing/sourcing-reference.js':generated,'sourcing/sourcing-read.js':runtime,'sourcing/provenance.json':JSON.stringify({destination:'sourcing',status:'partial',referenceSha256:EXPECTED,statements:picked.map(x=>({name:x.name,referenceSha256:sha(x.source)})),transforms:applied,generatedSha256:sha(generated),readerSha256:sha(runtime),pageSha256:sha(page),toolsPageSha256:sha(toolsPage),toolsSha256:sha(tools)},null,1)+'\n'};
}
module.exports={buildSourcing};
