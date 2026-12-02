// usage: node show.js <id> [maxLines] : résumé compact de la géométrie (premier élément par rôle/prop)
const r=require('../../../docs/recette/responsable-hub-v35/pixel-v42/rapport'+(process.env.PART?'.partiel':'')+'.json').resultats.find(x=>x.id===process.argv[2]);
const seen=new Set();let n=0;console.log(r.id,r.pct+'%',JSON.stringify(r.sizeMaquette),JSON.stringify(r.sizeApp));
for(const g of r.geometrie||[]){const k=g.role+g.prop;if(seen.has(k))continue;seen.add(k);console.log(g.role+'#'+(g.i??'')+' '+g.prop+' M='+g.maquette+' A='+g.app);if(++n>=+(process.argv[3]||60))break;}
