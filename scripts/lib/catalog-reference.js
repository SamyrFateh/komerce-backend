'use strict';
// Candidate partial extractor: registry and final taxonomy only. The caller passes
// the parsed frozen reference, as in v43-front-build.js. No prototype model.
const crypto = require('node:crypto');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const selectors = ['decl:cgTone','decl:cgTag','decl:cgBtn','decl:cgPanel','fn:cgRegistry','expr:cgTaxonomy=function()'];
const nameOf = (js,n) => n.type==='VariableDeclaration' ? 'decl:'+n.declarations.map(d=>d.id.name).join(',') : n.type==='FunctionDeclaration' ? 'fn:'+n.id.name : 'expr:'+js.slice(n.start,n.end);
const transforms = [
 ['tone',"p.status==='approved'?'good':cgWork(p)?'warn':p.status==='rejected'?'bad':''",'E.tone(p)'],
 ['status','esc(cgStatus[p.status])','esc(E.status(p))'],
 ['buttons','onclick="${fn}" ${disabled?\'disabled\':\'\'}','${E.buttonAttrs(fn,disabled)}'],
 ['product-read',"`cgOpen('${p.ref}')`","p.product?{read:'product',ref:p.product}:null"],
 ['total','cgFixtures.length',"E.count('total')"],
 ['arbitrations','cgFixtures.filter(cgWork).length',"E.count('arbitrations')"],
 ['classification',"cgFixtures.filter(p=>['family','taxonomy'].includes(p.status)).length","E.count('classification')"],
 ['editorial',"cgFixtures.filter(p=>['editorial','media'].includes(p.status)).length","E.count('editorial')"],
 ['approval',"cgFixtures.filter(p=>p.status==='approval').length","E.count('approval')"],
 ['cards-known','${cards.map(',"${cards.filter(([,,n])=>n!=='Non disponible'&&n!=='Non projeté').map("],
 ['rows','cgFixtures.filter(cgFilter)','E.rows()'],
 ['cards',"onclick=\"cgSet('${k}')\"",'${E.statusAttrs(k)}'],
 ['search-enter',`onkeydown="if(event.key==='Enter')cgQuery()"`,'maxlength="120"'],
 ['filter','onchange="cgSet(this.value)"','data-catalog-status'],
 ['category','onchange="cgSetCat()"','disabled'],
 ['subcategory','<select id="cg-sub">','<select id="cg-sub" disabled>'],
 ['status-options',"${cg.filter===k?'selected':''}>"," ${cg.filter===k?'selected':''} ${E.statusAttrs(k,true)}>"],
 ['search-action',"'cgQuery()',true","{read:'search'},true"],
 ['reset-action',`"cg.q='';cg.cat='';cg.sub='';cgSet('work')"`,"{read:'reset'}"],
 ['approved-action',`"cgSet('approved')"`,"{read:'status',status:'approved'}"],
 ['page-total','${rows.length} fiche(s) · population du filtre',"${E.count('population')} fiche(s) · population du filtre"],
 ['approved',"cgFixtures.filter(p=>p.status==='approved').length","E.count('approved')"],
 ['icon','${p.icon}',''],
 ['action-label',"cgWork(p)?(p.status==='approval'?'Contrôler':'Corriger'):'Consulter'",'E.actionLabel(p)'],
 ['action-tone','cgWork(p))','E.arbitration(p))'],
 ['empty',"'<tr><td colspan=\"4\" class=\"cg-empty\">Aucune fiche dans ce périmètre.</td></tr>'",'E.emptyRow()'],
 ['tax-final','cgTaxonomy=function()','function cgTaxonomy()'],
 ['tax-active-class',"t.active?'good':'warn'","t.active===true?'good':t.active===false?'warn':''"],
 ['tax-active-label',"t.active?'Active':'Inactive'","t.active===true?'Active':t.active===false?'Inactive':'Non projeté'"],
 ['tax-toggle',"t.active?'Désactiver':'Réactiver'","t.active===false?'Réactiver':'Désactiver'"],
 ['tax-edit','lot2TaxEdit===i','false'],
 ['tax-submit','onsubmit="event.preventDefault();lot2TaxRename(${i})"',''],
 ['tax-save','<button class="cg-btn cg-primary">Enregistrer</button>','<button type="button" disabled class="cg-btn cg-primary">Enregistrer</button>'],
 ['tax-subkey','<input id="lot2-subkey-${i}"','<input disabled id="lot2-subkey-${i}"'],
 ['tax-sub-label','<input id="cg-tax-${i}"','<input disabled id="cg-tax-${i}"'],
 ['tax-key','<input id="lot2-tax-key"','<input disabled id="lot2-tax-key"'],
 ['tax-label','<input id="cg-new-tax"','<input disabled id="cg-new-tax"'],
 ['tax-edit-label','<input required maxlength="80"','<input disabled required maxlength="80"'],
];
function extract(js,ast) {
 const body=ast.program?ast.program.body:ast.body;
 const picked=selectors.map(selector=>{const hits=body.filter(n=>selector.startsWith('expr:')?nameOf(js,n).startsWith(selector):nameOf(js,n)===selector);if(hits.length!==1)throw Error(selector+': '+hits.length+' statements');return {selector,source:js.slice(hits[0].start,hits[0].end)};});
 let code=picked.map(x=>x.source).join('\n');const applied={};
 for(const [id,from,to] of transforms){const count=code.split(from).length-1;if(count!==1)throw Error(id+': '+count+' occurrences');code=code.replace(from,()=>to);applied[id]=count;}
 if(/\son[a-z]+="|cgFixtures|cgFilter\(|cgWork\(|cgStatus\[|indexedDB|localStorage/.test(code))throw Error('prototype or inline handler remaining');
 const output="'use strict';\nmodule.exports=function(E){\nconst {esc,cg,cgTax}=E;\n"+code+'\nreturn {registry:cgRegistry,taxonomy:cgTaxonomy};\n};\n';
 return {code:output,manifest:{partial:true,statements:picked.map(x=>({selector:x.selector,referenceSha256:sha(x.source)})),transforms:applied,generatedSha256:sha(output)}};
}
module.exports={extract,selectors,transforms};
