'use strict';
// Generator-owned Sourcing documents. Canonical controllers live only inside the lazy child.
const base='<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';
const styles='<link rel="stylesheet" href="/dashboards/v43/v43-tokens.css"><link rel="stylesheet" href="/dashboards/v43/v43.css">';
const script=name=>'<script src="/dashboards/v43/sourcing/'+name+'.js"></script>';
function assertNoCanonicalAssets(name,html){
  if(/<\s*(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'][^"']*\/dashboards\/canonical\//i.test(html))throw Error('Sourcing: chargement Canonical statique interdit dans '+name);
}
function buildSourcingShells(){
  const page=base+'<title>Komerce — Sourcing Live</title>'+styles+'</head><body><main id="main"></main>'
    +script('sourcing-reference')+script('sourcing-read')+'</body></html>\n';
  const result={page,toolsPage:page};
  for(const [name,html] of Object.entries(result))assertNoCanonicalAssets(name,html);
  return result;
}
module.exports={buildSourcingShells,assertNoCanonicalAssets};
