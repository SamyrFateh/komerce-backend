'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),vm=require('node:vm');
const root=process.argv[2];if(!root)throw Error('P14_SOURCE_ROOT_REQUIRED');
const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'manifest.json'),'utf8'));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const [p,h] of Object.entries(manifest.sources))assert.equal(hash(fs.readFileSync(path.join(root,p))),h,'P14_SOURCE_DRIFT '+p);
for(const [p,h] of Object.entries(manifest.candidates)){const b=fs.readFileSync(path.join(__dirname,p));assert.equal(hash(b),h,'P14_CANDIDATE_DRIFT '+p);new vm.Script(b.toString('utf8'));}
const nav=require(path.join(root,'public/dashboards/v44/bridge/post-navigation.js'));
const markets=['KM','CM','CG'],all=['pilot','ops','action','eco','commerce','cash','shipping','orders','clients','catalog','hub','relay','markets','users','providers','settings','docs'];
for(const code of markets){const caps={markets:[{market_code:code,capabilities:['pricing.read']}]};assert.equal(nav.compose('market_operator',all).home,'pilot');assert.deepEqual(nav.mockMenu('market_operator',all,caps).map(x=>x.id),['post','chain','exceptions','economy','commerce','finance','customs']);assert.equal(nav.marketAtelierUrl('market_operator',all,caps,code),'/admin/workspaces/pricing?market='+code);assert.equal(nav.marketAtelierUrl('market_operator',all,caps,markets.find(x=>x!==code)),'/admin/workspaces/pricing');console.log('[PASS MOCK] '+code+' menu + atelier + scope');}
const restricted=['pilot','orders'];assert.deepEqual(nav.mockMenu('market_operator',restricted).map(x=>x.id),['post']);assert.deepEqual(nav.compose('market_operator',restricted).groups.flatMap(g=>g.keys),restricted);console.log('[PASS MOCK] Delegation restreinte');
const p=fs.readFileSync(path.join(__dirname,'Probe-P14.cjs'),'utf8');assert.ok(p.includes('default_transaction_read_only=on')&&p.includes("['GET','HEAD','OPTIONS']")&&p.includes("u.pathname==='/api/auth/login'"));console.log('[PASS MOCK] Garde lecture seule presente');
const source=fs.readFileSync(path.join(root,'public/dashboards/v44/bridge/post-navigation.js'),'utf8');
assert.ok(source.includes("mainMenu.setAttribute('aria-label','Fonctions métier')")&&source.includes('section.dataset.v44DirectionGroup=group.id')&&source.includes("control.dataset.v44MockPage=entry.page")&&source.includes("node.dataset.kmClick=handler"));
assert.ok(p.includes("name:'Fonctions métier'")&&!p.includes('[data-v44-authorized-access]'));console.log('[PASS MOCK] Navigation unifiee et boutons directs');
assert.ok(source.includes('No persistent reference strip above the work surface.')&&!p.includes("locator('[data-v44-value-chain]')"));console.log('[PASS MOCK] Bandeau retire : attente du lecteur reel');
const shell=fs.readFileSync(path.join(root,'public/dashboards/v44/bridge/r0.js'),'utf8');assert.ok(shell.includes('host.dataset.v44Workspace = page')&&shell.includes('root.dataset.v44ShippingReader=station')&&shell.includes('frames.hub.dataset.hubMarket = market'));assert.ok(p.includes('[data-v44-workspace=')&&p.includes('[data-v44-shipping-reader=')&&p.includes('[data-hub-market='));console.log('[PASS MOCK] Trois familles de lecteurs natifs');
console.log(JSON.stringify({verdict:'P14BIS_SOURCE_AND_MODEL_PASS',mockChecks:8,realHttp:0,realPg:0,businessWrites:0,certified:false}));
