/* Shared read-only physical presentation: never activates a scan or a writer. */
(function(root){
 'use strict';
 const stages=[['hub_ready','Préparation Hub'],['handed_over','Remise Hub'],['forwarder_received','Prise en charge'],['in_transit','Transit'],['arrived','Arrivée'],['customs_released','Mainlevée'],['local_delivery','Transport local'],['relay_received','Réception relais']];
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 function progression(stage){
  if(!stages.some(([key])=>key===stage))return '<p>Étape du dossier non disponible.</p>';
  return '<ol class="v44-logistics-progress" aria-label="Étape du dossier attestée par le serveur">'+stages.map(([key,label])=>'<li'+(key===stage?' aria-current="step"':'')+'>'+escape(label)+'</li>').join('')+'</ol>';
 }
 const boxStatuses=Object.freeze({
  not_started:'En attente de remise',hub_handed_over:'Remise par le Hub',
  carrier_accepted:'Prise en charge confirmée',loaded_awaiting_departure:'Chargée · départ du dossier à confirmer',
  in_transit:'En transit',arrived_awaiting_relay:'Arrivée · en attente du relais',relay_received:'Reçue au relais'
 });
 const proofLabels=Object.freeze({HUB_HANDOVER:'Remise par le Hub',CARRIER_ACCEPTED:'Prise en charge',CARRIER_LOADED:'Chargement',CARRIER_DEPARTED:'Départ de cette KOMBOX'});
 const boxStatusLabel=key=>Object.hasOwn(boxStatuses,key)?boxStatuses[key]:'Non disponible';
 const proofLabel=key=>Object.hasOwn(proofLabels,key)?proofLabels[key]:'Événement non reconnu';
 function manifestCounts(boxes){
  if(!Array.isArray(boxes))return [['Au manifeste',null],['Prises en charge',null],['Chargées',null]];
  const complete=boxes.every(box=>Array.isArray(box?.proofs));
  const count=type=>complete?boxes.filter(box=>box.proofs.some(event=>event?.event_type===type)).length:null;
  return [['Au manifeste',boxes.length],['Prises en charge',count('CARRIER_ACCEPTED')],['Chargées',count('CARRIER_LOADED')]];
 }
 function boxSummary(rows){
  const n=rows.length,opened=rows.filter(b=>b.state==='open').length,sealed=rows.filter(b=>b.state==='sealed').length;
  return n+' KOMBOX · '+opened+' ouverte(s) · '+sealed+' fermée(s)'+(n>opened+sealed?' · '+(n-opened-sealed)+' autre(s)':'');
 }
 function boxContext(group){
  const [market,relay,rail]=typeof group==='string'?group.split('|'):[];
  const known=value=>typeof value==='string'&&value.trim()&&!['—','-','undefined','null'].includes(value.trim().toLowerCase());
  const parts=[known(market)?market:'Marché non disponible',known(relay)?relay:'Relais non disponible'];
  parts.push(rail==='SEA'?'Maritime':rail==='AIR'?'Aérien express':'Transport non disponible');
  return parts.join(' · ');
 }
 const boxLineSignatures=new WeakMap();
 function boxDetails(identity,lines){
  if(!identity||!Array.isArray(lines))return;
  const doc=identity.ownerDocument;
  let details=identity.closest('details.v44-box-detail');
  let body=details?.querySelector(':scope > .v44-box-lines');
  if(details&&!body)return; // Do not change another reader's disclosure.
  if(!details){
   details=doc.createElement('details');
   const summary=doc.createElement('summary');body=doc.createElement('div');
   details.className='v44-box-detail';summary.className='v44-box-identity';body.className='v44-box-lines';
   identity.replaceWith(details);summary.append(identity);details.append(summary,body);
  }
  const signature=JSON.stringify(lines);
  if(boxLineSignatures.get(body)===signature)return;
  boxLineSignatures.set(body,signature);
  body.replaceChildren();
  if(!lines.length){body.textContent='Aucun article projeté dans cette KOMBOX.';return;}
  const list=doc.createElement('ul');for(const line of lines){const li=doc.createElement('li');li.textContent=line;list.append(li);}body.append(list);
 }
 function mediaUrl(value,origin){
  if(typeof value!=='string'||!value.trim()||typeof origin!=='string')return null;
  try{
   const url=new URL(value,origin);
   return url.origin===origin&&/^https?:$/.test(url.protocol)&&!url.username&&!url.password?url.href:null;
  }catch{return null;}
 }
 function productThumbnail(doc,value,origin){
  const host=doc.createElement('span');host.className='v44-product-thumbnail';
  const fallback=()=>{host.replaceChildren();const text=doc.createElement('span');text.className='v44-product-placeholder';text.textContent='Photo non disponible';host.append(text);};
  const url=mediaUrl(value,origin);
  if(!url){fallback();return host;}
  const img=doc.createElement('img');img.className='thumb';img.alt='';img.width=48;img.height=48;img.loading='lazy';img.decoding='async';img.referrerPolicy='no-referrer';
  img.addEventListener('error',fallback,{once:true});img.src=url;host.append(img);return host;
 }
 // A clickable queue is an alternate presentation of the existing read selector.
 // Its buttons request a read only; no transition or privilege is inferred.
 function journeyQueue(rows,selected){
  if(!Array.isArray(rows)||!rows.length)return '';
  const groups=[[true,'À traiter'],[false,'Suivi et consultation']];
  return '<div class="v44-journey-queue" aria-label="Files de dossiers">'+groups.map(([mine,title])=>{
   const entries=rows.filter(row=>Boolean(row[2])===mine);
   if(!entries.length)return '';
   return '<section><h4>'+title+' · '+entries.length+'</h4><ul>'+entries.map(([ref,label])=>
    '<li><button type="button" class="v44-journey-row" data-v44-journey-ref="'+escape(ref)+'"'+(ref===selected?' aria-current="true"':'')+'><strong>'+escape(ref)+'</strong><span>'+escape(label)+'</span><span aria-hidden="true" class="v44-journey-open">›</span></button></li>').join('')+'</ul></section>';
  }).join('')+'</div>';
 }
 const api=Object.freeze({progression,boxSummary,boxContext,boxDetails,mediaUrl,productThumbnail,boxStatusLabel,proofLabel,manifestCounts,journeyQueue});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 root.KomerceV44LogisticsPresentation=api;
})(typeof window==='undefined'?globalThis:window);
