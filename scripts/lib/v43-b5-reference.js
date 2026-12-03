'use strict';
/* B5 : extraction des statements de présentation, données fournies par E. */
function extractB5(js,ast,sha){
  const one=(s,a,b)=>{if(s.split(a).length!==2)throw Error("B5 anchor: "+a.slice(0,100));return s.replace(a,b);};
  const get=n=>{const hits=ast.program.body.filter(x=>x.type==='FunctionDeclaration'&&x.id.name===n);if(hits.length!==1)throw Error('B5 statement '+n);return js.slice(hits[0].start,hits[0].end);};
  const specs={docs:['l5Docs'],settings:['l5Settings'],providers:['l5ProvidersPage'],users:['l5Button','l5IdentityTable','l5UsersPage']};
  const results={};
  for(const [id,names] of Object.entries(specs)){
    const parts=['panel','link','tabs','simpleTable',...names].map(n=>({name:n,source:get(n)}));
    if(id==='users'){
      const hit=ast.program.body.filter(n=>n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name==='l5RoleLabels'));
      if(hit.length!==1)throw Error('B5 role label source');
      parts.push({name:'var:l5RoleLabels',source:js.slice(hit[0].start,hit[0].end)});
    }
    // La dernière surcharge réellement exécutée prime sur le premier corps.
    if(id==='settings'||id==='providers'){
      const name=names[0], matches=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='AssignmentExpression'&&n.expression.left.name===name);
      if(matches.length!==1)throw Error('B5 surcharge finale ambiguë : '+name);
      const n=matches[0];
      parts.push({name:'final:'+name,source:js.slice(n.start,n.end)});
    }
    const transforms={};let code=parts.filter(p=>!p.name.startsWith('final:')).map(p=>p.source).join('\n');
    const t=(name,a,b)=>{code=one(code,a,b);transforms[name]=1;};
    t('link-rights','rights[role].includes(to)','E.allowed(to)');
    t('link-csp',"onclick=\"changePage('${to}')\"",'data-km-nav="${to}"');
    t('tabs-csp',"onclick=\"chooseTab('${t}')\"",'data-b5-tab="${t}"');
    if(id==='users'){
      t("users-central","l5Central()","E.central");
      t("users-query","l5Query.toLowerCase()","E.query.toLowerCase()");
      t("users-source","l5UserList().filter","(E.users||[]).filter");
      t("users-local-source","Object.entries(auditTeams).filter(([m])=>market==='ALL'||m===market).flatMap(([m,rs])=>rs.map(r=>[r.name,r.profile,m,r.state]))","E.localRows");
      t("users-query-value","esc(l5Query)","esc(E.query)");
      t("users-query-event","onchange=\"l5Query=this.value;render()\"","data-b5-user-query");
      t("users-create-inert","onclick=\"l5Start('create')\"","disabled title=\"Action non raccordée\"");
      t("users-action-inert","onclick=\"l5Start('${a}','${u.id}')\"","disabled title=\"Action non raccordée\"");
      t("users-central-label","Identités centrales · simulation","Identités centrales");
      t("users-local-label","Équipes locales · lecture du même scénario","Équipes locales");
      t("users-missing","'Identités centrales',l5IdentityTable(rows)","'Identités centrales',(E.users===null?E.notProjected():l5IdentityTable(rows))");
      t("users-local-missing","simpleTable(['Nom','Profil','Marché','État'],local)","(local===null?E.notProjected():simpleTable(['Nom','Profil','Marché','État'],local))");
      t("users-form","${l5Form()}","");
      t("users-message","${l5Message?`<p role=\"status\" class=\"note\">${esc(l5Message)}</p>`:''}","");
      t("users-delete-state","u.state==='Suppression préparée'?'—':","");
      t("users-invite-state","+(u.state==='Invitation préparée'?l5Button('Réinviter','invite',u):'')","");
    }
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
    if(id==='settings'||id==='providers'){
      const alias=id==='settings'?'kmSettingsBase':'kmOldProviders';
      const source=parts.find(p=>p.name.startsWith('final:')).source;
      code+='\nconst '+alias+'='+names[0]+';\n'+source;
      t('final-role',"if(role!=='admin')return "+alias+"();","if(!E.central)return "+alias+"();");
      if(id==='providers'){
        t('final-certifications',"simpleTable(['Prestataire','Capacité','Preuve','Décision runtime'],[['Exemple transporteur','Transport','Non chargée','Non évaluée'],['Exemple connecteur','Import','Non chargée','Non évaluée']])","(E.certificationRows===null?E.notProjected():simpleTable(['Prestataire','Capacité','Preuve','Décision runtime'],E.certificationRows))");
        t('final-provider-source','Les états effectifs proviendront du registre /api/admin/providers/capabilities.','Décisions du registre serveur /api/admin/providers/capabilities.');
      }
    }
    const headerSource=(id==='providers'||id==='users')?'<div class="heading"><div class="grow"><h1>${pages[page][0]}</h1><div class="sub">${pages[page][1]}</div></div><span class="pill">${scopeName()}</span><span class="pill">${[\'pilot\',\'commerce\',\'cash\'].includes(page)?period:\'Maintenant\'}</span></div>':'<div class="heading"><div><h1>${esc(pages[page][0])}</h1><div class="sub">${esc(pages[page][1])}</div></div></div>';
    if(!js.includes(headerSource))throw Error('B5 header reference missing');
    const heading=(id==='providers'||id==='users')?headerSource.replace('${pages[page][0]}','${esc(E.title)}').replace('${pages[page][1]}','${esc(E.subtitle)}').replace('${scopeName()}','${esc(E.scopeLabel)}').replace("${['pilot','commerce','cash'].includes(page)?period:'Maintenant'}",'Maintenant'):headerSource.replace('pages[page][0]','E.title').replace('pages[page][1]','E.subtitle');
    const out="/* Généré depuis V43 R1 gelée : B5. Ne pas éditer. */\n(function(root){'use strict';\nroot.V43B5Reference=function(E){\nconst esc=E.esc;let tab=E.tab;\n"+code+"\nreturn {heading:()=>`"+heading+"`,body:()=>"+names[names.length-1]+"(),tab:()=>tab};\n};\n})(typeof window!=='undefined'?window:globalThis);\n";
    if(/\son\w+="|localStorage|auditRelays|visibleMarkets\(|l5Central\(|role===|role!==|Exemple transporteur|simul/i.test(out))throw Error('B5 résidu '+id);
    results[id]={out,manifest:{destination:id,referenceSha256:'0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98',bodies:id==='users'?['Identités centrales','Équipes locales']:id==='docs'?['Procédures par responsabilité','Recette guidée']:id==='settings'?['Politiques et paiements (central)','Marché et politiques (délégué)']:['Certifications (central)','Fournisseurs (délégué)'],statements:parts.map(p=>({selector:p.name.startsWith('final:')?'expr:'+p.name.slice(6):p.name.startsWith('var:')?p.name:'fn:'+p.name,sha256:sha(p.source)})),transforms,headingSha256:sha(headerSource),generatedSha256:sha(out)}};
  }
  results.markets=extractMarkets(js,ast,sha);
  return results;
}

function extractMarkets(js,ast,sha){
 const names=['mkStatus','mkFlags','mkChecks','mkLimitLabels','mkB','mkCard','mkChip','mkLifecycle','mkFacts','mkIdentity','mkSelect','mkChecklist','mkRegistry','mkOverview','mkAccess','mkDossier'];
 const parts=names.map(name=>{
  const hits=ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&n.id.name===name||n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name===name));
  if(hits.length!==1)throw Error('B5 market source '+name);
  return {selector:(hits[0].type==='FunctionDeclaration'?'fn:':'var:')+name,source:js.slice(hits[0].start,hits[0].end)};
 });
 const final=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='AssignmentExpression'&&n.expression.left.name==='mkDossier');
 if(final.length!==1)throw Error('B5 market dossier final source');
 parts.push({selector:'expr:mkDossier',source:js.slice(final[0].start,final[0].end)});
 let code=parts.slice(0,-1).map(p=>p.source).join('\n');
 const transforms={};
 function t(name,a,b,count=1){if(code.split(a).length!==count+1)throw Error('B5 market anchor '+name);code=code.split(a).join(b);transforms[name]=count;}
 // The final reference removes the shortcuts-only operations tab. Apply its exact semantic removal before the CSP transform.
 t('final-remove-operations',",['operations','Espaces de travail']", '');
 t("registry-query","mk.q.toLowerCase()","E.query.toLowerCase()");
 t("registry-metric-event","onclick=\"mkFilter('${k}')\"","data-b5-market-filter=\"${k}\"");
 t("registry-search-event","onkeydown=\"if(event.key==='Enter')mkSearch()\"","data-b5-market-query");
 t("registry-select-event","<select onchange=\"mkFilter(this.value)\" ","<select data-b5-market-filter-select ");
 t("registry-readiness","m.status==='PLANNED'?'<small>Non initialisé</small>':`<small>${mkN(m)}/6 contrôles</small><div class=\"progress\"><span style=\"width:${mkN(m)/6*100}%\"></span></div>`","m.status==='PLANNED'?'<small>Non initialisé</small>':E.readinessCell(m)");
 t("registry-lead-cell","m.lead?esc(m.lead):'<span class=\"chip warn\">Non désigné</span>'","E.leadCell(m)");
 t("registry-lead-count","!m.lead&&m.status!=='PLANNED'","m.leadKnown&&!m.lead&&m.status!=='PLANNED'",2);
 t("registry-lead-warning","m.status!=='PLANNED'&&!m.lead","m.leadKnown&&m.status!=='PLANNED'&&!m.lead",2);
 t("registry-footer","<p class=\"muted-line\">Données de démonstration — les états, droits, preuves et readiness seront relus auprès du serveur. Aucun marché de recette n’est présenté comme un marché commercial réel.</p>","");
 t("dossier-tab-event","onclick=\"mkTab('${k}')\"","data-b5-market-tab=\"${k}\"");
 t("dossier-op","mk.tab==='overview'?mkOverview(m):mk.tab==='access'?mkAccess(m):mkOperations(m)","mk.tab==='overview'?mkOverview(m):mkAccess(m)");
 t("overview-readiness","${mkN(m)}/6 contrôles conformes","${E.readinessLabel(m)}");
 t("overview-ready","mkReady(m)?'Prêt dans le scénario':'Contrôles incomplets'","m.ready===true?'Prêt':m.ready===false?'Contrôles incomplets':'Non vérifié'");
 t("overview-progress","<div class=\"progress\"><span style=\"width:${mkN(m)/6*100}%\"></span></div>","${E.readinessProgress(m)}");
 t("overview-history","${esc(h.at)} · démonstration","${esc(h.at)}");
 t("overview-history-empty","Aucun événement enregistré dans la session.","Historique non projeté.");
 t("overview-assignment","m.status==='PLANNED'?'Non initialisée':'ACTIVE (scénario)'","m.assignment??'Non projeté'");
 t("overview-market-open","Marché ouvert dans la démonstration","Marché ouvert");
 t("overview-confirm","Cette action est simulée et ne touche aucun marché réel.","Action non raccordée.");
 t("overview-langue","['Langue initiale','Français']","['Langue initiale',m.language??'Non projeté']");
 t("checklist-ready","Conforme (scénario)","Conforme");
 t("access-demo-name","Nom du compte (démo)","Nom du compte");
 t("access-demo-placeholder","Nom du compte de démonstration","Nom du compte");
 t("access-limits","Plafonds non projetés dans ce scénario.","Plafonds non projetés.");
 t("access-level","p.level==='manager'?'Manager':'Viewer'","p.level??'Non projeté'");
 t("access-responsable","p.name===m.lead?'Responsable opérationnel':'Membre de l’équipe'","p.isLead===true?'Responsable opérationnel':'Membre de l’équipe'");
 t("access-authorities","La création des comptes, invitations, réinitialisations et délégations fines seront raccordées aux services d’identité et d’équipe existants.","Création des comptes, invitations, réinitialisations et délégations fines : actions non raccordées.");
 t("overview-lead","m.lead||'Non désigné'","m.lead??'Non projeté'");
 t("access-lead","m.lead?esc(m.lead):'Aucun responsable désigné.'","m.leadKnown?(m.lead?esc(m.lead):'Aucun responsable désigné.'):'Non projeté'");
 t('registry-lead-label','Sans responsable actif','Sans responsable actif · vérifiés');
 // Keep the native button markup; only known local navigation is enabled, never a business writer.
 t('buttons-csp','onclick="${esc(act)}" ${disabled?\'disabled\':\'\'}','${E.buttonAttrs(act,disabled)}');
 // The remaining unrendered mutation confirmation branches are never entered in the local state.
 const out="/* Généré depuis V43 R1 gelée : B5 marchés. Ne pas éditer. */\n(function(root){'use strict';\nroot.V43B5Reference=function(E){\nconst esc=E.esc;const mk={q:E.query,filter:E.filter||'all',tab:E.detailTab||'overview',confirm:null,assign:false};const mkAdmin=()=>E.central,mkScope=()=>E.marketRows||[],mkReady=m=>m.ready===true;\n"+code+"\nreturn {heading:()=>'',body:()=>'<div class=\"mk43\">'+(E.marketRows===null?E.notProjected():E.selected?mkDossier(E.selected):mkRegistry())+'</div>',tab:()=>E.tab};\n};\n})(typeof window!=='undefined'?window:globalThis);\n";
 if(/\son\w+="|localStorage|simulation|démonstration|scénario/i.test(out))throw Error('B5 market residue');
 return {out,manifest:{destination:'markets',referenceSha256:'0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98',bodies:['Registre des marchés','Vue d’ensemble','Responsable & accès'],statements:parts.map(p=>({selector:p.selector,sha256:sha(p.source)})),transforms,generatedSha256:sha(out)}};
}

module.exports={extractB5};
