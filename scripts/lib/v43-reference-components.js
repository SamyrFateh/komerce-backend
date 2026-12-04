/* Extraction déterministe des composants de présentation, sans exécuter le prototype. */
'use strict';
function extractComponents(js,ast){
  function once(s,a,b){if(s.split(a).length!==2)throw Error('Ancre V43 absente ou ambiguë : '+a);return s.replace(a,b);}
  function between(s,a,b){if(s.split(a).length!==2)throw Error('Ancre V43 absente ou ambiguë : '+a);let r=s.split(a)[1];if(!r.includes(b))throw Error('Fin V43 absente : '+b);return r.slice(0,r.indexOf(b));}
  function declaration(name){let n=ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&n.id.name===name);if(n.length!==1)throw Error('Composant V43 ambigu : '+name);return js.slice(n[0].start,n[0].end);}
  const panel=declaration('panel');
  let tabs=once(declaration('tabs'),'function tabs(items)','function tabs(items,tab)');
  tabs=once(tabs,'if(!tab||!items.includes(tab))tab=items[0];','');
  tabs=once(tabs,'onclick="chooseTab(\'${t}\')"','data-tab="${t}"');
  const expr=between(js,"const lot3FinanceBase=financeV4;\n","\nfunction lot3OpenBilling()");
  const list=between(expr,'const options=',';if(!options.includes(tab))');
  const flux=between(expr,"+panel('Flux financiers',",")+panel('Lecture économique'");
  const markup=flux.slice(1,-1).split('`+`').join('');
  const rows=markup.match(/<div class="line">[\s\S]*?<\/button><\/div>/g)||[];
  if(rows.length!==4||rows.join('')!==markup)throw Error('Structure Flux financiers inattendue');
  const names=['Garde cash','PSP','À valider','Factures internes Hub'];
  const fragments=rows.map((r,i)=>{
    const escaped=JSON.stringify(once(r,'onclick="chooseTab(\''+names[i]+'\')"','data-tab="'+names[i]+'"'));
    return i===1||i===3?'(central?'+escaped+':"")':escaped;
  });
  const result='/* Généré depuis V43 R1 gelée. Ne pas éditer. */\n(function(root){\'use strict\';\n'+panel+'\n'+tabs+'\nconst FINANCE_TABS=Object.freeze('+list+');\nfunction financeFlux(central){return panel(\'Flux financiers\','+fragments.join('+')+');}\nconst api={panel,tabs,financeFlux,FINANCE_TABS};\nif(typeof module!==\'undefined\'&&module.exports)module.exports=api;else root.V43Components=api;\n})(typeof window!==\'undefined\'?window:globalThis);\n';
  if(/\sonclick=|localStorage|indexedDB|simAction|sample\(/.test(result))throw Error('Résidu prototype V43');
  return result;
}
module.exports={extractComponents};
