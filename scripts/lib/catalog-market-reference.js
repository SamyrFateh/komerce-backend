'use strict';
// Extraction of the catalogue-only branch and the exact global shell body.
// Works with Acorn and Babel ASTs. No simulated row ever enters the output.
const sha=s=>require('node:crypto').createHash('sha256').update(s).digest('hex');
function extract(js,ast){
 const body=ast.program?ast.program.body:ast.body, src=n=>js.slice(n.start,n.end), picked=[];const applied={};
 const take=(id,n)=>{if(!n)throw Error('Missing '+id);picked.push({selector:id,referenceSha256:sha(src(n))});return n;};
 const one=(id,pred)=>{const a=body.filter(pred);if(a.length!==1)throw Error(id+': '+a.length+' statements');return take(id,a[0]);};
 const fn=n=>one('fn:'+n,x=>x.type==='FunctionDeclaration'&&x.id.name===n);
 const rep=(s,id,from,to)=>{let n=s.split(from).length-1;if(n!==1)throw Error(id+': '+n+' occurrences');applied[id]=n;return s.replace(from,()=>to);};
 const panel=src(fn('panel'));
 const tabs=rep(src(fn('tabs')),'market-tab','onclick="chooseTab(\'${t}\')"','data-catalog-read="market-tab" data-catalog-tab="${esc(t)}"');
 const qtable=rep(src(fn('qtable')),'market-empty','Aucun dossier dans ce périmètre.','${esc(E.empty(tab))}');
 const domain=fn('domainV4');
 const config=domain.body.body[0].declarations[0].init;
 const cats=config.properties.filter(p=>p.key.name==='catalog');if(cats.length!==1)throw Error('catalog config count');
 const tabArray=take('domainV4:catalog:tabs',cats[0].value.elements[0]);
 const ret=domain.body.body.find(n=>n.type==='ReturnStatement');let node=ret.argument;while(node.type==='BinaryExpression'&&node.operator==='+'&&node.left.type==='BinaryExpression')node=node.left;
 if(node.type!=='BinaryExpression'||src(node.left)!=='t'||node.right.type!=='CallExpression'||node.right.callee.name!=='panel')throw Error('domainV4 prefix drift');
 let prefix=src(take('domainV4:catalog:return-prefix',node));
 prefix=rep(prefix,'market-open',"onclick=\"openRecord('${page}','${r[0]}',${esc(JSON.stringify(r))},-1,{market:'${r[2]}'})\"",'disabled');
 const wrapper=one('expr:render=cgBaseRender',n=>n.type==='ExpressionStatement'&&src(n).startsWith('render=function(){cgBaseRender();if(page!==\'catalog\''));
 const assignment=wrapper.expression.right.body.body.filter(n=>n.type==='ExpressionStatement'&&src(n).startsWith("$('main').innerHTML="));if(assignment.length!==1)throw Error('shell body count');
 let shell=src(take('render:catalog:global-markup',assignment[0].expression.right));
 shell=rep(shell,'global-dossier','cg.selected&&cgGet()?cgDossier(cgGet())','E.dossier()!=null?E.dossier()');
 shell=rep(shell,'global-registry-tab',`onclick="cg.tab='registry';cg.msg='';render()"`,'data-catalog-read="registry"');
 shell=rep(shell,'global-taxonomy-tab',`onclick="cg.tab='taxonomy';cg.msg='';render()"`,'data-catalog-read="taxonomy"');
 shell=rep(shell,'global-notice','Maquette · données fictives · périmètre global. Les droits réels seront contrôlés par les API.','Lecture serveur · périmètre global. Actions métier non raccordées.');
 shell=rep(shell,'global-tab-body',"cg.tab==='registry'?cgRegistry():cgTaxonomy()","cg.tab==='registry'?E.registry():E.taxonomy()");
 shell=rep(shell,'global-notice-output','${cg.msg?`<div class="cg-feedback" role="status">${esc(cg.msg)}</div>`:\'\'}','');
 const back=src(wrapper).match(/'<div class="cg-root cg-row" style="margin-bottom:12px">'\+cgBtn\('← Catalogue global',"cg.mode='global';render\(\)",true\)\+'<\/div>'/g);if(back?.length!==1)throw Error('back markup drift');
 const code="'use strict';\nmodule.exports=function(E){\nconst {esc,cg}=E;let tab=E.tab;\n"+panel+'\n'+tabs+'\n'+qtable+'\nconst cgBtn=(label,fn,primary=false)=>`<button type="button" class="cg-btn ${primary?\'cg-primary\':\'\'}" disabled>${esc(label)}</button>`;\nfunction market(){const ts='+src(tabArray)+';let t=tabs(ts);let rows=E.rows(tab);return '+prefix+';}\nfunction global(){return '+shell+';}\nfunction back(){return E.canGlobal?'+back[0]+":'';}\nreturn {market,global,back};\n};\n";
 if(/\son[a-z]+="|sample\(|money\(|SKU-0812|fictives|localStorage|indexedDB|doneWork|cgFixtures/.test(code))throw Error('prototype residue');
 return {code,manifest:{partial:true,statements:picked,transforms:applied,generatedSha256:sha(code)}};
}
module.exports={extract};
