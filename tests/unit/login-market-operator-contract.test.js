'use strict';

/** @test-kind unit @test-runner jest @test-requires none */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const loginSource = fs.readFileSync(
  path.join(__dirname, '../../public/js/login.js'),
  'utf8'
);

// Exécute la vraie résolution de destination, sans DOM ni faux rôle.
function nextFor(search) {
  const match = loginSource.match(/function nextUrl\(\) \{[\s\S]*?\n {6}\}/);
  if (!match) throw new Error('nextUrl introuvable');
  return vm.runInNewContext(match[0] + '\nnextUrl()', { URLSearchParams, window: { location: { search } } });
}
test('le rôle ne confère aucun droit et la porte /admin choisit le runtime', () => {
  expect(loginSource).toContain('UX de landing uniquement');
  expect(loginSource).toContain("jamais une frontière d'autorisation");
  expect(loginSource).not.toContain('ALLOWED_DASHBOARD_ROLES');
  expect(loginSource).not.toContain("if (user.role !== 'admin')");
});
test.each(['', '?next=/admin', '?next=/admin/', '?next=https://evil.example', '?next=%2F%2Fevil.example', '?next=%2F%5Cevil.example'])('landing commune : %s', search => {
  expect(nextFor(search)).toBe('/admin');
});
test('les deep-links explicites et leur contexte restent inchangés', () => {
  for (const target of ['/admin/orders/K123456', '/admin/workspaces/accounting?market=KM#journal', '/admin/golden-e2e?guide=hub', '/admin/v43']) {
    expect(nextFor('?next=' + encodeURIComponent(target))).toBe(target);
  }
});

test('parcours téléphone depuis la porte interne : demande, vérification, porte commune', async () => {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id,{
      value:'',hidden:false,disabled:false,textContent:'',handlers:{},
      classList:{add(){},remove(){},toggle(){}},focus(){},
      addEventListener(name,fn){this.handlers[name]=fn;}
    });
    return elements.get(id);
  }
  const redirect=jest.fn();
  const fetch=jest.fn()
    .mockResolvedValueOnce({ok:true,status:200,json:async()=>({success:true,retryAfter:0})})
    .mockResolvedValueOnce({ok:true,status:200,json:async()=>({success:true,user:{role:'market_operator'}})});
  const sandbox={document:{getElementById:element},window:{location:{search:'?next=/admin',replace:redirect}},fetch,URLSearchParams,Date,setTimeout,clearTimeout};
  vm.runInNewContext(loginSource,sandbox);
  element('btn-phone-mode').handlers.click();
  expect(element('password-login').hidden).toBe(true);
  expect(element('phone-login').hidden).toBe(false);
  element('market-phone').value='+1 202 555 0123';
  await element('market-otp-request').handlers.click();
  expect(element('market-otp-step').hidden).toBe(false);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({purpose:'internal_market_login',phone:'+12025550123'});
  element('market-otp').value='123456';
  await element('market-otp-verify').handlers.click();
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({purpose:'internal_market_login',phone:'+12025550123',code:'123456'});
  expect(redirect).toHaveBeenCalledWith('/admin');
  element('btn-password-mode').handlers.click();
  expect(element('password-login').hidden).toBe(false);
  expect(element('phone-login').hidden).toBe(true);
  expect(element('market-otp').value).toBe('');
});

test('la page de connexion conserve les deux parcours sans script inline',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../../public/login.html'),'utf8');
  for(const id of ['email','password','btn-submit','btn-phone-mode','market-phone','market-otp-request','market-otp','market-otp-verify','btn-password-mode']){
    expect(html).toContain('id="'+id+'"');
  }
  expect(html).toContain('src="js/login.js?');
});
