'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const referenceSha256 = '0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98';

function buildStock({html, js, ast, heading, list}) {
  if (sha(html) !== referenceSha256) throw Error('Stock : référence non conforme');
  const statements = ['panel','tabs','infoRows','businessTable'].map(name => {
    const matches = ast.program.body.filter(node => node.type === 'FunctionDeclaration' && node.id.name === name);
    if (matches.length !== 1) throw Error('Stock : déclaration ambiguë '+name);
    return {name, source:js.slice(matches[0].start,matches[0].end)};
  });
  const views = ast.program.body.flatMap(node => node.declarations || []).find(node => node.id.name === 'businessViews');
  const stock = views.init.properties.find(node => node.key.name === 'stock').value;
  const config = Object.fromEntries(stock.properties.filter(node => ['tabs','cols'].includes(node.key.name))
    .map(node => [node.key.name,node.value.elements.map(value => {
      if (value.type !== 'StringLiteral') throw Error('Stock : libellé dynamique');
      return value.value;
    })]));
  const transforms = {};
  function replace(name, key, before, after) {
    const statement = statements.find(item => item.name === name);
    const code = statement.output ?? statement.source;
    if (code.split(before).length !== 2) throw Error('Stock : transformation ambiguë '+key);
    statement.output = code.replace(before,after);
    transforms[key]=1;
  }
  replace('tabs','tab-csp','onclick="chooseTab(\'${t}\')"','data-stock-tab="${esc(t)}"');
  replace('businessTable','model-reader','const d=businessViews[page];if(!d)return null;','const d=config;');
  const tableBody = statements.find(item => item.name==='businessTable').source;
  const start = tableBody.indexOf('const filter=');
  if (start < 0 || !tableBody.endsWith('}')) throw Error('Stock : filtre de référence introuvable');
  replace('businessTable','rows-and-notice',tableBody.slice(start,-1),
    "return t+panel(tab,E.rows===null?'<p class=\"note\">Lecture indisponible pour ce périmètre.</p>':'<div data-stock-results>'+listTable(d.cols,E.rows)+'</div>')+(E.note?'<p class=\"domain-note\">'+esc(E.note)+'</p>':'');");
  const source = statements.map(item=>item.output??item.source).join('\n');
  if (/\sonclick=|businessViews|visibleMarkets\(/.test(source)) throw Error('Stock : modèle prototype restant');
  const generated = "'use strict';\n/* Généré depuis V43 R1. */\nwindow.V43StockView=function(E){let tab=E.tab;const esc=E.esc,config="+JSON.stringify(config)+";\n"+source+"\n"+list.code+"\nreturn {list:()=>`"+heading.template+"`+(E.rows===null?'':searchToolbar())+businessTable(),detail:()=>panel(esc(E.detailTitle),infoRows(E.detail)),rows:()=>listTable(config.cols,E.rows)};};\n";
  const runtime = fs.readFileSync(path.join(__dirname,'../v43-front/stock-read.js'),'utf8');
  return {
    'stock/index.html':'<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stock local &amp; invendus</title><link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"></head><body><main id="main"></main><script src="/dashboards/v43/stock/stock-reference.js"></script><script src="/dashboards/v43/stock/stock-read.js"></script></body></html>\n',
    'stock/stock-reference.js':generated,
    'stock/stock-read.js':runtime,
    'stock/provenance.json':JSON.stringify({destination:'stock',status:'partial',referenceSha256,
      statements:[...list.statements,...statements.map(item=>({selector:'fn:'+item.name,sha256:sha(item.source)})),{selector:'var:businessViews.stock',sha256:sha(js.slice(stock.start,stock.end))}],
      transforms,headingSha256:heading.sha256,titlesSha256:heading.titlesSha256,generatedSha256:sha(generated),readerSha256:sha(runtime)},null,1)+'\n'
  };
}

module.exports={buildStock};
