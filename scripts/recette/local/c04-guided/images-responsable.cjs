/** @komerce-arch-lite
 * @role manager-recipe-pictures
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Photographs each native V44 screen of the market manager recipe on the local P16 bench, decisive control outlined. Fictitious data, reads only: opens tabs and records, never submits.
 * @db-read none
 * @db-write none
 * @impact-areas recette
 */
'use strict';
const path=require('node:path'),{createRequire}=require('node:module');
const {MISSIONS,urlOf}=require('../../../../public/dashboards/v44/bridge/manager-recipe.js');
const out=process.env.KOMERCE_GESTES_DIR,base='http://127.0.0.1:3918',market=process.env.KOMERCE_IMAGES_MARKET||'CM',vault=JSON.parse(process.env.KOMERCE_RECIPE_MARKET_VAULT||'{}');
const email='rm5712.manager.'+market.toLowerCase()+'@komerce.test';if(!out||!vault[email])throw Error('GESTES_DIR_ET_COFFRE_REQUIS');
const {chromium}=createRequire(path.join(process.env.KOMERCE_RECIPE_RUNTIME,'package.json'))('playwright');
// Onglets à ouvrir, puis commande encadrée.
const AIM={pilotage:[[],'Voir les alertes'],equipe:[['Équipe & accès']],relais:[['Réseau & relais']],prestataires:[[],'Gérer les prestataires'],produits:[['@first'],/^Publier$/],prix:[['En vente','@first'],'Enregistrer le prix'],retrait:[['En vente','@first'],'Retirer de la vente'],
 commande:[[],'@row'],clients:[[],'@row'],transport:[[],'Commande'],hub:[[],'Voir'],encaisser:[['À encaisser'],'Encaisser'],preparation:[['À réceptionner']],douane:[[],'Douane'],arrivee:[['À réceptionner']],remise:[['À remettre']],ventes:[[],'Paiements en attente'],caisse:[[],'Trésorerie'],resultat:[[],'Rentabilité'],alertes:[[],'Mes exceptions'],litige:[[],'Litiges clients'],invendus:[[],'Invendus']};
(async()=>{const browser=await chromium.launch(),page=await (await browser.newContext({viewport:{width:1440,height:900}})).newPage();
 await page.goto(base+'/login.html');const ok=await page.evaluate(a=>fetch('/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(a)}).then(r=>r.status),{email,password:vault[email].password});if(ok!==200)throw Error('CONNEXION_REFUSEE');
 const only=process.argv.slice(2);
 for(const m of MISSIONS){if(m.page==='boutique'||only.length&&!only.includes(m.id))continue;const [open=[],aim]=AIM[m.id];
  await page.goto('about:blank');await page.goto(base+urlOf(m,market));await page.waitForTimeout(5000);
  const find=async text=>{for(const f of [...page.frames()].reverse()){const all=f.locator(text==='@row'?'td button,td a':'button,[role=tab],a,h2').filter(typeof text!=='string'?{hasText:text}:text==='@row'?{}:{hasText:text==='@first'?/KPR-\d+/:text});for(let i=0,n=Math.min(await all.count(),30);i<n;i++){const x=all.nth(i);if(await x.isVisible()&&!await x.evaluate(e=>!!e.closest('body>header,#nav')))return x;}}return null;};
  let last=null;for(const t of open){last=await find(t);if(!last){console.log(m.id,'introuvable :',t);break;}await last.click();await page.waitForTimeout(2500);}
  const target=aim?await find(aim):await find(open.at(-1));if(target)await target.evaluate(e=>{e.style.outline='4px solid #fb7a24';e.style.outlineOffset='3px';});else console.log(m.id,'cible introuvable');
  await page.screenshot({path:path.join(out,'marche-'+m.id+'-1.png')});
 }await browser.close();})().catch(e=>{console.error(e.message);process.exit(1);});
