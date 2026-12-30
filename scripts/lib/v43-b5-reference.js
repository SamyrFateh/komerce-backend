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
      t("users-local-delegated", "panel('Équipe locale',link('Mon marché','Gérer les accès dans le dossier marché','markets'))", "panel('Équipe locale',(E.localRows===null?E.notProjected():simpleTable(['Nom','Profil','Marché','État'],E.localRows))+link('Mon marché','Gérer les accès dans le dossier marché','markets'))");
      t("users-central-label","Identités centrales · simulation","Identités centrales");
      t("users-relay-market","${esc(u.scopes.join(","${esc([...new Set([...u.scopes,...(u.relayAssignment?.market_code?[u.relayAssignment.market_code]:[])])].join(");
      t("users-relay-query","[u.name,u.email,u.role,l5RoleLabels[u.role]].join(","[u.name,u.email,u.role,l5RoleLabels[u.role],u.relayAssignment?.short_code,u.relayAssignment?.name,u.relayAssignment?.market_code].join(");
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
      t('docs-guide', "panel('Procédures par responsabilité',groups.filter", `panel('Procédures par responsabilité','<p><button type="button" class="link" data-b5-doc-guide>Consulter les procédures Komerce</button></p>'+groups.filter`);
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
      t('providers-market-rows', "panel('Fournisseurs',link('Sourcing','Sources et fournisseurs · gestion contextuelle','sourcing'))", `(E.providerMarkets===null?E.notProjected():E.providerMarkets.map(m=>panel('Prestataires · '+esc(m.code),(m.rows===null?E.notProjected():m.rows.length?simpleTable(['Prestataire','État'],m.rows):'<p class="muted">Aucun prestataire enregistré sur ce marché.</p>')+(m.canManage?'<button class="button" data-b5-market-manager="provider" data-market-code="'+esc(m.code)+'">Gérer les prestataires</button>':''))).join(''))`);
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
  results.communications=extractCommunications(js,ast,sha);
  return results;
}

function extractMarkets(js,ast,sha){
 const names=['mkStatus','mkFlags','mkChecks','mkLimitLabels','mkB','mkCard','mkChip','mkLifecycle','mkFacts','mkIdentity','mkSelect','mkChecklist','mkRegistry','mkOverview','mkAccess','mkDossier','auditNetwork'];
 const parts=names.map(name=>{
  const hits=ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&n.id.name===name||n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name===name));
  if(hits.length!==1)throw Error('B5 market source '+name);
  return {selector:(hits[0].type==='FunctionDeclaration'?'fn:':'var:')+name,source:js.slice(hits[0].start,hits[0].end)};
 });
 const final=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='AssignmentExpression'&&n.expression.left.name==='mkDossier');
 if(final.length!==2)throw Error('B5 market dossier overrides');
 final.forEach((n,i)=>parts.push({selector:'expr:mkDossier:'+i,source:js.slice(n.start,n.end)}));
 const access=ast.program.body.filter(n=>n.type==='ExpressionStatement'&&n.expression.type==='AssignmentExpression'&&n.expression.left.name==='mkAccess');
 if(access.length!==1)throw Error('B5 market access override');
 parts.push({selector:'expr:mkAccess',source:js.slice(access[0].start,access[0].end)});
 let code=parts.filter(p=>!p.selector.startsWith('expr:')).map(p=>p.source).join('\n')+'\nconst auditOldAccess=mkAccess;\n'+parts[parts.length-1].source;
 const transforms={};
 function t(name,a,b,count=1){if(code.split(a).length!==count+1)throw Error('B5 market anchor '+name);code=code.split(a).join(b);transforms[name]=count;}
 // The final reference removes the shortcuts-only operations tab. Apply its exact semantic removal before the CSP transform.
 t('final-remove-operations',",['operations','Espaces de travail']", '');
 t('final-network-tab',"['access','Responsable & accès']","['access','Équipe & accès'],['network','Réseau & relais']");
 t('final-local-back',"${mkB('← Marchés','mkBack()')}","${!E.central&&mkScope().length===1?'':mkB('← Marchés','mkBack()')}");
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
 t("dossier-op","mk.tab==='overview'?mkOverview(m):mk.tab==='access'?mkAccess(m):mkOperations(m)","mk.tab==='overview'?mkOverview(m):mk.tab==='access'?mkAccess(m):auditNetwork(m)");
 t("overview-readiness","${mkN(m)}/6 contrôles conformes","${E.readinessLabel(m)}");
 t("overview-ready","mkReady(m)?'Prêt dans le scénario':'Contrôles incomplets'","m.ready===true?'Prêt':m.ready===false?'Contrôles incomplets':'Non vérifié'");
 t("overview-progress","<div class=\"progress\"><span style=\"width:${mkN(m)/6*100}%\"></span></div>","${E.readinessProgress(m)}");
 t("overview-history","${esc(h.at)} · démonstration","${esc(h.at)}");
 t("overview-history-empty","Aucun événement enregistré dans la session.","Historique non projeté.");
 t("overview-assignment","m.status==='PLANNED'?'Non initialisée':'ACTIVE (scénario)'","m.assignment??'Non projeté'");
 t("overview-market-open","Marché ouvert dans la démonstration","Marché ouvert");
 t("overview-confirm","Cette action est simulée et ne touche aucun marché réel.","Action non raccordée.");
 t("overview-langue","['Langue initiale','Français']","['Langue initiale',m.language??null]");
 t("dossier-timezone","m.tz||'Fuseau non projeté'","m.tz||'Fuseau à renseigner'");
 t("facts-present","${rows.map(([k,v])=>`<div><dt>","${rows.filter(([,v])=>v!=null&&v!=='Non disponible'&&v!=='Non projeté').map(([k,v])=>`<div><dt>");
 t("overview-lead-known","['Responsable',m.lead||'Non désigné']","['Responsable',m.leadKnown?m.lead||'Non désigné':null]");
 t("overview-opened","['Conversion EUR','Autorité FX serveur']","['Ouvert le',m.openedAt??null]");
 t("overview-history-card","${mkCard('Historique du dossier',m.history.length?","${!m.history.length?'':mkCard('Historique du dossier',m.history.length?");
 t("checklist-ready","Conforme (scénario)","Conforme");
 t("access-prototype-name","Nom du compte (démo)","Nom du compte");
 t("access-prototype-placeholder","Nom du compte de démonstration","Nom du compte");
 t("access-limits","Plafonds non projetés dans ce scénario.","Plafonds non projetés.");
 t("access-level","p.level==='manager'?'Manager':'Viewer'","p.level??'Non projeté'");
 t("access-responsable","p.name===m.lead?'Responsable opérationnel':'Membre de l’équipe'","p.isLead===true?'Responsable opérationnel':'Membre de l’équipe'");
 t("access-authorities","La création des comptes, invitations, réinitialisations et délégations fines seront raccordées aux services d’identité et d’équipe existants.","Création des comptes, invitations, réinitialisations et délégations fines : actions non raccordées.");
 t("access-lead","m.lead?esc(m.lead):'Aucun responsable désigné.'","m.leadKnown?(m.lead?esc(m.lead):'Aucun responsable désigné.'):'Non projeté'");
 t("local-team-form-writers","${can&&['agent','invite'].includes(auditForm)?`<form id=\"audit-team-form\" class=\"sectiongap\" onsubmit=\"event.preventDefault();auditSubmitProfile()\"><div class=\"fields\">${mkField('name','Nom complet','','text','required')}${mkField('email','Email professionnel','','email','required')}${auditForm==='agent'?mkSelect('relay','Relais de rattachement',[['','Choisir…'],...auditRelayRows(m).filter(r=>r.state==='Actif').map(r=>[r.ref,r.name+' · '+r.ref])],'').replace('<select ','<select required '):''}</div>${auditForm==='invite'?auditCapFields(['dashboard.market.read']):''}<p class=\"hint\">${auditForm==='agent'?'Délégation de création des identités terrain à implémenter : préparation seulement, aucun droit activé.':'Invitation existante à raccorder aux capacités réellement délégables par le serveur ; aucun email envoyé ici.'}</p><button class=\"button primary\">${auditForm==='agent'?'Préparer le profil':'Préparer l’invitation'}</button> ${mkB('Annuler',\"auditForm='';render()\")}</form>`:''}${can?auditMemberEditor(m):''}${auditMessage?`<p role=\"status\" class=\"hint\">${esc(auditMessage)}</p>`:''}","");
 t("network-form-writers","${can&&auditForm==='relay'?`<form id=\"audit-relay-form\" class=\"sectiongap\" onsubmit=\"event.preventDefault();auditAddRelay()\"><div class=\"fields\">${mkField('ref','Référence (démo)','','text','required pattern=\"[A-Za-z0-9-]+\"')}${mkField('name','Nom du relais','','text','required')}${mkField('agent','Agent responsable (nom affiché)','','text','required')}${mkField('phone','Téléphone','','tel','required')}${mkField('address','Adresse','','text','required')}</div><p><button class=\"button primary\">Créer le relais</button> ${mkB('Annuler',\"auditForm='';render()\")}</p></form>`:''}${can&&auditForm==='assign'?`<form id=\"audit-assign-form\" class=\"sectiongap\" onsubmit=\"event.preventDefault();auditAssignRelay()\"><div class=\"fields\">${mkSelect('agent','Agent actif',[['','Choisir…'],...as.map(a=>[a.email,a.name])],'').replace('<select ','<select required ')}${mkSelect('relay','Relais actif',[['','Choisir…'],...rs.filter(r=>r.state==='Actif').map(r=>[r.ref,r.name])],'').replace('<select ','<select required ')}</div><p><button class=\"button primary\">Rattacher</button> ${mkB('Annuler',\"auditForm='';render()\")}</p></form>`:''}${can?auditRelayEditor(m):''}${auditMessage?`<p role=\"status\" class=\"hint\">${esc(auditMessage)}</p>`:''}","");
 t("team-component", "<span class=\"push\"></span>${mkAdmin()&&m.status!=='PLANNED'?mkB('+ Attribuer / modifier un accès',", "<span class=\"push\"></span>${m.teamActions?'<button class=\"button primary\" data-b5-market-manager=\"team\">Gérer l’équipe et les invitations</button>':''}${mkAdmin()&&m.status!=='PLANNED'?mkB('+ Attribuer / modifier un accès',");
 t("network-component", "Le poste Comptoir Relais reste réservé à l'exécution.</p>", "Le poste Comptoir Relais reste réservé à l'exécution.</p>${m.networkActions?'<button class=\"button primary\" data-b5-market-manager=\"network\">Gérer le réseau du marché</button>':''}");
 t("local-team-read","auditTeamRows(m).map((p,i)=>","(m.localTeam||[]).map((p,i)=>");
 t("local-team-empty","'<tr><td colspan=\"5\">Aucun agent projeté.</td></tr>'","'<tr><td colspan=\"5\">'+(m.localTeam===null?'Non projeté':'Aucun agent projeté.')+'</td></tr>'");
 t("local-team-authority","auditCanLocal(m)","E.central||E.canLocal",2);
 t("local-invitation-state","p.state==='Invitation simulée'","p.state==='PENDING'");
 t("network-relay-source","auditRelayRows(m)","(m.relays||[])");
 t("network-agent-source","auditTeamRows(m).filter(p=>p.profile==='Agent relais'&&p.state==='Actif')","(m.relayAgents||[])");
 t("network-empty","'<tr><td colspan=\"5\">Aucun relais projeté.</td></tr>'","'<tr><td colspan=\"5\">'+(m.relays===null?'Non projeté':'Aucun relais projeté.')+'</td></tr>'");
 t("network-agent-names","as.filter(a=>a.relay===r.ref).map(a=>esc(a.name)).join(', ')||'—'","m.relayAgents===null?'Non projeté':as.filter(a=>a.relayId===r.id).map(a=>esc(a.name)).join(', ')||'—'");
 t("network-provider-right","rights[role].includes('providers')","E.allowed('providers')");
 t('registry-lead-label','Sans responsable actif','Sans responsable actif · vérifiés');
 // Keep the native button markup; only known local navigation is enabled, never a business writer.
 t('buttons-csp','onclick="${esc(act)}" ${disabled?\'disabled\':\'\'}','${E.buttonAttrs(act,disabled)}');
 // The remaining unrendered mutation confirmation branches are never entered in the local state.
 const out="/* Généré depuis V43 R1 gelée : B5 marchés. Ne pas éditer. */\n(function(root){'use strict';\nroot.V43B5Reference=function(E){\nconst esc=E.esc;const mk={q:E.query,filter:E.filter||'all',tab:E.detailTab||'overview',confirm:null,assign:false};const mkAdmin=()=>E.central,mkScope=()=>E.marketRows||[],mkReady=m=>m.ready===true;\n"+code+"\nreturn {heading:()=>'',body:()=>'<div class=\"mk43\">'+(E.marketRows===null?E.notProjected():E.selected?mkDossier(E.selected):mkRegistry())+'</div>',tab:()=>E.tab};\n};\n})(typeof window!=='undefined'?window:globalThis);\n";
 if(/\son\w+="|localStorage|simulation|démonstration|scénario/i.test(out))throw Error('B5 market residue');
 return {out,manifest:{destination:'markets',referenceSha256:'0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98',bodies:['Registre des marchés','Vue d’ensemble','Équipe & accès','Réseau & relais'],statements:parts.map(p=>({selector:p.selector,sha256:sha(p.source)})),transforms,generatedSha256:sha(out)}};
}


function extractCommunications(js,ast,sha){
 const names=['panel','infoRows','ccTabs','ccDocTypes','ccNotifTypes','ccStatus','ccScoped','ccFiltered','ccOption','ccRender'];
 const parts=names.map(name=>{
  const hits=ast.program.body.filter(n=>n.type==='FunctionDeclaration'&&n.id.name===name||n.type==='VariableDeclaration'&&n.declarations.some(d=>d.id.name===name));
  if(hits.length!==1)throw Error('B5 communications statement '+name);
  return {selector:(hits[0].type==='FunctionDeclaration'?'fn:':'var:')+name,source:js.slice(hits[0].start,hits[0].end)};
 });
 let code=parts.map(p=>p.source).join('\n');
 const transforms={};function t(n,a,b){if(code.split(a).length!==2)throw Error('B5 communications anchor '+n);code=code.replace(a,b);transforms[n]=1;}
 t("source-scope","ccRows.filter(r=>visibleMarkets().includes(r.m))","(E.communicationRows||[])");
 t("actor-reset","if(ccRole!==role){ccRole=role;ccFilter={q:'',cat:'',channel:'',state:'',from:'',to:'',context:''};ccSelected='';}","");
 t("query-input","oninput=\"ccSet('q',this.value)\"","data-b5-cc-filter=\"q\"");
 t("select-input","onchange=\"ccSet('${k}',this.value)\"","data-b5-cc-filter=\"${k}\"");
 t("from-input","onchange=\"ccSet('from',this.value)\"","data-b5-cc-filter=\"from\"");
 t("to-input","onchange=\"ccSet('to',this.value)\"","data-b5-cc-filter=\"to\"");
 t("reset-button","onclick=\"ccReset()\"","data-b5-cc-reset");
 t("detail-button","onclick=\"ccOpen('${r.id}')\"","data-b5-cc-open=\"${esc(r.id)}\"");
 t("tab-button","onclick=\"ccTab('${t}')\"","data-b5-cc-tab=\"${esc(t)}\"");
 t("context-label","scopeName()","E.scopeLabel");
 t("record-navigation","navReturn()+","");
 t("data-notice","Maquette · exemples fictifs distincts des preuves réelles. Aucun envoi, aucune génération.","Émissions journalisées · un envoi ne prouve pas une réception. Rattachements non établis visibles uniquement au central.");
 t("doc-detail","Exemple de métadonnées. Le PDF original privé sera consultable après raccordement ; aucun fichier fictif n’est émis.","Métadonnées du document transactionnel. Le PDF original est disponible uniquement si déjà matérialisé et vérifiable.");
 t("notif-detail","Exemple de journal. Aucun contenu sensible, code OTP ou lien d’authentification affiché. Envoi ≠ réception.","Journal d’émission. Client = propriétaire de la commande liée, pas destinataire attesté. Envoi ≠ réception.");
 t("detail-download","</p>`):'';","</p>${chosen.pdfReady?`<button class=\"link\" data-b5-cc-download=\"${esc(chosen.id)}\">Télécharger le PDF privé</button><span data-b5-cc-download-status role=\"status\"></span>`:''} `):'';");
 t("doc-status-filter","['generated','delivered','error']","['generated','pending','error','unknown']");
 t("notif-status-filter","['sent','failed','skipped','logged','open','acknowledged','resolved']","['sent','failed','skipped','logged','pending','link_generated','open','acknowledged','resolved','unknown']");
 t("summary-missing","const summary=!d&&!n?","const summary=E.communicationRows!==null&&!d&&!n?");
 t("table-missing","const table=`","const table=E.communicationRows===null?E.notProjected():`");
 t("count-label","'Registre · '+rows.length+' résultat(s)'","E.communicationRows===null?'Registre · Non projeté':'Registre · '+rows.length+' résultat(s)'");
 t("state-label","esc(ccStatus[r.state])","esc(ccStatus[r.state]||r.state)");
 t("category-label","const cats=d?ccDocTypes:n?ccNotifTypes:[...ccDocTypes,...ccNotifTypes];","const cats=d?ccDocTypes:n?[...ccNotifTypes,'Autre événement']:[...ccDocTypes,...ccNotifTypes,'Autre événement'];");
 t("document-ref","r.event||r.id","r.event||r.reference||r.id");
 t("detail-ref","'Détail · '+esc(chosen.id)","'Détail · '+esc(chosen.reference||chosen.id)");
 t("detail-canonical-id","[['Client',chosen.client]","[['Référence',chosen.reference||chosen.id],['Client',chosen.client]");
 t("search-ref","[r.id,r.client,r.ord,r.cat,r.event,r.m]","[r.id,r.reference,r.client,r.ord,r.cat,r.event,r.m]");
 t('statuses',"resolved:'Résolu (in-app)'","resolved:'Résolu (in-app)',pending:'En attente',link_generated:'Lien généré (pas un envoi)',unknown:'Non projeté'");
 const out="/* Généré depuis V43 R1 gelée : communications. Ne pas éditer. */\n(function(root){'use strict';\nroot.V43B5Reference=function(E){\nconst esc=E.esc;let tab=E.tab;const ccFilter=E.communicationFilter||{q:'',cat:'',channel:'',state:'',from:'',to:'',context:''};const ccSelected=E.communicationSelected||'';\n"+code+"\nreturn {heading:()=>'',body:()=>ccRender(),tab:()=>tab};\n};\n})(typeof window!=='undefined'?window:globalThis);\n";
 if(/\son\w+="|localStorage|ccRows|visibleMarkets\(|Maquette|fictif/i.test(out))throw Error('B5 communications residue');
 return {out,manifest:{destination:'communications',referenceSha256:'0b4779220cc97be7706433dc753c4f1051e6f0ea535de858e222866b7da8ca98',bodies:['Documents émis','Notifications émises','Suivi des émissions'],statements:parts.map(p=>({selector:p.selector,sha256:sha(p.source)})),transforms,generatedSha256:sha(out)}};
}

module.exports={extractB5};
