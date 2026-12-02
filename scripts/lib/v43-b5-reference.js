'use strict';
/* B5 : extraction des statements de présentation, données fournies par E. */
function extractB5(js,ast,sha){
  const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error("B5 anchor: "+a.slice(0,100));return s.replace(a,b);};
  const get=n=>{const hits=ast.program.body.filter(x=>x.type==='FunctionDeclaration'&&x.id.name===n);if(hits.length!==1)throw Error('B5 statement '+n);return js.slice(hits[0].start,hits[0].end);};
  const specs={docs:['l5Docs'],settings:['l5Settings'],providers:['l5ProvidersPage']};
  const results={};
  for(const [id,names] of Object.entries(specs)){
    const parts=['panel','link','tabs','simpleTable',...names].map(n=>({name:n,source:get(n)}));
    const transforms={};let code=parts.map(p=>p.source).join('\n');
    const t=(name,a,b)=>{code=one(code,a,b);transforms[name]=1;};
    t('link-rights','rights[role].includes(to)','E.allowed(to)');
    t('link-csp',"onclick=\"changePage('${to}')\"",'data-km-nav="${to}"');
    t('tabs-csp',"onclick=\"chooseTab('${t}')\"",'data-b5-tab="${t}"');
    if(id==='docs'){
      t('docs-rights','rights[role].includes(x[0])','E.allowed(x[0])');
      t('docs-central','l5Central()','E.central');
      t('docs-cockpit', '<p>Accès réservé à l’administration. Le cockpit Golden E2E existant reste la référence ; aucune recette n’est lancée depuis la maquette.</p><button class="link" onclick="$(\\\'l5-recipe\\\').hidden=false">Accès au cockpit de recette</button><div id="l5-recipe" hidden class="note">Route à raccorder : <code>/admin/golden-e2e?guide=hub#extendedRecipe</code></div>', '<p>Accès réservé à l’administration. Le cockpit Golden E2E existant reste la référence ; aucune recette n’est lancée depuis cette page.</p><button class="link" data-b5-golden>Accès au cockpit de recette</button>');
    }
    if(id==='settings'){
      t('config-source',"visibleMarkets().map(m=>[m,markets[m][0], 'Non chargée'])",'E.configRows');
      t('config-role',"role==='admin'?",'E.central?');
      t('config-missing',"simpleTable(['Code','Libellé','Date d’ouverture'],rows)","rows===null?E.notProjected():simpleTable(['Code','Libellé','Date d’ouverture'],rows)");
      // Retain original panel composition and parenthesize its data expression.
      t('config-compose',"panel('Référentiel marché · lecture',rows===null?E.notProjected():simpleTable(['Code','Libellé','Date d’ouverture'],rows)+link", "panel('Référentiel marché · lecture',(rows===null?E.notProjected():simpleTable(['Code','Libellé','Date d’ouverture'],rows))+link");
      t('config-note','Aucun changement de configuration n’est simulé ici.','Aucun changement de configuration depuis cette vue.');
    }
    if(id==='providers'){
      t('network-source','Object.entries(auditRelays).filter(([m])=>visibleMarkets().includes(m)).flatMap(([m,rs])=>rs.map(r=>[r.name,m,r.address,r.state]))','E.networkRows');
      t('providers-role',"role!=='admin'",'!E.central');
      t('network-missing',"simpleTable(['Relais','Marché','Adresse','État'],rows)","(rows===null?E.notProjected():simpleTable(['Relais','Marché','Adresse','État'],rows))");
      t('provider-source',"simpleTable(['Prestataire','Capacité','Preuve','Décision runtime'],[['Exemple transporteur','Transport','Non chargée','Non évaluée'],['Exemple connecteur','Import','Non chargée','Non évaluée']])","(E.certificationRows===null?E.notProjected():simpleTable(['Prestataire','Capacité','Preuve','Décision runtime'],E.certificationRows))");
      t('provider-source-label','Les états effectifs proviendront du registre /api/admin/providers/capabilities.','Décisions du registre serveur /api/admin/providers/capabilities.');
    }
    const headerSource='<div class="heading"><div><h1>${esc(pages[page][0])}</h1><div class="sub">${esc(pages[page][1])}</div></div></div>';
    if(!js.includes(headerSource))throw Error('B5 header reference missing');
    const heading=headerSource.replace('pages[page][0]','E.title').replace('pages[page][1]','E.subtitle');
    const out="/* Généré depuis V43 R1 gelée : B5. Ne pas éditer. */\n(function(root){'use strict';\nroot.V43B5Reference=function(E){\nconst esc=E.esc;let tab=E.tab;\n"+code+"\nreturn {heading:()=>`"+heading+"`,body:()=>"+names[0]+"(),tab:()=>tab};\n};\n})(typeof window!=='undefined'?window:globalThis);\n";
    if(/\son\w+="|localStorage|auditRelays|visibleMarkets\(|l5Central\(|role===|role!==|Exemple transporteur|simul/i.test(out))throw Error('B5 résidu '+id);
    results[id]={out,manifest:{destination:id,referenceSha256:'0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98',bodies:id==='docs'?['Procédures par responsabilité','Recette guidée']:id==='settings'?['Marchés','Politiques et paiements','Devises']:['Réseau & relais','Fournisseurs','Transport','Certifications'],statements:parts.map(p=>({selector:'fn:'+p.name,sha256:sha(p.source)})),transforms,headingSha256:sha(headerSource),generatedSha256:sha(out)}};
  }
  return results;
}
module.exports={extractB5};
