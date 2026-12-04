'use strict';
// Generator-owned Sourcing documents. Canonical controllers live only inside the lazy child.
const base='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
const styles='<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css"><link rel="stylesheet" href="/dashboards/v43/sourcing/sourcing-legacy-panel.css">';
const script=name=>'<script src="/dashboards/v43/sourcing/'+name+'.js"></script>';
function assertNoCanonicalAssets(name,html){
  if(/<\s*(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'][^"']*\/dashboards\/canonical\//i.test(html))throw Error('Sourcing: chargement Canonical statique interdit dans '+name);
}
function buildSourcingShells(){
  const page=base+'<title>Komerce — Sourcing Live</title>'+styles+'</head><body><main id="main"></main>'
    +'<details data-v43-sourcing-panel class="v43-legacy-panel"><summary>Autres actions</summary></details>'
    +script('sourcing-reference')+script('sourcing-read')+script('sourcing-legacy-panel')+'</body></html>\n';
  const legacyPage=base+'<title>Komerce — Actions Sourcing</title>'+styles+'</head><body class="v43-legacy-child">'
    +'<nav aria-label="Actions Sourcing"><button type="button" data-v43-sourcing-close>Retour à Sourcing Live</button> · '
    +'<a href="./tools-legacy.html?view=sources">Sources</a> · <a href="./tools-legacy.html?mode=manual">Import manuel</a> · '
    +'<a href="./tools-legacy.html?tab=candidates">Candidats</a> · <a href="./tools-legacy.html?mode=partners">Fournisseurs</a> · '
    +'<a href="./tools-legacy.html?tab=portfolio">Portefeuille</a></nav><main id="sourcing-tools"></main>'
    +script('sourcing-legacy-panel')+'</body></html>\n';
  const result={page,toolsPage:page,legacyPage};
  for(const [name,html] of Object.entries(result))assertNoCanonicalAssets(name,html);
  return result;
}
module.exports={buildSourcingShells,assertNoCanonicalAssets};
