'use strict';
/** @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief B5 : boot réel, contexte parent, refus et protection contre lectures obsolètes.
 */
const fs=require('fs'),path=require('path');
const src=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/b5-boot.js'),'utf8');
const flush=()=>new Promise(r=>setImmediate(r));
function mount(load){
 const main={innerHTML:'',dataset:{}},listeners={},parent={postMessage:jest.fn()};
 const doc={getElementById:()=>main,body:{dataset:{destination:'settings',title:'Paramètres',subtitle:'Configuration'}},addEventListener:jest.fn()};
 const win={parent,V43B5Adapter:{load},V43B5Reference:()=>({body:()=>'<section>Lecture</section>',heading:()=>'<h1>Paramètres</h1>',tab:()=> 'Marchés'}),addEventListener:(k,fn)=>{listeners[k]=fn;}};
 new Function('window','document','location','fetch',src)(win,doc,{origin:'http://komerce.test'},jest.fn());
 const message=(market,origin='http://komerce.test',source=parent)=>listeners.message({origin,source,data:{type:'km-v43-b5-market',market}});
 return{main,parent,message};
}
test('aucune lecture avant contexte authentique du shell ; refus du message étranger',async()=>{
 const load=jest.fn(async()=>({denied:false,caps:{}})),h=mount(load);
 expect(h.parent.postMessage).toHaveBeenCalledWith({type:'km-v43-b5-ready',destination:'settings'},'http://komerce.test');
 h.message('KM','http://evil.test');h.message('KM','http://komerce.test',{});h.message('x');
 expect(load).not.toHaveBeenCalled();
 h.message('KM');await flush();expect(load).toHaveBeenCalledWith(expect.any(Function),expect.objectContaining({id:'settings',market:'KM'}));expect(h.main.innerHTML).toContain('Lecture');
});
test('changement de marché : une ancienne réponse ne peut réafficher le premier marché',async()=>{
 let resolveOld;const load=jest.fn().mockImplementationOnce(()=>new Promise(r=>{resolveOld=r;})).mockResolvedValueOnce({denied:true});
 const h=mount(load);h.message('KM');h.message('CG');await flush();expect(h.main.innerHTML).toContain('data-v43-denied');
 resolveOld({denied:false,caps:{}});await flush();expect(h.main.innerHTML).toContain('data-v43-denied');
});

test('les gestionnaires montés dans le dossier marché réutilisent les dépendances canoniques',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/markets/index.html'),'utf8');
 for(const script of ['admin-context','market-team','market-network']){
  expect(html).not.toContain('/dashboards/canonical/js/'+script+'.js');
  expect(src).toContain(script);
 }
 expect(src).toContain('component.mount({root,marketCode:marketDetails.code,requestImpl,providersOnly:kind===\'provider\'})');
});

test('le poste Utilisateurs utilise un formulaire natif et conserve le writer canonique journalisé',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43/users/index.html'),'utf8');
 expect(html).not.toContain('/dashboards/canonical/js/users-admin.js');
 expect(src).toContain('mountNativeCentralUser');
 expect(src).toContain("state.central&&state.canManageUsers&&state.users");
 expect(src).toContain("button.dataset.b5CentralUsers=u.id");
 expect(src).toContain("await fetchJson('/api/admin/users/markets')");
 expect(src).toContain('await mountNativeCentralUser(root,{allowed,selectedUser,guardedFetch,current,actor})');
 expect(src).toContain("'X-Management-Preparation':'user-v43'");
 expect(src).toContain('if(!create&&!grant&&!revoke&&!resend&&!roleChange&&!passwordReset&&!anonymize)');
 expect(src).toContain('root.isConnected');
});

test('une décision centrale perdue reste bloquée après réouverture et dans un autre onglet',async()=>{
 const vm=require('node:vm');
 const values=new Map();
 const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const fragment=src.slice(src.indexOf('const centralIdentity='),src.indexOf('let controlOpening=false;'));
 const load=()=>vm.runInNewContext(fragment+'\ncentralWrite',{
  fetchJson:async()=>({id:'admin-test',role:'admin'}),
  window:{localStorage:storage,crypto:{randomUUID:()=> 'correlation-test'},navigator:{locks:{request:(_key,_options,fn)=>fn({})}}}
 });
 await expect(load()('admin-test','provision','KM',async (_headers,prepare)=>{
  prepare();throw Error('Accusé perdu');
 })).rejects.toThrow('correlation-test');
 const writer=jest.fn();
 await expect(load()('admin-test','invitation',null,writer)).rejects.toThrow('reste à rapprocher');
 expect(writer).not.toHaveBeenCalled();
 expect(JSON.stringify([...values.values()])).not.toContain('Accusé perdu');
});

test('les surfaces B5 n’exposent pas le chargeur de cadres historiques',()=>{
 for(const id of ['markets','users','providers','docs']){
  const html=fs.readFileSync(path.join(__dirname,'../../public/dashboards/v43',id,'index.html'),'utf8');
  expect(html).not.toMatch(/b5-legacy-frame|\/dashboards\/canonical\/js\//);
 }
});
test('RM04 : le registre des partenaires est monté une fois sous Certifications, jamais sur les autres destinations',async()=>{
 for(const [destination,expected] of [['providers',1],['settings',0]]){
  const main={innerHTML:'',dataset:{}},listeners={},parent={postMessage:jest.fn()},nodes={},appended=[];
  const doc={getElementById:i=>i==='main'?main:nodes[i]||null,createElement:()=>({dataset:{}}),body:{dataset:{destination,title:'T',subtitle:'S'},appendChild:n=>{nodes[n.id]=n;appended.push(n);}},addEventListener:jest.fn()};
  const caps={markets:[{market_code:'KM',capabilities:['partners.read']}]},mountPartners=jest.fn(async()=>null);
  const win={parent,V44PartnersActions:{mount:mountPartners},V43B5Adapter:{load:async()=>({denied:false,caps})},V43B5Reference:()=>({body:()=>'<p>x</p>',heading:()=>'<h1>T</h1>',tab:()=>''}),addEventListener:(k,fn)=>{listeners[k]=fn;}};
  new Function('window','document','location','fetch',src)(win,doc,{origin:'http://komerce.test'},jest.fn());
  listeners.message({origin:'http://komerce.test',source:parent,data:{type:'km-v43-b5-market',market:'KM'}});await flush();await flush();
  expect(mountPartners).toHaveBeenCalledTimes(expected);
  if(expected)expect(mountPartners).toHaveBeenCalledWith(expect.objectContaining({caps}));
 }
});
