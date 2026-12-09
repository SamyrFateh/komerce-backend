/**
 * Autres actions du Hub V43 (hors #app) : gestes réels ABSENTS ou non encore portés par un bouton de la maquette (les autres passent par hub-gestures.js) ; formulaires dont les envois passent par V43HubWriter (W.*) ; garde, refus et relecture = serveur (voir hub-boot.js).
 * Options des listes = identifiants lus par l'adaptateur (INIT._hub) ; aucun calcul, aucune donnée locale. Aucune balise form (CSP). Un geste sans writer serveur est fermé et listé, jamais feint.
 */
(function (root) {
  'use strict';
  const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NP = 'Non projeté';
  const inp = (n, l, x) => '<label class="field">' + l + '<input name="' + n + '" autocomplete="off"' + (x || '') + '></label>';
  const chk = (n, l) => '<label class="field"><input type="checkbox" name="' + n + '"> ' + l + '</label>';
  const go = (k, l) => '<button type="button" class="btn" data-w="' + k + '">' + l + '</button><output data-w-out aria-live="polite"></output>';
  const opt = (v, l) => '<option value="' + E(v) + '">' + E(l) + '</option>';
  const sel = (n, l, os, empty) => '<label class="field">' + l + '<select name="' + n + '">' + (os.length ? os.join('') : opt('', empty)) + '</select></label>';
  /** Choix lisible d'un objet existant (jamais de saisie libre d'identifiant) ; data-scope = valeur de la liste parente (filtrage dans hub-boot) ; liste vide = message, geste refusé. */
  const pickList = (name, label, rows, empty, optional) => '<label class="field">' + label + '<select name="' + name + '" data-pick' + (optional ? ' data-optional' : '') + '>'
    + (optional ? opt('', 'Aucun relais précisé') : '') + (rows.length ? rows.map(r => '<option value="' + E(r.value) + '" data-scope="' + E(r.scope) + '">' + E(r.label) + '</option>').join('') : (optional ? '' : opt('', empty))) + '</select></label>'
    + (!rows.length ? '<p class="muted" role="status">' + E(empty) + '</p>' : '');
  const block = (name, title, body) => '<div data-wform="' + name + '"><h3>' + title + '</h3>' + body + '</div>';
  /** Fermés : aucun writer serveur, donc aucun geste (le serveur répond 410 ou la maquette n'a pas d'équivalent). */
  const CLOSED = [
    ['Réception déclarative (sans scan)', 'fermée côté serveur (410 DECLARATIVE_RECEIVE_CLOSED) : la réception passe par le scan du colis fournisseur'],
    ['Envoi de notifications client, invitations d’équipe, pièces jointes à une PO', 'aucun writer serveur raccordé à ce poste : geste fermé'],
  ];
  function groupedReceipts(receipts) {
    if (!receipts?.length) return '';
    const format = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
    return '<section class="card"><h2>Livraisons groupées reçues</h2>' + receipts.map(receipt => {
      const arrival = receipt.receivedAt && new Date(receipt.receivedAt);
      const time = arrival && Number.isFinite(arrival.getTime()) ? '<time datetime="' + E(receipt.receivedAt) + '">' + E(format.format(arrival)) + '</time>' : NP;
      return '<div class="dirline"><b>' + E(receipt.reference || NP) + '</b><span>Arrivée ' + time + ' · '
        + receipt.markets.map(row => E(row.market) + ' : ' + E(row.quantity ?? NP) + ' articles reçus').join(' · ')
        + '</span></div>';
    }).join('') + '</section>';
  }
  function gestures(H) {
    const closed = '<section class="card" data-v43-closed><h2>Gestes fermés</h2><ul>' + CLOSED.map(c => '<li><b>' + E(c[0]) + '</b> : ' + E(c[1]) + '.</li>').join('') + '</ul></section>';
    const receipts = groupedReceipts(H?.groupedReceipts);
    if (!H?.canWrite) return receipts + closed;
    const pos = (H.pos || []).map(p => opt(p.id, p.reference + (p.market ? ' · ' + p.market : '')));
    const poM = (H.pos || []).map(p => opt(p.market + '|' + p.id, p.reference + ' · ' + p.market));
    const bx = (H.boxes || []).map(b => opt(b.market + '|' + b.id, b.market + ' · ' + b.reference + ' · ' + (b.state || NP)));
    const fl = (H.fillable || []).map(f => opt(f.market + '|' + f.allocation_id + '|' + f.from_unit_id, f.market + ' · ' + (f.product || NP) + ' · ' + (f.order || NP) + ' · ×' + (f.quantity == null ? NP : f.quantity)));
    const al = (H.fillable || []).map(f => opt(f.market + '|' + f.allocation_id, f.market + ' · ' + (f.product || NP) + ' · ' + (f.order || NP)));
    const uniq = (rows, key) => { const seen = new Set(); return rows.filter(r => !seen.has(key(r)) && seen.add(key(r))); };
    const units = uniq((H.fillable || []).filter(f => f.from_unit_id && f.purchase_order_id), f => f.market + '|' + f.purchase_order_id + '|' + f.from_unit_id)
      .map(f => ({ value: f.from_unit_id, scope: f.market + '|' + f.purchase_order_id, label: f.market + ' · ' + (f.from_ref || NP) + ' · ' + (f.product || NP) }));
    const skus = (H.pos || []).flatMap(p => uniq((p.lines || []).filter(l => l.sku), l => l.sku).map(l => ({ value: l.sku, scope: p.id, label: (l.product || NP) + (l.order ? ' · commande ' + l.order : '') })));
    const relays = uniq((H.fillable || []).filter(f => f.relais_id), f => f.market + '|' + f.relais_id).map(f => ({ value: f.relais_id, scope: f.market + '|', label: f.market + ' · ' + (f.relay || 'Relais sans nom') }));
    return receipts + '<section class="card" data-v43-gestures><h2>Autres actions du Hub</h2>'
      + block('receivePackage', 'Réception : scan du colis fournisseur hors contrôle par variante', inp('reference', 'Référence scannée') + inp('tracking_ref', 'Suivi transporteur') + inp('komerce_inbound_tag', 'Étiquette d’arrivée') + inp('location_ref', 'Emplacement') + go('receivePackage', 'Réceptionner'))
      + block('receiptQuality', 'Réception : étape qualité d’un colis reçu', sel('target', 'PO', poM, 'Aucune PO') + pickList('unit_id', 'Réception', units, 'Aucune réception lue pour cette PO') + '<label class="field">Étape<select name="to_state">' + opt('IDENTIFIED', 'Identifiée') + opt('QUALITY_CHECKED', 'Contrôle qualité fait') + '</select></label>' + go('receiptQuality', 'Valider l’étape'))
      + block('physicalCode', 'Étiquetage : code physique (le scan d’étiquette de la maquette n’a ni preuve ni variante)', sel('purchase_order_id', 'PO', pos, 'Aucune PO') + pickList('product_sku_id', 'Variante produit', skus, 'Aucune variante lue pour cette PO') + inp('code', 'Code')
        + '<label class="field">Type de code<select name="code_type">' + opt('EAN_GTIN', 'EAN / GTIN') + opt('SUPPLIER_BARCODE', 'Code-barres fournisseur') + opt('KOM_LOT_LABEL', 'Étiquette lot Komerce') + '</select></label>' + inp('proof_ref', 'Référence de preuve') + go('physicalCode', 'Confirmer le code'))
      + block('printArticles', 'Étiquetage : ouvrir l’impression des étiquettes article', sel('target', 'Article', al, 'Aucun article') + '<a class="btn" data-print="articles" href="#" target="_blank" rel="noopener">Ouvrir l’impression</a>')
      + block('issueBoxLabel', 'Étiquetage : émettre l’étiquette KOMBOX (émise à la création dans la maquette : un clic = un writer)', sel('target', 'KOMBOX', bx, 'Aucune KOMBOX') + pickList('relais_id', 'Relais', relays, 'Aucun relais lu pour ce marché', true) + go('issueBoxLabel', 'Émettre') + '<a class="btn" data-print="boxes" href="#" target="_blank" rel="noopener">Ouvrir l’impression</a>')
      + '</section>' + closed;
  }
  const EX_STAGES={todo:'À traiter',working:'En traitement',supplier:'Attente fournisseur',reintegrate:'À réintégrer / résolution à exécuter',closed:'Clôturées'};
  const EX_ACTIONS={todo:['take_charge','Prendre en charge'],working:['await_supplier','Attendre le fournisseur'],supplier:['confirm_replacement','Remplacement confirmé'],reintegrate:['close_replacement','Attester la réintégration']};
  function anomalyRows(data,po,lines){
    if(!Array.isArray(data?.anomalies))throw Error('Incidents non projetés.');
    const seen=new Set(),rows=[];
    for(const x of data.anomalies){
      if(!x.id||seen.has(x.id))throw Error('Identifiant d’incident absent ou ambigu.');
      seen.add(x.id);
      const stage=x.status==='resolved'?'closed':['open','investigating'].includes(x.status)?x.workflow_stage||({open:'todo',investigating:'working'})[x.status]:null;
      // A stage not supported by the reference remains explicit, never coerced to todo.
      const line=(lines||[]).filter(l=>l.market===po.market&&l.poId===po.id&&l.line===x.purchase_line_id);
      rows.push({id:x.id,poId:po.id,poRef:po.reference,market:po.market,line:x.purchase_line_id,product:line.length===1?line[0].product:null,order:line.length===1?line[0].order:null,stage:Object.hasOwn(EX_STAGES,stage)?stage:null,reason:x.description??x.title??NP,created:x.created_at??null,history:Array.isArray(x.workflow_history)?x.workflow_history:[],resolution:x.resolution_reference??null,canResolve:data.can_resolve===true});
    }
    return rows;
  }
  function anomalyDecisionConfirmed(row,action,reference){
    const expected={take_charge:'working',await_supplier:'supplier',confirm_replacement:'reintegrate',close_replacement:'closed',resolve:'closed'}[action];
    if(!row||!expected||row.stage!==expected)return false;
    if(expected==='closed')return row.resolution===reference;
    const last=row.history[row.history.length-1];
    return last?.stage===expected&&last.reference===reference;
  }
  function anomalyBoard(rows){
    return Object.entries(EX_STAGES).map(([k,label])=>{
      const list=rows.filter(x=>x.stage===k);
      return '<section class="lane"><h3>'+E(label)+'<span class="count">'+list.length+'</span></h3>'+list.map(x=>'<button type="button" class="ticket" data-anomaly-open="'+E(x.id)+'"><strong>'+E(x.poRef)+'</strong><div>'+E(x.reason)+'</div><div class="meta">'+E(x.product??NP)+' · '+E(x.market)+'</div><div class="meta">'+E(x.created??NP)+'</div></button>').join('')+(list.length?'':'<div class="empty">Aucun incident dans les lectures disponibles</div>')+'</section>';
    }).join('');
  }
  function anomalyDetail(x,writable){
    const act=EX_ACTIONS[x.stage],actions=writable&&x.canResolve&&act?
      '<div class="formgrid"><label class="field">'+(x.stage==='reintegrate'?'Référence de réception du remplacement':'Justificatif / décision')+'<input data-anomaly-proof maxlength="200" autocomplete="off"></label><button type="button" class="btn primary" data-anomaly-action="'+act[0]+'">'+act[1]+'</button>'+(x.stage!=='reintegrate'?'<button type="button" class="btn" data-anomaly-action="resolve">Attester une régularisation exécutée</button>':'')+'</div>':'';
    return '<div class="row"><h2>'+E(x.reason)+'</h2><span class="grow"></span><button type="button" class="btn" data-do="open" data-id="'+E(x.poRef)+'">Voir PO</button></div><p>'+E(x.poRef)+' · '+E(x.product??NP)+' · '+E(EX_STAGES[x.stage]??NP)+'</p>'+(x.stage==='reintegrate'?'<p class="muted">La clôture exige un remplacement conforme réceptionné et placé en KOMBOX, vérifié par le serveur.</p>':'')+actions+'<h3>Historique de l’écart</h3><div class="log">'+(x.history.map(h=>'<div>'+E(h.at??NP)+' · '+E(EX_STAGES[h.stage]??NP)+' · '+E(h.reference??NP)+'</div>').join('')||'<p class="muted">Aucun historique projeté.</p>')+'</div>'+(x.resolution?'<p>Référence de clôture : '+E(x.resolution)+'</p>':'')+'<p data-anomaly-detail-status role="status"></p>';
  }
  function anomalyReportPanel(lines){
    return '<h2>Signaler une anomalie fournisseur</h2><p class="muted">Incident de suivi uniquement : aucune modification des quantités, annulation ou remboursement. Aucune notification envoyée.</p>'+(lines.length?'<label class="field">Ligne d’achat<select data-anomaly-line><option value="">Choisir une ligne</option>'+lines.map(l=>opt(l.line,(l.product??NP)+' · '+(l.order??NP))).join('')+'</select></label><label class="field">Motif<textarea data-anomaly-reason maxlength="500" rows="2"></textarea></label><button type="button" class="btn primary" data-anomaly-report>Signaler</button>':'<p class="muted">Aucune ligne d’achat exacte projetée.</p>')+'<p data-anomaly-report-status role="status"></p>';
  }
  // Retours V3 : quantités serveur par ligne de contrôle, jamais par SKU seul.
  function supplierReturnRows(data){
    if(data?.eligible!==true)return [];
    if(!Array.isArray(data.checks))throw Error('Contrôles de réception non projetés.');
    const rows=[],ids=new Set();
    for(const l of data.checks){
      if(!l.line_id||ids.has(l.line_id))throw Error('Ligne de contrôle absente ou ambiguë.');
      ids.add(l.line_id);
      const q=[l.rejected_quantity,l.returned_quantity,l.to_return_quantity];
      if(q.some(n=>!Number.isSafeInteger(n)||n<0)||q[1]+q[2]!==q[0])throw Error('Quantités de retour incohérentes dans la lecture serveur.');
      if(q[0])rows.push({line:l.line_id,sku:l.product_sku_id??null,reference:l.reference??null,rejected:q[0],returned:q[1],remaining:q[2]});
    }
    return rows;
  }
  function supplierReturnPanel(rows){
    const body=rows.map((r,i)=>'<tr data-return-row="'+i+'"><td>'+E(r.reference??NP)+'<div class="muted">Variante '+E(r.sku??NP)+'</div></td><td>'+r.rejected+'</td><td>'+r.returned+'</td><td>'+r.remaining+'</td><td>'+(r.remaining>0?'<label class="field">Quantité retournée<input data-return-qty type="number" min="1" max="'+r.remaining+'" step="1" value="'+r.remaining+'"></label><label class="field">Référence du retour<input data-return-ref maxlength="120" autocomplete="off"></label><label class="field"><input data-return-confirm type="checkbox"> Remise physique au fournisseur effectuée</label><button type="button" class="btn primary" data-return-submit disabled>Attester le retour</button>':'Retour physique soldé')+'</td></tr>').join('');
    return '<h2>Retours fournisseur</h2><p class="muted">Un défaut constaté ne constitue pas un retour. Attester uniquement la remise physique effectivement réalisée, sans remboursement implicite.</p>'+(rows.length?'<div class="receipt-table"><table><thead><tr><th>Contrôle / variante</th><th>Refusés</th><th>Retournés</th><th>À retourner</th><th>Action</th></tr></thead><tbody>'+body+'</tbody></table></div>':'<div class="empty">Aucun article refusé dans les contrôles relus.</div>')+'<p data-return-status role="status"></p>';
  }
  function supplierReturnPayload(row,reference,quantity,confirmed){
    const ref=String(reference||'').trim(),n=Number(quantity);
    if(!row||!Number.isSafeInteger(n)||n<1||n>row.remaining)throw Error('Quantité de retour invalide.');
    if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(ref))throw Error('Référence de retour requise.');
    if(confirmed!==true)throw Error('Attestation de remise physique requise.');
    return {reference:ref,quantity:n,physical_confirmed:true};
  }
  // C10 : une ligne par allocation réelle ; le compte d'étiquettes est celui du serveur,
  // non la quantité restante ni un identifiant ART-* synthétique.
  function articleLabelRows(H,po){
    const groups=new Map();
    for(const x of H.fillable||[]){
      if(x.market!==po.market||x.purchase_order_id!==po.id||!x.allocation_id||!Number.isSafeInteger(x.quantity)||x.quantity<=0)continue;
      const previous=groups.get(x.allocation_id);
      const issued=Number.isSafeInteger(x.issuedLabelCount)&&x.issuedLabelCount>=0?x.issuedLabelCount:null;
      if(!previous)groups.set(x.allocation_id,{allocation:x.allocation_id,product:x.product,order:x.order,relay:x.relay,rail:x.rail,quantity:x.quantity,issued});
      else {
        previous.quantity+=x.quantity;
        if(previous.issued!==issued)previous.issued=null;
        for(const k of ['product','order','relay','rail'])if(previous[k]!==x[k])previous[k]=null;
      }
    }
    return [...groups.values()];
  }
  function articleLabelPanel(H,po,writable){
    const rows=articleLabelRows(H,po);
    const tableRows=rows.map(r=>'<tr><td>'+E(r.product??NP)+'<div class="muted">'+E(r.order??NP)+'</div></td><td>'+E(r.relay??NP)+' · '+E(r.rail??NP)+'</td><td>'+E(r.quantity)+'</td><td>'+E(r.issued??NP)+'</td><td>'+(writable?'<button type="button" class="btn" data-c10="article-issue" data-allocation="'+E(r.allocation)+'">Émettre les étiquettes</button>'+(r.issued>0?'<button type="button" class="btn" data-c10="article-print" data-allocation="'+E(r.allocation)+'">Imprimer / réimprimer</button><button type="button" class="btn ghost" data-c10="article-preview" data-allocation="'+E(r.allocation)+'">Afficher les QR</button>':''):'')+'</td></tr>').join('');
    return '<div class="row"><h2>Étiquetage &amp; vérification</h2></div><p class="muted">L’émission ne prouve ni l’impression, ni le collage. Les articles déjà placés restent consultables dans leur KOMBOX.</p>'+(rows.length?'<div class="receipt-table"><table><thead><tr><th>Article / commande</th><th>Destination</th><th>À placer</th><th>Étiquettes émises (allocation)</th><th>Action</th></tr></thead><tbody>'+tableRows+'</tbody></table></div>':'<div class="empty">Aucune allocation à placer projetée pour cette PO.</div>')+(writable&&rows.some(r=>r.issued>0)?'<div class="scan"><label class="field">Scanner le QR après collage<input id="c10LabelScan" aria-label="Scanner QR article après collage" autocomplete="off" maxlength="128"></label><button type="button" class="btn primary" data-c10="article-check">Vérifier</button></div>':'')+'<div data-c10-preview></div><p data-c10-status role="status">Contrôle d’identité uniquement · preuve de collage non enregistrée.</p>';
  }
  // C14 : uniquement les dossiers hub_ready réellement lus, dans le marché du poste.
  // Un dossier vide ou multi-relais n'a pas de flux unique projeté.
  function departurePanel(H,market,reference){
    const ships=(H.shipments||[]).filter(s=>s.market===market), boxRows=(H.boxes||[]).filter(b=>b.market===market);
    const s=ships.find(x=>x.reference===reference);
    const included=s?boxRows.filter(b=>b.shipment===s.reference):[], free=boxRows.filter(b=>!b.shipment&&['PACKED','DISPATCHED'].includes(b.state));
    const tiles=rows=>rows.map(b=>'<article class="dispatch-tile"><div class="dispatch-meta"><b class="code">'+E(b.reference)+'</b><div class="dispatch-numbers"><span>'+E(b.gross_weight_kg??NP)+' kg</span></div><small>'+E((b.contents||[]).map(c=>[c.relay,c.rail].filter(Boolean).join(' / ')).filter(Boolean).filter((x,i,a)=>a.indexOf(x)===i).join(' · ')||NP)+'</small></div></article>').join('');
    const writable=H.canWrite===true;
    const transitUrl='/dashboards/v43/shipping/index.html?'+new URLSearchParams({from:'hub',market});
    const follow=writable?'<a class="btn" href="'+E(transitUrl)+'" target="_blank" rel="noopener">Suivre les expéditions du marché</a>':'';
    const nav='<div class="dispatch-navigation"><div><p class="dispatch-existing-title">Expéditions existantes</p><p class="muted">Dossiers ouverts du marché · relais et rail selon les KOMBOX réellement rattachées.</p></div><label class="field"><select data-c14-select aria-label="Sélectionner une expédition existante">'+opt('','Choisir un dossier')+ships.map(x=>'<option value="'+E(x.reference)+'"'+(x.reference===reference?' selected':'')+'>'+E(x.reference)+' · '+E(x.forwarder??NP)+'</option>').join('')+'</select></label>'+follow+'</div>';
    const create=writable?'<div class="row"><label class="field">Référence du dossier<input data-c14-reference autocomplete="off" maxlength="96"></label><button type="button" class="btn primary" data-c14="shipment-open">Créer une expédition</button></div>':'';
    const handoverUrl=s?'/dashboards/v43/shipping/index.html?'+new URLSearchParams({from:'hub',market,reference:s.reference}):'';
    const current='<div class="row workspace-heading"><h2>'+(s?'Expédition '+E(s.reference):'Expédition à constituer')+'</h2></div>'+(s?'<div class="dispatch-summary"><div><small>Transitaire</small><b>'+E(s.forwarder??NP)+'</b></div><div><small>KOMBOX rattachées</small><strong>'+E(s.boxCount??NP)+'</strong></div><div><small>Mode de transport</small><b>'+E(s.mode??NP)+'</b></div></div><div class="dispatch-grid">'+(tiles(included)||'<div class="empty">Aucune KOMBOX rattachée dans la lecture.</div>')+'</div><p class="muted">Dossier en préparation · aucune remise physique attestée.</p><div class="footrow"><span class="grow"></span>'+(writable?'<a class="btn good" data-do="handover" href="'+E(handoverUrl)+'" target="_blank" rel="noopener">Attester la remise Hub</a>':'')+'</div>':'<div class="empty">Choisir ou créer une expédition.</div>');
    const scan=writable&&s?'<div class="scan"><label class="field">Scanner la KOMBOX fermée<input data-c14-scan autocomplete="off"></label><button type="button" class="btn primary" data-c14="shipment-attach">Ajouter</button><button type="button" class="btn" data-c14="shipment-detach">Retirer</button></div>':'';
    const available='<div class="row workspace-heading"><h2>KOMBOX fermées à expédier</h2></div><div class="dispatch-grid">'+(tiles(free)||'<div class="empty">Aucune KOMBOX fermée non affectée dans la lecture du marché.</div>')+'</div>'+scan+'<p data-c14-status role="status"></p>';
    return {nav,create,current,available};
  }
  /** Document de consultation imprimable, issu de la dernière relecture du dossier Hub.
   * Pas de numéro/version de manifeste, auteur ou date de fermeture inventés ; pas de QR, UUID ni données client.
   */
  function boxManifest(box) {
    if(!box||!['PACKED','DISPATCHED'].includes(box.state)||!/^[A-Z]{2}$/.test(box.market||'')||!box.reference||
      !Number.isFinite(box.gross_weight_kg)||box.gross_weight_kg<=0||
      !Array.isArray(box.contents)||!box.contents.length||
      box.contents.some(x=>!x.order||!Number.isSafeInteger(x.quantity)||x.quantity<=0))return null;
    const value=x=>E(x??NP);
    const cells=box.contents.map(x=>'<tr>'+[x.order,x.po,x.product,x.relay,x.rail,x.quantity].map(v=>'<td>'+value(v)+'</td>').join('')+'</tr>').join('');
    return '<article data-kombox-manifest><h2 id="kombox-manifest-title">Manifeste · '+E(box.reference)+'</h2>'+
      '<p>Marché : '+E(box.market)+' · Poids brut réel : '+E(box.gross_weight_kg)+' kg</p>'+
      '<p class="muted">Contenu de la KOMBOX fermée, relu auprès du serveur. Document de consultation ; version et date de fermeture non projetées.</p>'+
      '<div class="table-wrap"><table class="table"><thead><tr>'+['Commande','PO','Article','Relais','Rail','Quantité'].map(t=>'<th scope="col">'+t+'</th>').join('')+'</tr></thead><tbody>'+cells+'</tbody></table></div></article>';
  }
  // Réception V3 : une observation par SKU exact, le serveur conserve l'affectation FIFO aux lignes commerciales.
  const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  function receiptRows(supply,po){
    if(supply?.market?.code!==po.market||supply.supplier_quality_v3_enabled!==true)throw Error('Contrôle qualité V3 non disponible sur ce marché.');
    const matches=(supply.purchase_orders||[]).filter(p=>p.id===po.id);
    if(matches.length!==1)throw Error('PO absente ou ambiguë dans le dossier serveur.');
    const bySku=new Map();
    for(const l of matches[0].lines||[]){
      if(!Number.isSafeInteger(l.missing)||l.missing<0)throw Error('Quantité attendue non projetée ou invalide.');
      if(!l.missing)continue;
      if(!uuid.test(l.product_sku_id||''))throw Error('Variante attendue non identifiée.');
      const sku=l.product_sku_id.toLowerCase(),prev=bySku.get(sku);
      const n=(prev?.quantity||0)+l.missing;
      if(!Number.isSafeInteger(n))throw Error('Quantité attendue invalide.');
      bySku.set(sku,{sku,product:prev?.product??l.product??NP,quantity:n});
    }
    return [...bySku.values()];
  }
  function receiptPayload(rows,values,reference,physicalConfirmed){
    if(!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/.test(reference||''))throw Error('Scanner ou saisir une référence physique stable.');
    if(!physicalConfirmed)throw Error('Confirmer le contrôle physique.');
    if(!rows.length||rows.length!==values.length)throw Error('Observations incomplètes.');
    const qty=x=>typeof x==='string'&&/^\d+$/.test(x)?Number(x):NaN;
    const observations=rows.map((row,i)=>{
      const x=values[i];
      const good=row.quantity===1?(x.choice==='good'?1:x.choice==='bad'||x.choice==='missing'?0:NaN):qty(x.good);
      const bad=row.quantity===1?(x.choice==='bad'?1:x.choice==='good'||x.choice==='missing'?0:NaN):qty(x.bad);
      if(!Number.isSafeInteger(good)||!Number.isSafeInteger(bad)||good+bad>row.quantity)throw Error('Quantités à vérifier pour '+row.product+'.');
      if(row.quantity>1&&!x.confirmed)throw Error('Confirmer les quantités de '+row.product+'.');
      const o={product_sku_id:row.sku,received_quantity:good+bad,rejected_quantity:bad,quantity_confirmed:true};
      if(good>0){
        const proof=String(x.proof||'').trim();
        if(x.mode==='SCAN'&&proof&&proof.length<=128)Object.assign(o,{evidence_method:'SCAN',evidence_code:proof});
        else if(x.mode==='MANUAL'&&proof.length>=6&&proof.length<=500)Object.assign(o,{evidence_method:'MANUAL',evidence_ref:proof});
        else throw Error('Preuve physique requise pour '+row.product+'.');
      }
      return o;
    });
    if(!observations.some(x=>x.received_quantity>0))throw Error('Aucun article physiquement reçu.');
    return {reference,physical_confirmed:true,observations};
  }
  function receiptPanel(rows){
    const radio=(i,value,label)=>'<label class="field"><input type="radio" name="quality-'+i+'" value="'+value+'"> '+label+'</label>';
    const qty=(i,key,label,max)=>'<input type="number" min="0" max="'+max+'" step="1" data-quality-'+key+' aria-label="'+E(label)+'" inputmode="numeric">';
    const body=rows.map((r,i)=>'<tr data-quality-row="'+i+'"><td><b>'+E(r.product)+'</b></td><td><div class="receipt-expected"><b>'+r.quantity+'</b><span>à contrôler</span></div></td>'+
      '<td class="receipt-good">'+(r.quantity===1?radio(i,'good','Conforme'):qty(i,'good','Conformes '+r.product,r.quantity))+'</td>'+
      '<td class="receipt-bad">'+(r.quantity===1?radio(i,'bad','Défaut à retourner'):qty(i,'bad','Défauts '+r.product,r.quantity))+'</td>'+
      '<td class="receipt-missing">'+(r.quantity===1?radio(i,'missing','Reliquat'):'')+'<div class="receipt-gap-count"><b data-quality-missing>—</b><span>non reçus</span></div></td></tr>'+
      '<tr class="receipt-proof" data-quality-proof="'+i+'"><td colspan="5"><div class="formgrid">'+(r.quantity>1?'<label class="field"><input type="checkbox" data-quality-confirmed> Quantités confirmées</label>':'')+
      '<label class="field">Preuve physique des conformes<select data-quality-mode><option value="SCAN">Scan</option><option value="MANUAL">Contrôle visuel attesté</option></select></label><label class="field">Code scanné ou référence de preuve<input data-quality-code autocomplete="off" maxlength="500"></label></div></td></tr>').join('');
    return '<div class="row"><h2>Réception &amp; contrôle des articles</h2></div><p class="muted receipt-help">Contrôle par variante ; affectation aux commandes par le serveur (FIFO). Le retour fournisseur doit être attesté séparément. Motif du défaut non projeté par ce contrat.</p>'+
      '<label class="field">Référence physique du contrôle<input data-quality-reference autocomplete="off" maxlength="120"></label>'+
      '<div class="receipt-table"><table class="table"><thead><tr>'+['Article','Attendus','Conformes','En défaut','Non reçus'].map(x=>'<th scope="col">'+x+'</th>').join('')+'</tr></thead><tbody>'+body+'</tbody></table></div>'+
      '<div class="footrow"><label class="field"><input type="checkbox" data-quality-physical> Contrôle physique confirmé</label><div class="receipt-summary" data-quality-totals aria-live="polite">Quantités à vérifier</div><button type="button" class="btn primary" data-quality-submit disabled>Enregistrer la réception</button></div><p data-quality-status role="status"></p>';
  }
  function purchaseActions(H, reference) {
    const p = H?.pos?.find(po => po.reference === reference);
    if (!p?.status || !['auto', 'manual', 'whatsapp'].includes(p.mode) || !H.rights?.po) return '<p class="muted">Actions d’achat indisponibles pour ce dossier.</p>';
    const field = (id, label) => inp(id, label, ' id="' + id + '" maxlength="240"');
    const action = (name, label) => '<button type="button" class="btn primary" data-do="' + name + '" data-id="' + E(reference) + '">' + label + '</button>';
    const amount = () => '<p>Montant du dossier · ' + (p.amount == null || !p.currency ? NP : E(p.amount) + ' ' + E(p.currency)) + '</p>';
    if (p.status === 'draft') {
      if (p.commitment) return '<h2>Achat fournisseur</h2>' + action('v4-launch', 'Lancer l’achat');
      return '<h2>Engagement d’achat</h2>' + amount() + (H.rights.commitment === true
        ? (p.mode === 'manual' && (p.amount == null || !p.currency)
          ? inp('amount', 'Budget indicatif (pas un prix fournisseur)', ' id="commitmentAmount" type="number" min="0.01" step="0.01" required')
            + inp('currency', 'Devise du budget', ' id="commitmentCurrency" maxlength="3" required')
          : '') + field('proof', 'Justificatif d’engagement') + action('engage', 'Autoriser l’engagement')
        : '<p>En attente de l’autorisation d’engagement.</p>');
    }
    if (p.status === 'notified') {
      if (!p.sentAt) return p.mode === 'auto' ? '<p>En attente de la transmission via le fournisseur.</p>'
        : '<h2>Transmission fournisseur</h2><label class="field">Canal d’envoi<select id="v15Channel">'
          + (p.mode === 'whatsapp' ? '<option value="whatsapp" selected>WhatsApp</option>' : opt('', 'Choisir le canal') + opt('whatsapp', 'WhatsApp')) + opt('email', 'E-mail') + opt('phone', 'Téléphone') + opt('other', 'Autre')
          + '</select></label><p>Attestez l’envoi après transmission au fournisseur.</p>' + action('po-sent', 'Attester la transmission');
      return '<h2>Confirmation fournisseur</h2><p>' + E(p.ordered) + ' articles commandés. Confirmer atteste les quantités de la PO.</p>'
        + field('v11Ref', 'Référence fournisseur (facultative)') + field('v11Tracking', 'Numéro de suivi (facultatif)')
        + (p.mode === 'auto' ? field('v11BuyProof', 'Référence du justificatif (facultative)')
          : field('v11BuyProof', 'Référence du justificatif d’achat (obligatoire)')
            + field('v11Seller', 'Vendeur réel (obligatoire)'))
        + field('v11Notes', 'Note ou anomalie signalée (facultative)')
        + action('v11-confirm', 'Confirmer la commande fournisseur');
    }
    if (p.status === 'confirmed') {
      if (p.payment) return '<p>Règlement autorisé · suivi Finance.</p>';
      return '<h2>Règlement fournisseur</h2>' + amount() + (H.rights.payment === true && p.commitment && p.commitmentCurrency
        ? field('v11PayAmount', 'Montant à autoriser (' + E(p.commitmentCurrency) + ')') + field('v11PayProof', 'Justificatif de règlement') + action('v11-pay', 'Autoriser le règlement')
        : '<p>Autorisation de règlement en attente.</p>');
    }
    return '';
  }
  function boardConsultation(state, market = 'ALL', query = '', options={}) {
    const rows=state.rows.filter(order=>(market==='ALL'||market===order.market)
      &&String(order.reference??'').toLocaleLowerCase('fr').includes(query.trim().toLocaleLowerCase('fr')));
    const columns=['Référence','Marché','Étape','État','Attendu'];
    const disabled=options.busy?' disabled':'';
    const detail=rows.find(row=>row.market+'|'+row.reference===options.detail);
    const facts=[['Relais','relay_name'],['Achat','po'],['Fournisseur','supplier'],['Réception','reception'],['Emballage','cartons'],['Départ','departure'],['Reste à traiter','remaining'],['Détail','remaining_detail'],['Situation','current_detail']];
    return '<section class="card"><h2>Suivi des commandes au Hub</h2><p>Consultation du tableau uniquement · aucun acte opérationnel ni dossier fournisseur.</p>'
      +'<div><label>Marché <select id="hub-consultation-market"'+disabled+'>'
      +[['ALL','Tous les marchés'],...state.markets.map(code=>[code,'Marché '+code])]
       .map(([code,label])=>'<option value="'+E(code)+'"'+(code===market?' selected':'')+'>'+E(label)+'</option>').join('')
      +'</select></label> <label>Référence <input id="hub-consultation-reference" value="'+E(query)+'"'+disabled+'></label> '
      +'<button type="button" data-hub-consult-refresh'+disabled+'>Relire le tableau</button></div><p role="status">'+E(options.busy?'Lecture en cours…':options.notice||'')+'</p>'
      +'<table><thead><tr>'+columns.map(column=>'<th>'+E(column)+'</th>').join('')+'</tr></thead><tbody>'
      +(rows.length?rows.map(row=>'<tr><td>'+(row.reference?'<button type="button" data-hub-consult-detail="'+E(row.market+'|'+row.reference)+'"'+disabled+'>'+E(row.reference)+'</button>':'Non projeté')+'</td>'
       +[row.market,row.phase,row.status,row.expected].map(cell=>'<td>'+E(cell??'Non projeté')+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="5">Aucune commande dans ce périmètre.</td></tr>')
      +'</tbody></table>'+(detail?'<section class="card"><h3>'+E(detail.reference)+' · '+E(detail.market)+'</h3><dl>'+facts.map(([label,key])=>{
        const note=detail.stageNotes?.[key];
        return '<dt>'+E(label)+'</dt><dd>'+E(detail[key]??'Non projeté')
          +(note?'<br><small>'+E(note)+'</small>':'')+'</dd>';
      }).join('')+(detail.stageNotes?.labels?'<dt>Étiquettes</dt><dd>'+E(detail.stageNotes.labels)+'</dd>':'')+'</dl></section>':'')+'</section>';
  }
  /** Filtre les listes de choix d'un geste selon la PO / le marché choisi ; aucun choix valide = marqueur vide (le geste est refusé, jamais d'identifiant libre). */
  function syncPicks(form) {
    const parent = form.querySelector('select[name="target"],select[name="purchase_order_id"]');
    const scope = parent ? parent.value : '';
    form.querySelectorAll('select[data-pick]').forEach(pick => {
      const opts = [...pick.options].filter(o => o.dataset.scope !== undefined);
      opts.forEach(o => { const ok = o.dataset.scope === scope || (o.dataset.scope.endsWith('|') && scope.startsWith(o.dataset.scope)); o.hidden = !ok; o.disabled = !ok; });
      const ph = pick.querySelector('option[data-ph]'); if (ph) ph.remove();
      const live = opts.filter(o => !o.disabled);
      const current = pick.options[pick.selectedIndex];
      if (current && !current.disabled && (current.value || pick.hasAttribute('data-optional'))) return;
      if (live.length) { pick.value = live[0].value; return; }
      if (pick.hasAttribute('data-optional')) { pick.value = ''; return; }
      const empty = pick.ownerDocument.createElement('option'); empty.value = ''; empty.setAttribute('data-ph', ''); empty.textContent = 'Aucun choix pour cette sélection';
      pick.insertBefore(empty, pick.firstChild); pick.value = '';
    });
  }
  /** Garde avant envoi : chaque liste doit porter un choix présent dans ses options (sauf liste facultative vide). */
  const picksValid = form => [...form.querySelectorAll('select[data-pick]')].every(pick => pick.hasAttribute('data-optional') && !pick.value
    || (pick.value && [...pick.options].some(o => o.value === pick.value && !o.disabled)));
  const api = { syncPicks, picksValid, boardConsultation, purchaseActions, anomalyRows, anomalyDecisionConfirmed, anomalyBoard, anomalyDetail, anomalyReportPanel, supplierReturnRows, supplierReturnPanel, supplierReturnPayload, articleLabelRows, articleLabelPanel, departurePanel, gestures, CLOSED, boxManifest, receiptRows, receiptPayload, receiptPanel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubViews = api;
})(typeof window !== 'undefined' ? window : globalThis);
