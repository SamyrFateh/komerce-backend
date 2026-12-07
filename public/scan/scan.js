'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const API='/api/scan-terminal';
  let token='',role='',mode='read_only',session=null,busy=false,uncertain=false,stream=null,detector=null,cameraGeneration=0;
  const feedback=(message,state='')=>{$('feedback').textContent=message;$('feedback').dataset.state=state;};
  function stopCamera(){
    cameraGeneration++;
    if(stream)stream.getTracks().forEach(t=>t.stop());
    stream=null;$('preview').srcObject=null;$('preview').hidden=true;$('stop-camera').hidden=true;
  }
  function controls(){
    $('submit-scan').disabled=busy||uncertain;
    $('camera').disabled=busy||uncertain||!('BarcodeDetector' in window)||!navigator.mediaDevices?.getUserMedia;
    $('confirm').disabled=busy||uncertain||!session;
    $('cancel').disabled=busy||uncertain||!session;
    $('read-session').disabled=busy||!session;
    $('disconnect').disabled=busy;
  }
  function lock(value){busy=value;controls();}
  async function request(path='',body,credential=token){
    const headers={Accept:'application/json'};
    if(credential)headers.Authorization='Bearer '+credential;
    if(body!==undefined)headers['Content-Type']='application/json';
    const r=await fetch(API+path,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body),credentials:'omit',cache:'no-store',redirect:'error'});
    let payload={};if(r.status!==204){try{payload=await r.json();}catch{throw Object.assign(Error('Réponse serveur illisible.'),{uncertain:true});}}
    if(!r.ok)throw Object.assign(Error(payload.code||'Opération refusée'),{status:r.status,uncertain:r.status>=500});
    return payload;
  }
  function forget(){
    stopCamera();token='';role='';mode='read_only';session=null;uncertain=false;$('code').value='';$('token').value='';
    $('counts').textContent='';$('station').hidden=true;$('connect').hidden=false;
    $('pair-token').value='';$('pair-token').hidden=true;$('pair-expiry').textContent='';
    controls();
  }
  function showOrders(orders){
    $('counts').replaceChildren();
    for(const order of Array.isArray(orders)?orders:[]){
      const p=document.createElement('p');
      p.textContent=String(order.reference||'Commande')+' : '+String(order.scanned??'Non projeté')+' / '+String(order.available??'Non projeté')+' scanné(s)';
      $('counts').append(p);
    }
  }
  function drawSession(){
    $('pickup').hidden=mode!=='operational'||role!=='agent_relais'||!session;
    $('scan-label').textContent=mode==='read_only'?'Scanner une étiquette Komerce (article ou KOMBOX)':role==='agent_relais'?(session?'Scanner l’article à remettre':'Scanner le QR client ou saisir son code de retrait'):'Scanner la KOMBOX';
    $('session-state').textContent=session?'Session de retrait active — '+session:'';
    controls();
  }
  $('pair').addEventListener('click',async()=>{
    if(busy)return;lock(true);
    $('pair-token').value='';$('pair-token').hidden=true;$('pair-expiry').textContent='';
    try{
      const r=await fetch(API+'/pair',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json',Accept:'application/json'},body:'{}'});
      const data=await r.json();
      if(!r.ok||typeof data.token!=='string')throw Error('Connectez-vous avec un compte agent ou admin autorisé sur le navigateur d’appairage.');
      $('pair-token').value=data.token;$('pair-token').hidden=false;$('pair-expiry').textContent='Valide jusqu’au '+new Date(data.expires_at).toLocaleString('fr-FR')+'.';
      feedback('Accès temporaire généré. Transférez-le de façon privée.');
    }catch(e){feedback(e.message,'error');}finally{lock(false);}
  });
  $('connect-form').addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;lock(true);
    const candidate=$('token').value.trim();$('token').value='';
    try{
      const info=await request('',undefined,candidate);
      if(!['agent_hub','agent_transitaire','agent_relais','admin'].includes(info.role)||!Array.isArray(info.operations)||!info.operations.length)throw Error('Poste non autorisé.');
      if(!['read_only','operational'].includes(info.mode)||(info.role==='admin'&&(info.mode!=='read_only'||info.operations.length!==1||info.operations[0]!=='inspect_label')))throw Error('Mode serveur non confirmé.');
      token=candidate;role=info.role;mode=info.mode;uncertain=false;
      $('pair-token').value='';$('pair-token').hidden=true;$('pair-expiry').textContent='';
      $('role').textContent={agent_hub:'Hub · remise au transitaire',agent_transitaire:'Transitaire · scans de garde',agent_relais:'Relais · remise client',admin:'Admin · tous marchés actifs · essai'}[role];
      $('expiry').textContent='Accès jusqu’au '+new Date(info.expires_at).toLocaleString('fr-FR');
      $('mode').textContent=mode==='read_only'?'MODE ESSAI · Lecture seule · Aucun mouvement logistique':'MODE OPÉRATIONNEL · Les gestes validés modifient le système';
      $('market-field').hidden=role==='agent_relais'||role==='admin';
      $('custody').hidden=mode!=='operational'||role==='agent_relais'||role==='admin';$('step').replaceChildren();
      for(const value of info.custody_steps||[]){const o=document.createElement('option');o.value=value;o.textContent={HUB_HANDOVER:'Remise Hub',CARRIER_ACCEPTED:'Acceptation transitaire',CARRIER_LOADED:'Chargement'}[value]||value;$('step').append(o);}
      $('connect').hidden=true;$('station').hidden=false;drawSession();feedback('Terminal connecté.','ok');$('code').focus();
    }catch(e){forget();feedback(e.message,'error');}finally{lock(false);}
  });
  function rejected(e,mutation){
    if(e.status===401||e.status===403){forget();feedback('Accès refusé ou révoqué. Reconnectez le terminal.','error');return;}
    if(mutation&&(e.uncertain||!e.status)){uncertain=true;stopCamera();feedback('Résultat non confirmé. '+(session?'Relisez la session avant de continuer.':'Vérifiez l’état dans le poste métier avant de reconnecter le terminal.'),'error');}
    else feedback(e.message,'error');
  }
  $('scan-form').addEventListener('submit',async e=>{
    e.preventDefault();if(!token||busy||uncertain)return;
    const code=$('code').value.trim();if(!code){feedback('Scannez un code.','error');return;}
    let body;
    if(mode==='read_only'){
      const market=$('market').value.trim().toUpperCase();
      if(role!=='agent_relais'&&role!=='admin'&&!/^[A-Z]{2}$/.test(market)){feedback('Indiquez le code du marché.','error');return;}
      body={action:'inspect_label',code,...(['agent_relais','admin'].includes(role)?{}:{market})};
    }else if(role==='agent_relais')body=session?{action:'pickup_scan',session_id:session,code}:{action:'pickup_open',credential:code};
    else{
      const market=$('market').value.trim().toUpperCase(),shipment_ref=$('shipment').value.trim(),proof_ref=$('proof').value.trim();
      if(!/^[A-Z]{2}$/.test(market)||!shipment_ref||!proof_ref||!$('step').value){feedback('Marché, expédition, étape et preuve sont requis.','error');return;}
      if(!window.confirm('Confirmer physiquement ce scan de garde ?'))return;
      body={action:'custody_scan',market,shipment_ref,proof_ref,event_type:$('step').value,code,confirmed:true};
    }
    stopCamera();lock(true);$('code').value='';
    try{
      const out=await request('',body);
      if(body.action==='inspect_label'){
        if(out.ok!==true||out.read_only!==true||!['ARTICLE','COMBOX'].includes(out.label?.type)||typeof out.label.alias!=='string'||typeof out.label.market!=='string')throw Error('Lecture serveur non confirmée.');
        feedback((out.label.type==='COMBOX'?'KOMBOX':'Article')+' '+out.label.alias+' · '+out.label.market+' · reconnu, aucune modification.','ok');
        return;
      }
      if(body.action==='pickup_open'){
        if(typeof out.sessionId!=='string'){uncertain=true;throw Object.assign(Error('Session non confirmée'),{uncertain:true});}
        session=out.sessionId;showOrders(out.orders);drawSession();
      }else if(body.action==='pickup_scan'){showOrders(out.orders);}
      feedback('Scan accepté par Komerce.','ok');
    }catch(e){rejected(e,body.action!=='inspect_label');}finally{lock(false);if(token&&!uncertain)$('code').focus();}
  });
  $('read-session').addEventListener('click',async()=>{
    if(!token||!session||busy)return;lock(true);
    try{
      const out=await request('/pickup/'+encodeURIComponent(session));
      if(out.sessionId!==session)throw Error('Session non confirmée.');
      if(out.status==='OPEN'){showOrders(out.orders);uncertain=false;feedback('Session relue.','ok');}
      else {session=null;showOrders([]);uncertain=false;feedback('Session '+String(out.status)+'.');}
      drawSession();
    }catch(e){rejected(e,false);}finally{lock(false);}
  });
  async function closeSession(action){
    if(!token||!session||busy||uncertain||!window.confirm(action==='pickup_confirm'?'Confirmer la remise des articles scannés ?':'Quitter la remise ?'))return;
    stopCamera();lock(true);
    try{
      await request('',{action,session_id:session,confirmed:true});
      // Canonical service acknowledged the transition. No optimistic counters.
      session=null;showOrders([]);drawSession();feedback(action==='pickup_confirm'?'Remise confirmée par Komerce.':'Session quittée.','ok');
    }catch(e){rejected(e,true);}finally{lock(false);if(token&&!uncertain)$('code').focus();}
  }
  $('confirm').addEventListener('click',()=>void closeSession('pickup_confirm'));
  $('cancel').addEventListener('click',()=>void closeSession('pickup_cancel'));
  $('disconnect').addEventListener('click',async()=>{
    if(busy)return;
    if(session&&!window.confirm('La session métier peut rester active. Déconnecter ce terminal ?'))return;
    stopCamera();lock(true);
    try{await request('/logout',{});forget();feedback('Accès scanner révoqué.','ok');}
    catch(e){forget();feedback('Accès effacé de ce terminal. Révocation serveur non confirmée.','error');}
    finally{lock(false);}
  });
  $('camera').addEventListener('click',async()=>{
    if(!token||busy||uncertain||!('BarcodeDetector' in window))return;
    stopCamera();const generation=cameraGeneration;
    try{
      const supported=await window.BarcodeDetector.getSupportedFormats();
      const formats=['qr_code','code_128','ean_13','ean_8','code_39','data_matrix'].filter(v=>supported.includes(v));
      if(!formats.length)throw Error('Format caméra non disponible. Utilisez la douchette.');
      detector=new window.BarcodeDetector({formats});
      const nextStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(generation!==cameraGeneration||!token){nextStream.getTracks().forEach(t=>t.stop());return;}
      stream=nextStream;$('preview').srcObject=stream;$('preview').hidden=false;$('stop-camera').hidden=false;await $('preview').play();
      const frame=async()=>{
        if(generation!==cameraGeneration||!stream||!token)return;
        try{
          const values=await detector.detect($('preview'));
          if(generation!==cameraGeneration)return;
          if(values.length===1&&typeof values[0].rawValue==='string'&&values[0].rawValue.length<=128){
            $('code').value=values[0].rawValue;stopCamera();$('code').focus();feedback('Code lu. Validez le scan.');
            return;
          }
          if(values.length>1)feedback('Présentez un seul code à la caméra.');
          window.requestAnimationFrame(frame);
        }catch(e){stopCamera();feedback('Lecture caméra indisponible. Utilisez la douchette.','error');}
      };
      void frame();
    }catch(e){stopCamera();feedback('Caméra indisponible. Utilisez une douchette ou saisissez le code.','error');}
  });
  $('stop-camera').addEventListener('click',stopCamera);
  window.addEventListener('pagehide',()=>{forget();});
  controls();
})();

// Recipe uses the ordinary authenticated browser session, never a scanner bearer or actor token.
// A missing grant/flag hides this panel; the normal scanner is unchanged.
(()=>{
  const root=document.getElementById('e2e-recette');
  if(!root)return;
  const api='/api/market-delegation/recette';
  const $=id=>document.getElementById(id);
  let snapshot=null,busy=false;
  async function req(path,body){
    const res=await fetch(api+path,{method:body===undefined?'GET':'POST',credentials:'same-origin',cache:'no-store',
      redirect:'error',headers:{Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)})});
    const result=await res.json();
    if(!res.ok)throw Error(result.code||'Opération refusée');
    return result;
  }
  function feedback(t){$('e2e-feedback').textContent=t;}
  function option(select,value,label){
    const o=document.createElement('option');o.value=value;o.textContent=label;select.append(o);
  }
  function button(label,fn){
    const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',()=>run(fn));return b;
  }
  async function refresh(){
    snapshot=await req('/context');
    root.hidden=false;
    const market=$('e2e-market'),old=market.value;
    market.replaceChildren();for(const m of snapshot.markets)option(market,m,m);
    if(snapshot.markets.includes(old))market.value=old;
    $('e2e-requests').replaceChildren();const grants=$('e2e-grant'),saved=grants.value;
    grants.replaceChildren();option(grants,'','Choisir une habilitation');
    for(const r of snapshot.requests){
      const section=document.createElement('section'),p=document.createElement('p');
      p.textContent=r.market+' · '+r.shipment+' · '+r.simulation_scope+' · '+r.reason+' · testeur '+r.operator_id;
      section.append(p);
      if(!r.grant_id&&snapshot.role==='admin')section.append(button('Approuver',()=>req('/requests/'+r.id+'/approve',{})));
      if(r.grant_id&&!r.revoked_at&&new Date(r.expires_at)>new Date()){
        section.append(document.createTextNode('Actif jusqu’au '+new Date(r.expires_at).toLocaleString('fr-FR')+' '));
        section.append(button('Terminer la session E2E',()=>req('/grants/'+r.grant_id+'/revoke',{})));
        if(r.own_session)option(grants,r.grant_id,r.market+' · '+r.shipment+' · '+r.simulation_scope);
      }else if(r.grant_id)section.append(document.createTextNode('Terminé ou expiré'));
      else section.append(document.createTextNode('En attente d’approbation'));
      $('e2e-requests').append(section);
    }
    if([...grants.options].some(o=>o.value===saved))grants.value=saved;
    $('e2e-act').hidden=grants.options.length<2;
  }
  async function run(fn){
    if(busy)return;busy=true;
    for(const b of root.querySelectorAll('button'))b.disabled=true;
    try{const result=await fn();feedback('Confirmé par le serveur'+(result?.stage?' · '+result.stage:''));await refresh();}
    catch(e){feedback(e.message);try{await refresh();}catch{}}
    finally{busy=false;for(const b of root.querySelectorAll('button'))b.disabled=false;}
  }
  $('e2e-refresh').addEventListener('click',()=>run(refresh));
  $('e2e-request').addEventListener('submit',e=>{e.preventDefault();run(()=>req('/requests',{
    market:$('e2e-market').value,shipment:$('e2e-shipment').value.trim(),simulation_scope:$('e2e-scope').value.trim(),
    reason:$('e2e-reason').value.trim()}));});
  function actionFields(){
    const a=$('e2e-action').value;
    $('e2e-code-field').hidden=!/^[A-Z_]+$/.test(a);
    $('e2e-transfer').hidden=a!=='handed_over';
    $('e2e-seal-field').hidden=!['CARRIER_DEPARTED','in_transit'].includes(a);
  }
  $('e2e-action').addEventListener('change',actionFields);actionFields();
  $('e2e-act').addEventListener('submit',e=>{
    e.preventDefault();if(!window.confirm('Confirmer le geste physique de recette sur ce dossier ?'))return;
    const action=$('e2e-action').value,b={grant_id:$('e2e-grant').value,action,proof_ref:$('e2e-proof').value.trim(),confirmed:true};
    if(/^[A-Z_]+$/.test(action))b.code=$('e2e-code').value.trim();
    if(action==='handed_over'){b.forwarder_name=$('e2e-forwarder').value.trim();b.transport_mode=$('e2e-transport').value;}
    if(['CARRIER_DEPARTED','in_transit'].includes(action))b.container_sealed=$('e2e-seal').checked;
    run(async()=>{const result=await req('/actions',b);$('e2e-code').value='';return result;});
  });
  refresh().catch(()=>{root.hidden=true;});
})();
