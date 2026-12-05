/**
 * @komerce-arch-lite
 * @role live-staging-v43-open-panel-proof
 * @domain dashboard
 * @layer e2e
 * @owner backend-core
 * @purpose Prouver l'ouverture, les styles et la fermeture des panneaux historiques V43, sans mutation.
 * @impact-areas dashboard, staging-only
 * @test-kind e2e @test-runner playwright @test-requires staging
 */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {test,expect}=require('@playwright/test');
const ORIGIN='https://komerce-backend-production.up.railway.app';
test.use({screenshot:'off',trace:'off',video:'off'});
const ROOT=path.resolve('test-results/staging-chromium/evidence/v43-audit-fixes-panels');
test('E1 : panneaux Autres actions effectivement ouverts, styles et retour',async({page},info)=>{
  const role=info.project.name.replace(/-(mobile|desktop)$/,'');
  const dir=path.join(ROOT,role);fs.mkdirSync(dir,{recursive:true});
  const evidence={role,version:null,checks:{},blockedWrites:[],apiErrors:[],jsErrors:[]};
  const save=()=>fs.writeFileSync(path.join(dir,'index.json'),JSON.stringify(evidence,null,2));
  const status=(id,value,extra={})=>{evidence.checks[id]={status:value,...extra};save();};
  await page.context().route('**/*',route=>{
    const r=route.request(),u=new URL(r.url());
    if(u.origin!==ORIGIN)return route.abort();
    if(['GET','HEAD','OPTIONS'].includes(r.method())||r.method()==='POST'&&u.pathname==='/api/auth/login')return route.continue();
    evidence.blockedWrites.push({method:r.method(),path:u.pathname});return route.abort();
  });
  page.on('pageerror',e=>evidence.jsErrors.push(String(e.message).slice(0,160)));
  page.context().on('response',r=>{const u=new URL(r.url());if(u.origin===ORIGIN&&u.pathname.startsWith('/api/')&&r.status()>=400)evidence.apiErrors.push({path:u.pathname,status:r.status()});});
  const version=async()=>{const r=await page.request.get('/health/version');expect(r.ok()).toBe(true);return (await r.json()).commit;};
  const shots=async(id,panel)=>{
    await panel.scrollIntoViewIfNeeded();
    await page.screenshot({path:path.join(dir,id+'.png')});
  };
  const summary=scope=>scope.locator('details > summary').filter({hasText:/^Autres actions(?:\s|$)/}).first();
  const open=async(scope,id)=>{
    const control=summary(scope);
    await expect(control).toBeVisible();
    const panel=control.locator('..');
    await expect(panel).not.toHaveAttribute('open','');
    await control.click();
    await expect(panel).toHaveAttribute('open','');
    await shots(id+'-opened',panel);
    return {control,panel};
  };
  const close=async({control,panel},id)=>{
    if(await panel.evaluate(el=>el.open))await control.click();
    await expect(panel).not.toHaveAttribute('open','');
    await shots(id+'-closed',control);
  };
  const frameProof=async(frame,id)=>{
    await expect(frame).toBeVisible();
    const facts=()=>frame.evaluate(el=>{
      const d=el.contentDocument;
      const style=n=>Array.from(d?.querySelectorAll('link[rel=stylesheet]')||[]).some(l=>l.href.endsWith('/dashboards/canonical/css/'+n+'.css')&&!!l.sheet);
      const h=el.getBoundingClientRect().height,b=d?.body?.getBoundingClientRect().height||0;
      return {tokens:style('tokens'),base:style('base'),height:Math.round(h),contentHeight:Math.round(b),ready:!!d?.body?.children.length&&!!d.body.innerText.trim(),sized:h>0&&b>0&&Math.abs(h-b)<=3};
    });
    await expect.poll(async()=>{const x=await facts();return x.tokens&&x.base&&x.ready&&x.sized;},{timeout:20000,message:'Cadre historique chargé, stylé et hauteur intrinsèque : '+id}).toBe(true);
    const f=await facts();await shots(id+'-frame',frame);status(id,'PASS',f);
  };
  const direct=async(name)=>page.goto('/dashboards/v43/'+name,{waitUntil:'domcontentloaded'});
  try{
    const expected=process.env.E2E_EXPECTED_DEPLOY_SHA;
    evidence.version=await version();expect(evidence.version).toBe(expected);
    const prefix='E2E_'+role.toUpperCase()+'_';
    if(!process.env[prefix+'EMAIL']||!process.env[prefix+'PASSWORD'])throw Error('Identité de recette absente');
    await page.goto('/login.html?next=%2Fadmin',{waitUntil:'domcontentloaded'});
    await page.locator('#email').fill(process.env[prefix+'EMAIL']);
    await page.locator('#password').fill(process.env[prefix+'PASSWORD']);
    await page.locator('#btn-submit').click();
    await page.waitForURL(u=>u.pathname!=='/login.html',{timeout:20000});
    const r=await page.request.get('/api/market-delegation/session/capabilities');
    expect(r.ok()).toBe(true);const caps=await r.json();expect(caps.role).toBe(role);
    const dest=caps.destinations||[],central=role==='admin'&&caps.central===true;
    const run=async(id,eligible,fn)=>{
      if(!eligible){status(id,'NOT_APPLICABLE',{reason:'destination ou capacité absente'});return;}
      try{await fn();if(!evidence.checks[id])status(id,'PASS');}
      catch(e){status(id,'FAIL',{reason:String(e.message).slice(0,250)});}
    };
    for(const entry of ['index.html','tools.html'])await run('sourcing-'+entry,dest.includes('sourcing')&&['admin','sourcing'].includes(role),async()=>{
      await direct('sourcing/'+entry);
      await expect(page.getByRole('heading',{name:'Sourcing Live',exact:true})).toBeVisible();
      const p=await open(page,'sourcing-'+entry);
      await frameProof(p.panel.locator('iframe[data-v43-legacy-panel="sourcing"]'),'sourcing-'+entry);
      await close(p,'sourcing-'+entry);
    });
    await run('finance',dest.includes('cash')&&['admin','finance','market_operator'].includes(role),async()=>{
      await direct('finance/index.html');
      const p=await open(page,'finance');
      await expect(p.panel.locator('button').first()).toBeVisible();
      await close(p,'finance');
    });
    await run('catalogue',central&&dest.includes('catalog')&&caps.markets?.length>0,async()=>{
      await page.goto('/admin',{waitUntil:'domcontentloaded'});
      await page.locator('#km-global-navigation .km-domains').getByRole('button',{name:'Offre',exact:true}).click();
      await page.locator('#nav .km-destinations').getByRole('button',{name:'Catalogue',exact:true}).click();
      const code=caps.markets[0].market_code;
      await page.locator('#market').selectOption(code,{force:true});
      const f=page.frameLocator('iframe[title="Catalogue"]');
      const p=await open(f,'catalogue');
      for(const [label,title,id] of [['Décider les prix pays','Décisions de prix pays','catalogue-prix'],['Offres et stock locaux','Offres et stock locaux','catalogue-offres']]){
        await p.panel.getByRole('button',{name:label,exact:true}).click();
        const dialog=f.locator('dialog[open]');
        await expect(dialog).toBeVisible();
        await frameProof(dialog.locator('iframe[title="'+title+'"]'),id);
        await dialog.getByRole('button',{name:'Fermer',exact:true}).click();
        await expect(dialog).toHaveCount(0);
      }
      await close(p,'catalogue');
    });
    await run('marches',central&&dest.includes('markets'),async()=>{
      await direct('markets/index.html');
      const first=page.locator('[data-b5-market-open]').first();
      await expect(first).toBeVisible();await first.click();
      const action=page.locator('[data-b5-market-control="prepare"]').first();
      const p=action.locator('..');
      const control=p.locator('summary');
      await expect(control).toBeVisible();
      await control.click();
      await shots('marches-opened',p);
      await action.click();
      await frameProof(page.locator('iframe[title="Gestion du marché"]').first(),'marches');
      // Close the dialog by Escape only; never confirm any displayed business action.
      const dialog=page.locator('dialog[open]');
      if(await dialog.count()){await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);}
      if(await p.count()&&await p.evaluate(el=>el.open))await close({panel:p,control},'marches');
    });
    await run('utilisateurs',central&&dest.includes('users'),async()=>{
      await direct('users/index.html');
      const p=await open(page,'utilisateurs');
      await p.panel.locator('[data-b5-central-users]').click();
      await frameProof(page.locator('iframe[title="Invitations et affectations"]').first(),'utilisateurs');
      const dialog=page.locator('dialog[open]');
      if(await dialog.count()){await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);}
      if(await p.panel.count()&&await p.panel.evaluate(el=>el.open))await close(p,'utilisateurs');
    });
    await run('prestataires',!central&&dest.includes('providers')&&caps.markets?.some(m=>m.capabilities?.includes('provider.manage')),async()=>{
      await direct('providers/index.html');
      const p=await open(page,'prestataires');
      await p.panel.locator('[data-b5-market-manager="provider"]').click();
      await frameProof(page.locator('iframe[title="Gestion du réseau"]').first(),'prestataires');
      const dialog=page.locator('dialog[open]');
      if(await dialog.count()){await page.keyboard.press('Escape');await expect(dialog).toHaveCount(0);}
      if(await p.panel.count()&&await p.panel.evaluate(el=>el.open))await close(p,'prestataires');
    });
    await run('achats',central&&caps.contextual?.includes('purchase'),async()=>{
      await direct('purchase/index.html');
      const p=await open(page,'achats');
      await frameProof(p.panel.locator('iframe[title="Actions sur les achats fournisseurs"]'),'achats');
      await close(p,'achats');
    });
    await run('documentation',dest.includes('docs'),async()=>{
      await direct('docs/index.html');
      const p=await open(page,'documentation');
      await p.panel.locator('[data-b5-doc-guide]').click();
      await frameProof(p.panel.locator('iframe[title="Procédures Komerce"]'),'documentation');
      await p.panel.getByRole('button',{name:'Retour aux procédures',exact:true}).click();
      await close(p,'documentation');
    });
    expect(await version()).toBe(expected);
    expect(evidence.blockedWrites).toEqual([]);
    expect(evidence.jsErrors).toEqual([]);
    expect(evidence.apiErrors).toEqual([]);
    expect(Object.entries(evidence.checks).filter(([,v])=>v.status==='FAIL').map(([k])=>k)).toEqual([]);
  }finally{save();}
});
