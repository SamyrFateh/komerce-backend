/* Shared read-only physical presentation: never activates a scan or a writer. */
(function(root){
 'use strict';
 const stages=[['hub_ready','Préparation Hub'],['handed_over','Remise Hub'],['forwarder_received','Prise en charge'],['in_transit','Transit'],['arrived','Arrivée'],['customs_released','Mainlevée'],['local_delivery','Transport local'],['relay_received','Réception relais']];
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
 function progression(stage){
  if(!stages.some(([key])=>key===stage))return '<p>Étape du dossier non projetée.</p>';
  return '<ol class="v44-logistics-progress" aria-label="Étape du dossier attestée par le serveur">'+stages.map(([key,label])=>'<li'+(key===stage?' aria-current="step"':'')+'>'+escape(label)+'</li>').join('')+'</ol>';
 }
 function boxSummary(rows){
  const n=rows.length,opened=rows.filter(b=>b.state==='open').length,sealed=rows.filter(b=>b.state==='sealed').length;
  return n+' KOMBOX · '+opened+' ouverte(s) · '+sealed+' fermée(s)'+(n>opened+sealed?' · '+(n-opened-sealed)+' autre(s)':'');
 }
 function boxDetails(identity,lines){
  if(!identity||identity.closest('details.v44-box-detail')||!Array.isArray(lines))return;
  const doc=identity.ownerDocument,details=doc.createElement('details'),summary=doc.createElement('summary'),body=doc.createElement('div');
  details.className='v44-box-detail';summary.className='v44-box-identity';body.className='v44-box-lines';
  identity.replaceWith(details);summary.append(identity);details.append(summary,body);
  if(!lines.length){body.textContent='Aucun article projeté dans cette KOMBOX.';return;}
  const list=doc.createElement('ul');for(const line of lines){const li=doc.createElement('li');li.textContent=line;list.append(li);}body.append(list);
 }
 const api=Object.freeze({progression,boxSummary,boxDetails});
 if(typeof module!=='undefined'&&module.exports)module.exports=api;
 root.KomerceV44LogisticsPresentation=api;
})(typeof window==='undefined'?globalThis:window);
