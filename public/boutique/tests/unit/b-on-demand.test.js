'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockIdentity=jest.fn(),mockBus={on:jest.fn()};
jest.mock('../../js/b-identity.js',()=>({requireIdentity:mockIdentity}));
jest.mock('../../js/b-bus.js',()=>({bus:mockBus}));
const {openOnDemand,setupOnDemand,renderRecentRequests}=require('../../js/b-on-demand.js');
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const dialog=()=>document.querySelector('dialog.k-on-demand');
const click=(label)=>[...dialog().querySelectorAll('button')].find(b=>b.textContent===label).click();
beforeAll(()=>{
 window.HTMLDialogElement.prototype.showModal=function(){this.setAttribute('open','')};
 window.HTMLDialogElement.prototype.show=function(){this.setAttribute('open','')};
 window.HTMLDialogElement.prototype.close=function(){this.removeAttribute('open');this.dispatchEvent(new Event('close'))};
});
afterEach(()=>{if(dialog()?.open)dialog().close();jest.clearAllMocks()});
test('anonymous cancellation does not access private API',async()=>{mockIdentity.mockResolvedValue(null);await openOnDemand();expect(fetch).not.toHaveBeenCalled();expect(dialog()?.open).toBeFalsy()});
test('internal identity gets staff guidance, never creates a client request',async()=>{mockIdentity.mockResolvedValue({role:'admin',id:'a'});await openOnDemand();expect(dialog().textContent).toContain('session interne');expect(dialog().textContent).not.toContain('Nouvelle demande');expect(fetch).not.toHaveBeenCalled()});
const openClient=async()=>{mockIdentity.mockResolvedValue({id:'c',role:'client'});fetch.mockResolvedValueOnce({ok:true,json:async()=>({requests:[]})});await openOnDemand()};
const pick=async(input,files)=>{Object.defineProperty(input,'files',{configurable:true,value:files});input.dispatchEvent(new Event('change'));for(let i=0;i<40;i++)await flush()};
const shot=(name='p.jpg',size=10)=>new File([new Uint8Array(size)],name,{type:'image/jpeg'});
const sendButton=()=>[...dialog().querySelectorAll('button')].find(b=>b.textContent==='Envoyer ma demande');
describe('one screen for every need',()=>{
 let draw;
 beforeEach(()=>{
  window.KomerceMarket={get:()=>({code:'KM'})};draw=jest.fn();
  global.createImageBitmap=jest.fn(async()=>({width:4000,height:3000,close:jest.fn()}));
  jest.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({fillRect:jest.fn(),drawImage:draw});
  jest.spyOn(HTMLCanvasElement.prototype,'toBlob').mockImplementation(function(done,type){done(new Blob(['x'.repeat(20)],{type}))});
 });
 afterEach(()=>{delete global.createImageBitmap;jest.restoreAllMocks()});
 test('a single photo is enough: no topic, no questionnaire, no text',async()=>{
  await openClient();click('Déposer une demande');
  expect(dialog().querySelectorAll('[data-motif],input[type=text]')).toHaveLength(0);
  expect(sendButton().disabled).toBe(true);
  const [gallery,camera]=dialog().querySelectorAll('input[type=file]');
  expect(gallery.multiple).toBe(true);expect(camera.getAttribute('capture')).toBe('environment');
  await pick(camera,[shot()]);
  // Même une petite photo est redessinée : orientation et dimensions maîtrisées.
  expect(draw).toHaveBeenCalledWith(expect.anything(),0,0,2560,1920);
  expect(sendButton().disabled).toBe(false);
  fetch.mockResolvedValueOnce({ok:true,json:async()=>({request:{reference:'D-test'}})}).mockResolvedValueOnce({ok:true,json:async()=>({request:{motif:'other',status:'new'},messages:[]})});
  sendButton().click();await flush();
  const body=fetch.mock.calls.find(([p,o])=>p==='/api/client-requests'&&o.method==='POST')[1].body;
  expect(body.getAll('photos')).toHaveLength(1);expect(body.get('body')).toBe('');expect(body.get('motif')).toBe('other');expect(body.get('market')).toBe('KM');
 });
 test('camera and gallery combine up to six, an unreadable photo does not lose the others',async()=>{
  await openClient();click('Déposer une demande');const [gallery,camera]=dialog().querySelectorAll('input[type=file]');
  await pick(camera,[shot()]);
  createImageBitmap.mockRejectedValueOnce(Error('bad'));
  await pick(gallery,[shot('bad.jpg'),shot('b.jpg')]);
  expect(dialog().querySelectorAll('.k-od-preview')).toHaveLength(2);expect(dialog().textContent).toContain('Photo non lisible');
  await pick(gallery,Array.from({length:6},(_,i)=>shot(i+'.jpg')));
  expect(dialog().querySelectorAll('.k-od-preview')).toHaveLength(6);expect(dialog().textContent).toContain('Maximum 6 photos');
  dialog().querySelector('[aria-label="Retirer la photo"]').click();expect(dialog().textContent).toContain('5 / 6');
 });
 test('a network failure keeps photos and comment for another try',async()=>{
  await openClient();click('Déposer une demande');await pick(dialog().querySelector('[capture]'),[shot()]);
  const t=dialog().querySelector('textarea');t.value='27060-0L020';t.dispatchEvent(new Event('input'));
  fetch.mockRejectedValueOnce(Error('Connexion interrompue'));sendButton().click();await flush();
  expect(dialog().textContent).toContain('Connexion interrompue');expect(dialog().querySelectorAll('.k-od-preview')).toHaveLength(1);
  expect(dialog().querySelector('textarea').value).toBe('27060-0L020');expect(sendButton().disabled).toBe(false);
 });
});
test('call me back posts one plain client message in the same conversation',async()=>{
 mockIdentity.mockResolvedValue({id:'c',role:'client'});const thread={ok:true,json:async()=>({request:{status:'in_progress'},messages:[]})};
 fetch.mockResolvedValue(thread);await openOnDemand('D-1');click('Appelez-moi');click('Appelez-moi');await flush();
 const posts=fetch.mock.calls.filter(([,o])=>o.method==='POST');expect(posts).toHaveLength(1);
 expect(posts[0][0]).toBe('/api/client-requests/D-1/messages');expect(posts[0][1].body.get('body')).toBe('Je souhaite être rappelé.');
 expect(dialog().textContent).toContain('Votre conseiller est prévenu');fetch.mockReset();
});
test('changing market before send fails closed',async()=>{
 let market='KM';window.KomerceMarket={get:()=>({code:market})};mockIdentity.mockResolvedValue({id:'c',role:'client'});fetch.mockResolvedValueOnce({ok:true,json:async()=>({requests:[]})});
 await openOnDemand();click('Déposer une demande');const input=dialog().querySelector('textarea');input.value='Pièce';input.dispatchEvent(new Event('input'));market='CM';click('Envoyer ma demande');await flush();expect(fetch).toHaveBeenCalledTimes(1);expect(dialog().textContent).toContain('marché a changé');
});
test('notification deep-link registers once',()=>{setupOnDemand();setupOnDemand();expect(mockBus.on).toHaveBeenCalledTimes(1);expect(mockBus.on).toHaveBeenCalledWith('on-demand:open',expect.any(Function))});
test('the account page button opens the deposit screen directly',async()=>{
 setupOnDemand();window.KomerceMarket={get:()=>({code:'KM'})};mockIdentity.mockResolvedValue({id:'c',role:'client'});
 fetch.mockResolvedValueOnce({ok:true,json:async()=>({requests:[]})});
 document.body.insertAdjacentHTML('beforeend','<button data-on-demand="new">x</button>');
 document.querySelector('[data-on-demand="new"]').click();for(let i=0;i<5;i++)await flush();
 expect(dialog().querySelector('h2').textContent).toBe('Déposer une demande');
});
test('recent requests open their own conversation, and an error leaves the page usable',async()=>{
 mockIdentity.mockResolvedValue({id:'c',role:'client'});const host=document.createElement('div');
 fetch.mockResolvedValueOnce({ok:true,json:async()=>({requests:[{reference:'D-7',status:'in_progress',created_at:'2027-01-01T10:00:00Z'}]})});
 await renderRecentRequests(host);expect(host.textContent).toContain('1 janvier');expect(host.textContent).toContain('En cours');
 fetch.mockResolvedValueOnce({ok:true,json:async()=>({request:{status:'in_progress'},messages:[]})});
 host.querySelector('button').click();await flush();await flush();
 expect(fetch).toHaveBeenLastCalledWith('/api/client-requests/D-7',expect.objectContaining({method:'GET'}));
 fetch.mockRejectedValueOnce(Error('coupure'));await renderRecentRequests(host);expect(host.children).toHaveLength(0);
});
