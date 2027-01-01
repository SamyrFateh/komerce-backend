/** @komerce-arch-lite
 * @role c04-chromium-gestures
 * @domain recette
 * @layer script
 * @owner backend-core
 * @purpose Plays each business step of the C04/M06 journey in the real V44 screens, exactly as the partner guide describes it; clicks, fields and scans only, never a direct API call or an SQL write. Partly played steps resume on the first missing item.
 * @db-read purchase_lines, suppliers, purchase_orders, purchase_order_authorizations, manual_purchase_executions, international_shipments, order_reference_unit_labels, orders, order_items, product_skus, local_stock, markets, market_delegation_audit, product_market_price_drafts, products
 * @db-write none
 * @impact-areas recette, safety
 */
'use strict';
const {avecOnglets}=require('../../hub-entrepot-onglets');
const O=require('./oracles.cjs'),{need,err}=require('./model.cjs');
module.exports=function gestures({open,fresh,db,gate}){
 const one=async(s,p)=>(await db.query(s,p)).rows[0]||null;
 // ---- boîte à outils : tout élément est cherché dans la page et ses postes intégrés
 const ctl=async p=>{const o=[];for(const f of p.frames())o.push(...await f.evaluate(()=>[...document.querySelectorAll('button,input,select,textarea,summary')].filter(e=>e.offsetParent&&!e.closest('[data-v44-post-sidebar]')).map(e=>e.tagName[0]+':'+(e.innerText||e.placeholder||e.getAttribute('aria-label')||e.name||e.id||'').replace(/\s+/g,' ').slice(0,60)+(e.disabled?' [off]':''))).catch(()=>[]));return o.join(' ; ');};
 const txt=async p=>{let o='';for(const f of p.frames())o+=(await f.locator('body').innerText().catch(()=>''))+'\n';return o.replace(/\n+/g,' | ');};
 const find=async(p,sel,n=30)=>{
  for(let i=0;i<n;i++){for(const f of p.frames()){const l=typeof sel==='string'?f.locator(sel):sel(f),c=await l.count().catch(()=>0);for(let k=0;k<c;k++)if(await l.nth(k).isVisible().catch(()=>false)&&await l.nth(k).isEnabled().catch(()=>false))return l.nth(k);}await p.waitForTimeout(300);}
  throw Object.assign(err('ECRAN_ELEMENT_ABSENT'),{detail:String(sel).slice(0,160)+' — visibles : '+(await ctl(p)).slice(0,500)});};
 const click=async(p,sel,w=1500)=>{await(await find(p,sel)).click();await p.waitForTimeout(w);};
 const btn=(p,name,w)=>click(p,f=>f.getByRole('button',{name}),w).catch(e=>{throw Object.assign(e,{detail:'bouton '+name+' : '+(e.detail||e.message)});});
 const has=async(p,sel,n=4)=>find(p,sel,n).then(()=>true,()=>false);
 const go=async(M,role,url='/admin')=>{await release((await open(M,role,url)).page);const {page}=await open(M,role,url,true);page.setDefaultTimeout(9000);await page.waitForTimeout(3000);if(/^\/admin(\?|$)/.test(url)){await market(page,M);if(role==='hub'&&await has(page,f=>f.getByRole('button',{name:'← Vue d’ensemble'}),2))await btn(page,'← Vue d’ensemble',2500);}return page;};
 /** Le dossier terminé est rendu tout de suite : sinon le poste suivant attend l'expiration de la réservation. */
 const release=async p=>{for(let i=0;i<4&&await has(p,f=>f.getByRole('button',{name:/^Libérer/}),1);i++)await(await find(p,f=>f.getByRole('button',{name:/^Libérer/}),1)).click({timeout:3000}).then(()=>p.waitForTimeout(700)).catch(()=>{});};
 const market=async(p,M)=>{for(const f of p.frames()){const m=f.locator('#market');if(await m.count()&&await m.first().isVisible()&&await m.first().isEnabled()){if(await m.first().inputValue()!==M){await m.first().selectOption(M);await p.waitForTimeout(3000);}return;}}};
 /** « Prendre en charge » : la réservation native est obligatoire ; si un autre poste la tient encore, on attend son expiration. */
 const claim=async p=>{for(let i=0,calme=0;i<16;i++){
   try{await(await find(p,f=>f.getByRole('button',{name:/^Prendre en charge/}),14)).click();await find(p,f=>f.getByRole('button',{name:/^Libérer/}),20);return true;}catch{}
   if(await has(p,f=>f.getByRole('button',{name:/^Libérer/}),1))return true;
   if(/ · consultation/.test(await txt(p)))await p.waitForTimeout(8000);else if(++calme>=3)return false;}return false;};
 /** Plusieurs KomBox peuvent être listées : la bonne est choisie par sa référence. */
 const choose=async(p,ref)=>{for(const f of p.frames()){const q=f.locator('select').filter({hasText:ref});if(await q.count()&&await q.first().isVisible()){const v=await q.first().locator('option').filter({hasText:ref}).first().getAttribute('value');if(await q.first().inputValue()!==v){await q.first().selectOption(v);await p.waitForTimeout(1500);}}}};
 const fillAll=async(p,map)=>{for(const f of p.frames())for(const [k,v] of Object.entries(map)){const l=f.locator('[name="'+k+'"]');for(let i=0;i<await l.count();i++){const e=l.nth(i);if(!await e.isVisible()||!await e.isEnabled())continue;if(await e.getAttribute('type')==='checkbox')await e.check();else if(await e.evaluate(n=>n.tagName)==='SELECT')await e.selectOption(v);else await e.fill(String(v));}}};
 const scan=async(p,code)=>{await(await find(p,f=>f.getByPlaceholder('Scanner un QR…'))).fill(code);await btn(p,'Valider',2000);};
 const manual=async(p,ph,code)=>{for(let t=0;t<20;t++){for(const f of p.frames()){const l=f.getByPlaceholder(ph);for(let i=0;i<await l.count();i++){const e=l.nth(i),d=e.locator('xpath=ancestor::details[1]');if(await d.count()&&!await d.evaluate(x=>x.open)){if(!await d.locator('summary').first().isVisible())continue;await d.locator('summary').first().click();}if(!await e.isVisible())continue;await e.fill(code);return d;}}await p.waitForTimeout(300);}throw Object.assign(err('ECRAN_SAISIE_ABSENTE'),{detail:ph});};
 const form=async(p,title,v)=>{let host;for(let t=0;t<20&&!host;t++){for(const f of p.frames()){const d=f.locator('details,section,form').filter({hasText:title}).filter({has:f.getByRole('button',{name:'Enregistrer'})}).last();if(await d.count()){host=d;break;}}if(!host)await p.waitForTimeout(300);}need(host,'ECRAN_FORMULAIRE_ABSENT');
  if(await host.evaluate(e=>e.tagName==='DETAILS'&&!e.open)){await host.locator('summary').first().click();await p.waitForTimeout(300);}
  for(const [k,x] of Object.entries(v)){const e=host.locator('[name="'+k+'"]').first();if(await e.evaluate(n=>n.tagName)==='SELECT')await e.selectOption(x);else await e.fill(x);}
  await host.getByRole('button',{name:'Enregistrer'}).last().click();await p.waitForTimeout(3500);};
 /** Menu horizontal : la rubrique est ouverte d'abord si l'entrée n'est pas affichée. */
 const menu=(p,id)=>unfold(p,p.locator('[data-v44-mock-entry="'+id+'"]').first());
 const unfold=async(p,e)=>{await e.waitFor({state:'attached',timeout:20000});
  if(!await e.isVisible()){const g=await e.evaluate(n=>n.closest('[data-v44-direction-group]')?.dataset.v44DirectionGroup),d=p.locator('[data-v44-domain="'+g+'"]');if(g&&await d.count()){await d.click();await p.waitForTimeout(2500);}}await e.click();await p.waitForTimeout(4000);};
 // ---- gestes par étape
 const facts=async(c,p)=>p.product_id?{ok:true,facts:p}:O.product(db,p,gate).then(r=>{need(r.facts,'PRODUIT_NON_ADMIS');return r;});
 const doing=(c,k)=>one(`SELECT l.purchase_order_id IS NOT NULL po,EXISTS(SELECT 1 FROM purchase_order_authorizations a WHERE a.purchase_order_id=o.id AND a.authorization_type='purchase_commitment') c,EXISTS(SELECT 1 FROM manual_purchase_executions e WHERE e.purchase_order_id=o.id) x,
   EXISTS(SELECT 1 FROM purchase_order_authorizations a WHERE a.purchase_order_id=o.id AND a.authorization_type='supplier_payment') p,purchase_line_received_quantity(l.id)>0 r,(SELECT count(*) FROM order_reference_unit_labels u WHERE u.order_item_id=l.order_item_id)>0 e
   FROM purchase_lines l JOIN suppliers s ON s.id=l.supplier_id LEFT JOIN purchase_orders o ON o.id=l.purchase_order_id WHERE s.name=$1 AND l.cancelled_at IS NULL AND ($2::uuid IS NULL OR l.order_item_id IN (SELECT id FROM order_items WHERE order_id=$2))`,[k.supplier,c.orderId||null]).then(x=>x||{});
 /** Couleur, taille… : le client choisit la première valeur disponible de chaque choix encore ouvert. */
 const options=async p=>{const v=p.locator('#k-modal-variants [data-axis-key]');if(!await v.first().waitFor({state:'visible',timeout:4000}).then(()=>true,()=>false))return;
  for(let i=0;i<await v.count();i++){const a=v.nth(i);if(await a.locator('button[aria-pressed="true"]').count())continue;await a.locator('button[data-option-state="AVAILABLE"]').first().click();await p.waitForTimeout(700);}};
 const imports=c=>c.products.filter(p=>p.source==='IMPORT');
 const achat=async(c,k)=>{const p=await go(c.market,'direction_hub','/admin?hub=ancien');
  if(!await has(p,f=>f.getByRole('button',{name:'← Vue d’ensemble'}),2)){if(!await has(p,'[data-v44-purchase-preparation]',2))await click(p,f=>f.getByRole('button',{name:'Kanban',exact:true}),2000);await click(p,'[data-v44-purchase-preparation] > summary');}
  await p.waitForTimeout(1500);
  const mark=k.po?RegExp(k.tag+'|'+k.po):k.tag;for(let n=0;n<4;n++){await click(p,f=>f.getByRole('button').filter({hasText:mark}).filter({hasNotText:' · '+c.market+' · RECETTE'}),4500);const seen=await ctl(p);if((await txt(p)).split(k.tag).length-1>=2||seen.includes('Préparer le bon fournisseur')||k.po&&seen.includes('B:'+k.po))break;}return p;};
 /** Bureau du responsable : l'achat s'ouvre depuis l'onglet « Achats », par sa référence ou son fournisseur. */
 const bureau=async(c,k)=>{const p=await go(c.market,'direction_hub');await click(p,'[data-hd-tab="achats"]',800);
  const po=(await one('SELECT l.purchase_order_id id FROM purchase_lines l JOIN suppliers s ON s.id=l.supplier_id WHERE s.name=$1 AND l.cancelled_at IS NULL AND ($2::uuid IS NULL OR l.order_item_id IN (SELECT id FROM order_items WHERE order_id=$2)) ORDER BY l.created_at DESC LIMIT 1',[k.supplier,c.orderId||null]))?.id;
  await click(p,f=>f.locator('.hd tr').filter({hasText:po?'PO-'+po.slice(0,4).toUpperCase():k.supplier}).getByRole('button'),2500);return p;};
 /** Commander : moyen, devis, un bouton. Une commande de recette est envoyée en simulation par l'écran lui-même. */
 const commander=async p=>{await(await find(p,'.hd-dialog .hd-choice label:has([value="other"])')).click();await(await find(p,'.hd-dialog [name="proof"]')).fill('RECETTE');await click(p,'[data-geste="hub.commander"]',6000);};
 const atelier=async(c,k,poste)=>{const p=await go(c.market,'hub','/admin?hub=ancien');await btn(p,poste,2500);await click(p,f=>f.locator('[data-v44-agent-workshop] button').filter({hasText:k.tag}),2500);await claim(p);return p;};
 const codes=c=>O.codes(db,c.orderId);
 /** Fiche d'un produit du pays : « À publier » s'il n'est pas décidé, « En vente » sinon. */
 const fiche=async(p,ref,tab)=>{await p.locator('[data-v44-domain="products"]').click();await find(p,f=>f.getByRole('group',{name:'Étapes'}),60);if(tab==='À publier')await btn(p,/^Prix à fixer/,2500);else{await btn(p,/^En vente/,2500);await(await find(p,f=>f.getByPlaceholder('Nom ou référence'),60)).fill(ref);}await click(p,'button[data-product-ref="'+ref+'"]',2000);};
 // ---- postes Hub à la douchette
 const say1=async(p,re)=>{if(re)await p.waitForFunction(x=>new RegExp(x).test(document.getElementById('instruction').textContent),re.source,{timeout:15000});return p.evaluate(()=>({instruction:document.getElementById('instruction').textContent,feedback:document.getElementById('feedback').textContent,signal:document.getElementById('feedback').className}));};
 const scan1=async(p,code,re)=>{await p.evaluate(()=>{document.getElementById('feedback').textContent='…';});await p.keyboard.type(code);await p.keyboard.press('Enter');await p.waitForFunction(()=>document.getElementById('feedback').textContent!=='…',null,{timeout:20000});const o=await say1(p);if(re)need(re.test(o.feedback),'SCAN_INATTENDU:'+o.feedback);return o;};
 const boss=async(p,sel,re)=>{await p.evaluate(()=>{document.getElementById('bossmsg').textContent='';});await p.locator(sel).first().click();await p.waitForFunction(()=>document.getElementById('bossmsg').textContent!=='',null,{timeout:15000});const t=await p.locator('#bossmsg').innerText();need(re.test(t),'RESPONSABLE_HUB:'+t);return t;};
 const chief=async(c,f,role)=>{const {page}=await open(c.market,role,'/admin/hub-entrepot',true);await page.waitForSelector('[data-do=station]',{state:'attached',timeout:20000});return f(avecOnglets(page));};
 const box=async(b,c,rail)=>{await b.selectOption('#lane-relay',c.relayId);await b.selectOption('#lane-rail',rail);await boss(b,'[data-do=box]',/ouverte/);};
 /** Un poste libre par activité ; le responsable en ouvre un s'il en manque. */
 const station=(c,activity)=>chief(c,async b=>{const free=()=>one("SELECT id,code FROM hub_scan_stations WHERE activity=$1 AND parcel_unit_id IS NULL AND pending IS NULL AND COALESCE(mode->>'shipment','')='' ORDER BY code LIMIT 1",[activity]);let s=await free();
   if(!s){const code=(await boss(b,'[data-do=station]',/ouvert$/)).match(/POSTE \d+/)[0];if(activity!=='SORT'){const {id}=await one('SELECT id FROM hub_scan_stations WHERE code=$1',[code]);await b.evaluate(()=>{document.getElementById('bossmsg').textContent='';});await b.selectOption('[data-activity="'+id+'"]',activity);await b.waitForFunction(()=>/modifiée/.test(document.getElementById('bossmsg').textContent));}return code;}return s.code;},'direction_hub');
 const post=async(c,code)=>{const {page}=await open(c.market,'hub','/admin/hub-poste?poste='+encodeURIComponent(code),true);await page.waitForFunction(()=>/Scanner|terminé|Porter|remis/i.test(document.getElementById('instruction')?.textContent||''),null,{timeout:20000});return page;};
 /** Pièces attendues de la commande chez ce fournisseur : PO, étiquette imprimée, rail. */
 const piece=async(c,k)=>(await db.query("SELECT l.purchase_order_id po,h.qr_value qr,COALESCE(i.requested_transport_rail::text,'SEA_STANDARD') rail FROM purchase_lines l JOIN suppliers s ON s.id=l.supplier_id JOIN order_items i ON i.id=l.order_item_id JOIN hub_scan_labels h ON h.purchase_line_id=l.id WHERE s.name=$1 AND l.cancelled_at IS NULL AND i.order_id=$2 ORDER BY h.unit_number",[k.supplier,c.orderId])).rows;
 const G={
  /** Prix et publication : une fiche par produit, dans « Produits ». */
  PRICE_PUBLICATION:async c=>{const p=await go(c.market,'responsable');
   for(const x of c.products){const r=await facts(c,x);if(r.ok)continue;const ref=r.facts.product_ref;
    await p.locator('[data-v44-domain="products"]').click();await(await find(p,f=>f.getByPlaceholder('Nom ou référence'),60)).fill(ref);
    await click(p,'button[data-product-ref="'+ref+'"]',1500);await(await find(p,'.tv-fiche-publication [name="price"]')).fill(String(x.price));await p.waitForTimeout(3000);await click(p,'[data-geste="fiche.publier"]',4000);}},
  LOCAL_STOCK:async c=>{const p=await go(c.market,'responsable');await menu(p,'economy');await btn(p,'Offre locale',3000);
   for(const x of c.products.filter(y=>y.source==='LOCAL_STOCK')){const {product_id:id,product_ref}=(await facts(c,x)).facts,row='[data-local-offer-row="'+id+'"]';
    if(!await one("SELECT 1 ok FROM market_delegation_audit a JOIN markets m ON m.id=a.market_id WHERE m.code=$1 AND a.action='LOCAL_STOCK_RECEIPT' AND a.payload_after->>'proof_ref'=$2",[c.market,'RECETTE-'+x.tag])){
     await btn(p,'Déclarer une réception',600);const f=await find(p,'form[data-local-offer-receipt]');await f.locator('[name=product_search]').fill(product_ref);await f.locator('[name=product_id] option[value="'+id+'"]').waitFor({state:'attached',timeout:15000});await f.locator('[name=product_id]').selectOption(id);await f.locator('[name=relais_id]').selectOption({label:c.relay});await f.locator('[name=qty_received]').fill('3');await f.locator('[name=proof_ref]').fill('RECETTE-'+x.tag);await f.getByRole('button',{name:'Enregistrer la réception'}).click();await p.waitForTimeout(3500);}
    const e=(await find(p,row)).locator('[data-local-offer-toggle="ENABLED"]');if(await e.count()){await e.click();await p.waitForTimeout(3000);}
    await(await find(p,row)).scrollIntoViewIfNeeded();}},
  BUYER:async c=>{await fresh(c.market,'client');const p=await go(c.market,'client','/boutique/?market='+c.market);
   need(!/[1-9]/.test(await p.locator('#k-cart-btn').innerText().catch(()=>'')),'PANIER_NON_VIDE');
   for(const x of c.products){const id=(await facts(c,x)).facts.product_id;await p.fill('#k-search-input','');await p.fill('#k-search-input',x.name);const it=p.locator('#k-search-dropdown .k-search-item[data-id="'+id+'"]');await it.waitFor({timeout:15000});await it.click();await p.locator('#k-modal-name').waitFor();await p.waitForTimeout(800);await options(p);await p.locator('#k-add-cart-btn').click();await p.waitForTimeout(600);
    if(await p.locator('#k-modal-close').isVisible())await p.locator('#k-modal-close').click({timeout:3000}).catch(()=>{});await p.locator('#k-modal-name').waitFor({state:'hidden',timeout:5000}).catch(()=>{});}
   for(let q=1;q<(c.qty||1);q++){await p.locator('#k-sc-items .k-sc-step-plus').first().click();await p.waitForTimeout(700);}
   if(c.tune)await c.tune(p);
   await p.locator('#k-sc-checkout').click();await p.locator('#k-order-modal.open').waitFor();await p.waitForTimeout(1500);
   const cash=p.locator('input[name="payment_mode"][value="cash_relais"]');if(!await cash.isChecked())await cash.check({force:true});await p.waitForTimeout(1500);
   if(!(await p.locator('#ck-relais-summary').innerText()).includes(c.relay)){await p.locator('#ck-relais-summary').click();const o=p.locator('.ck-relais-overlay.is-open');await o.waitFor();
    const mine=o.locator('.ck-relais-auto').filter({hasText:c.relay});for(const i of await o.locator('button[data-ile]').evaluateAll(n=>n.map(x=>x.dataset.ile))){if(await mine.count())break;await o.locator('button[data-ile="'+i+'"]').click();}
    if(await mine.count()){if(await mine.first().evaluate(e=>e.matches('button')))await mine.first().click();await o.locator('.ck-relais-sheet-cta').click();}}
   need((await p.locator('#ck-relais-summary').innerText()).includes(c.relay),'RELAIS_DU_PANIER_DIFFERENT');
   if(c.hold)return;
   const ok=p.locator('#btn-confirm-order');await(c.double?ok.dblclick():ok.click());await p.waitForTimeout(3500);},
  RELAY_CASH:async c=>{const p=await go(c.market,'relais');await(await find(p,f=>f.getByPlaceholder('Référence commande ou article'))).fill(c.ref);await btn(p,'Rechercher',2500);await click(p,f=>f.locator('button[data-counter-order="'+c.ref+'"]'),2500);await btn(p,/^J’ai reçu et compté/,4000);},
  LOCAL_RELAY_AVAILABLE:async c=>{const p=await go(c.market,'relais');await unfold(p,p.getByRole('button',{name:'Réception & tri',includeHidden:true}).first());const card=await find(p,'[data-v44-local-receipt="'+c.ref+'"]');await card.locator('[data-do="relay-local-receipt"]').click();await p.waitForTimeout(4000);},
  // Un seul geste : articles, moyen, devis. COMMITMENT ne fait que reprendre une commande interrompue.
  PO_PREPARE:async c=>{for(const k of imports(c)){if((await doing(c,k)).po)continue;const p=await bureau(c,k);if(c.cut)await p.route('**/authorize-commitment',r=>r.abort());await commander(p);if(c.cut)await p.unroute('**/authorize-commitment');}},
  COMMITMENT:async c=>{for(const k of imports(c)){if((await doing(c,k)).c)continue;await commander(await bureau(c,k));}},
  CJ_NATIVE_PAYMENT_SIMULATION:async c=>{for(const k of imports(c)){if((await doing(c,k)).x)continue;let p=await bureau(c,k);
   // Achat autorisé mais pas encore envoyé (reprise) : l'envoi simulé d'abord.
   if(await p.locator('.hd-dialog').getByRole('button',{name:'Attester l’envoi fournisseur simulé'}).count()){await btn(p,'Attester l’envoi fournisseur simulé',4000);p=await bureau(c,k);}
   await btn(p,'Confirmer l’achat fournisseur simulé',4000);}},
  SUPPLIER_PAYMENT_AUTHORIZATION:async c=>{for(const k of imports(c)){if((await doing(c,k)).p)continue;const p=await bureau(c,k);await(await find(p,'.hd-dialog [name="amount"]')).fill(String(k.cost));await(await find(p,'.hd-dialog [name="proof"]')).fill('RECETTE');await click(p,'[data-geste="hub.regler"]',4000);}},
  // Hub à la douchette : poste Tri (réception et rangement), poste Fermeture, poste Départ. Le responsable Hub ouvre postes, KomBox et expédition.
  RECEIVING:async c=>{const code=await station(c,'SORT'),p=await post(c,code);
   for(const k of imports(c)){if((await doing(c,k)).r)continue;const w=await piece(c,k);need(w.length,'ETIQUETTE_ABSENTE');
    await scan1(p,'KOM-IN-'+w[0].po.replace(/-/g,'').toUpperCase(),/Colis ouvert|repris/i);
    for(const l of w){let o=await scan1(p,l.qr);
     if(!/^(KOMBOX|VOIE)/.test(o.instruction)){await chief(c,b=>box(b,c,l.rail),'direction_hub');o=await say1(p,/^(KOMBOX|VOIE)/);}
     const d=o.instruction,q=/^VOIE/.test(d)?d:(await one("SELECT qr_value q FROM hub_scan_labels WHERE target_type='COMBOX' AND short_alias=$1",[d.slice(7)]))?.q;need(q,'CONTENANT_SANS_CODE');const z=await scan1(p,q);need(z.signal==='good','PIECE_REFUSEE:'+z.feedback);}
    const f=await scan1(p,'TERMINE');need(f.signal!=='bad','COLIS_NON_TERMINE:'+f.feedback);}},
  DIRECT_COMBOX:async c=>{const code=await station(c,'PACK'),p=await post(c,code),x=await codes(c);need(x.box,'KOMBOX_NON_CREEE');const q=(await one("SELECT l.qr_value q,l.physical_unit_id id FROM hub_scan_labels l WHERE l.target_type='COMBOX' AND l.short_alias=$1",[x.box.code]));
   let o=await scan1(p,q.q);if(/encore attendue/.test(o.feedback)){await chief(c,async b=>{await b.fill('[data-reason="b-'+q.id+'"]','RECETTE');await b.click('[data-approve="'+q.id+'"]');await b.waitForFunction(()=>/autorisée/.test(document.getElementById('bossmsg').textContent));},'direction_hub');o=await scan1(p,q.q);}
   need(o.signal!=='bad','KOMBOX_REFUSEE:'+o.feedback);await scan1(p,'1.2 kg');o=await scan1(p,q.q);need(o.signal==='good','KOMBOX_NON_FERMEE:'+o.feedback);},
  SHIPMENT_HANDOVER:async c=>{const code=await station(c,'SHIP'),x=await codes(c);let ref=x.box.shipment,badge;const q=(await one("SELECT qr_value q FROM hub_scan_labels WHERE target_type='COMBOX' AND short_alias=$1",[x.box.code])).q;
   await chief(c,async b=>{if(!ref){await b.selectOption('#ship-market',c.market);ref=(await boss(b,'[data-do=shipment]',/ouverte/)).split(' ')[0];}
    // Le badge imprimé porte un QR : sa valeur est celle que l'écran du responsable a reçue, pour le transitaire de ce marché.
    const got=b.waitForResponse(r=>r.url().endsWith('/api/hub-station/supervision')&&r.ok());await b.reload();const list=(await(await got).json()).forwarders,name=(await one('SELECT full_name n FROM users WHERE id=$1',[c.forwarderId||null]))?.n;badge=(list.find(f=>f.name===name)||list[0])?.badge;},'direction_hub');need(badge,'BADGE_TRANSITAIRE_ABSENT');
   const p=await post(c,code);let o=await scan1(p,ref);need(o.signal!=='bad','EXPEDITION_REFUSEE:'+o.feedback);if(!x.box.shipment){o=await scan1(p,q);need(o.signal==='good','KOMBOX_NON_CHARGEE:'+o.feedback);}
   for(let i=0;i<2&&!/Badge/.test(o.instruction);i++)o=await scan1(p,'TERMINE');o=await scan1(p,badge);need(o.instruction==='Prise en charge','BADGE_REFUSE:'+o.feedback);o=await scan1(p,'PRISE EN CHARGE');need(o.signal==='good','DEPART_REFUSE:'+o.feedback);},
  // Transitaire puis douane : la carte propose un geste à la fois, le robot fait celui qu'elle affiche.
  FORWARDER:async c=>{const p=await go(c.market,'transitaire'),x=await codes(c);await btn(p,RegExp('^'+x.box.shipment),3000);
   for(let i=0;i<9;i++){if((await one('SELECT stage FROM international_shipments WHERE reference=$1',[x.box.shipment])).stage==='arrived')return;
    const card=p.locator('[data-v44-shipment-steps] .v44-step');await card.waitFor({timeout:20000});const title=await card.locator('h3').innerText();
    for(const [n,v] of [['qr_code',x.box.code],['tracking_reference','FICTIF'],['container_reference','FICTIF']])if(await card.locator('[name='+n+']').count())await card.locator('[name='+n+']').fill(v);
    if(await card.locator('[name=container_sealed]').count())await card.locator('[name=container_sealed]').check();
    await card.locator('button.primary').click();await p.waitForTimeout(4000);need(!await p.locator('.v44-step-note.is-bad').count(),'GESTE_REFUSE:'+title+' '+await p.locator('.v44-step-note').first().innerText().catch(()=>''));}},
  CUSTOMS:async c=>{const p=await go(c.market,'responsable'),x=await codes(c),st=()=>one('SELECT stage,customs_shipment_id c FROM international_shipments WHERE reference=$1',[x.box.shipment]);await unfold(p,p.getByRole('button',{name:'Douane',exact:true,includeHidden:true}).first());await market(p,c.market);
   const card=p.locator('[data-v44-shipment-steps] .v44-step'),done=async()=>{await p.waitForTimeout(4500);need(!await p.locator('.v44-step-note.is-bad').count(),'DOUANE_REFUSEE:'+await p.locator('.v44-step-note').first().innerText().catch(()=>''));};
   if((await st()).stage==='arrived'){await btn(p,RegExp('^'+x.box.shipment),3000);await card.waitFor({timeout:20000});
    for(const [n,v] of [['declared_value','1000'],['duties','0'],['receipt','RECETTE'],['release_note','RECETTE']])if(await card.locator('[name='+n+']').count())await card.locator('[name='+n+']').fill(v);
    if(c.linkOnly){await card.getByRole('button',{name:/bon à enlever plus tard/}).click();await done();return;}
    await card.locator('button.primary').click();await done();}
   await btn(p,/À acheminer/,2500);await btn(p,RegExp('^'+x.box.shipment),2500);await card.waitFor({timeout:20000});await card.locator('button.primary').click();await done();},
  RELAY_RECEIPT:async c=>{const p=await go(c.market,'relais'),x=await codes(c);await unfold(p,p.getByRole('button',{name:'Réception & tri',includeHidden:true}).first());await scan(p,x.box.code);for(const a of x.articles)await scan(p,a.code);await btn(p,'C’est reçu',4000);},
  // Une pièce absente de la KomBox : tout est scanné sauf elle, puis le manque est déclaré.
  RELAY_SHORTAGE:async c=>{const p=await go(c.market,'relais'),x=await codes(c);need(x.articles.length,'AUCUN_ARTICLE');await unfold(p,p.getByRole('button',{name:'Réception & tri',includeHidden:true}).first());await scan(p,x.box.code);for(const a of x.articles.slice(1))await scan(p,a.code);
   await(await find(p,'#v43ReceiptGap')).check();await(await find(p,'#v43ReceiptProof')).fill('RECETTE : une pièce absente de la KomBox');await btn(p,'Terminer avec un manque',4500);},
  CLIENT_PICKUP:async c=>{const b=await go(c.market,'client','/boutique/?market='+c.market),x=await codes(c);await click(b,'.k-header-nav-btn[data-tab="track"],[data-tab="track"]',4000);
   // Le client peut avoir des retraits dans plusieurs relais : seul le bloc du relais de la commande est lu.
   const w=b.locator('#k-track-view [data-withdrawal-relay="'+c.relayId+'"]').first();await w.waitFor({timeout:15000});await w.locator('button.k-withdrawal-action').first().click();const e=w.locator('[data-withdrawal-code]').first();await e.waitFor({timeout:15000});const code=await e.getAttribute('data-withdrawal-code');need(/^[A-Z0-9]{8}$/.test(code||''),'CODE_DE_RETRAIT_NON_AFFICHE');
   const p=await go(c.market,'relais');await click(p,'[data-counter-filter=pickup]',3000);const own=f=>f.locator('article').filter({hasText:c.ref}).getByRole('button',{name:'Préparer la remise'});await(await has(p,own,6)?click(p,own,2500):btn(p,'Préparer la remise',2500));await(await find(p,'#pickupCode')).fill(code);await btn(p,'Vérifier le code',3500);
   if(x.articles.length){await btn(p,'Activer le scanner',1200);for(const a of x.articles)await scan(p,a.code);}
   for(let i=0;i<9&&await has(p,'[data-do="pickup-attest-local"]',5);i++)await click(p,'[data-do="pickup-attest-local"]',2000);
   await btn(p,'Confirmer la remise',4000);},
  SAV_ORACLE:async c=>{const p=await go(c.market,'relais');await unfold(p,p.getByRole('button',{name:'Retours & SAV',includeHidden:true}).first());await(await find(p,'[data-relay-return-reference]')).fill(c.ref);await click(p,'[data-relay-return-search]',3000);}
 };
 return {play:(id,c)=>{need(Object.hasOwn(G,id),'GESTE_INCONNU');return G[id](c);},ids:Object.keys(G),release,txt,tools:{find,click,btn,has,go,claim,scan,unfold,txt,market,menu,fiche,achat,bureau,facts,fillAll,codes:c=>O.codes(db,c.orderId)}};
};
