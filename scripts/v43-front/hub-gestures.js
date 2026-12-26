/**
 * Gestes du Hub déclenchés par les BOUTONS DE LA MAQUETTE (lot C, groupe 2, correction Opus) : le dispatcher final du module servi (transformation bornée T24 de scripts/lib/v43-hub-prune.js)
 * appelle `V43HubGestures.run(action, id, bouton, ctx)`. Chaque entrée de GESTURES construit la requête par un `W.*` (hub-writer.js) à partir des CHAMPS DE LA MAQUETTE (#proof, #tracking, #weight,
 * #unitScan, #dirPayProof) et des identifiants serveur lus (INIT._hub). Aucune mutation de l'état du module (S.*), aucun calcul, aucun stockage. Un envoi à la fois (bouton désactivé en vol), pas d'optimisme,
 * saisie conservée au refus (aucun rendu), message du serveur tel quel, RELECTURE après 2xx. Gestes sans bouton de maquette : « Autres actions » (hub-views.js).
 */
(function (root) {
  'use strict';
  let deps = null, busy = false, activeScan = null;
  const val = (c, sel) => { const e = c.$(sel); return e && e.value != null ? String(e.value).trim() : ''; };
  const need = (v, m) => { if (!v) throw new Error(m); return v; };
  const poRow = (H, ref) => need((H.pos || []).find(p => p.reference === ref), 'Commande fournisseur introuvable dans la lecture serveur.');
  const marketOfGroup = g => String(g || '').split('|')[0];
  const srvBox = (H, bx) => need((H.boxes || []).find(b => b.reference === bx.id && b.market === marketOfGroup(bx.group)), 'KOMBOX absente de la lecture serveur.');
  // Preuve de sélection du poste, en mémoire uniquement. Le writer vérifie de nouveau le QR.
  function boxEvidence(H,c,bx) {
    const sb=srvBox(H,bx), active=c.activeBox?.();
    if(!activeScan||!active||active.id!==bx.id||activeScan.market!==sb.market||activeScan.unit!==sb.id)
      throw Error('Scanner d’abord la KOMBOX active.');
    const group=val(c,'#packFilter');
    if(group&&group!=='ALL'&&(marketOfGroup(group)!==sb.market||((sb.contents||[]).length&&group!==bx.group)))throw Error('KOMBOX hors du flux sélectionné.');
    return activeScan.code;
  }
  async function identify(W,H,c,send){
    activeScan=null;
    const code=need(val(c,'#boxScan'),'Scanner le QR ou l’alias de la KOMBOX.');
    const control=c.$('#packFilter'), group=val(c,'#packFilter');
    const scopes=group&&group!=='ALL'?[marketOfGroup(group)]:[...new Set(Array.from(control?.options||[]).map(o=>marketOfGroup(o.value)).filter(m=>m!=='ALL'&&m))];
    const markets=scopes.filter(m=>(H.markets||[]).includes(m));
    if(!markets.length)throw Error('Aucun marché autorisé dans le flux courant.');
    const matches=[];
    for(const market of markets){
      const result=await W.run(send,W.resolveLabel(market,code));
      if(!result.ok){
        if(result.status===404&&markets.length>1)continue;
        throw Error((result.code?result.code+' · ':'')+result.message);
      }
      const label=result.data?.label;
      if(label?.target_type!=='COMBOX'||!label.physical_unit_id)throw Error('Ce scan ne correspond pas à une étiquette KOMBOX.');
      const rows=(H.boxes||[]).filter(x=>x.market===market&&String(x.id)===String(label.physical_unit_id));
      if(rows.length!==1)throw Error('KOMBOX absente ou ambiguë dans la lecture serveur.');
      const sb=rows[0], bx=c.box(sb.reference);
      if(!bx||bx.state!=='open'||marketOfGroup(bx.group)!==market)throw Error('KOMBOX ouverte hors du flux courant ou indisponible.');
      if(group&&group!=='ALL'&&(sb.contents||[]).length&&bx.group!==group)throw Error('KOMBOX hors du flux sélectionné.');
      matches.push({sb,bx});
    }
    if(matches.length!==1)throw Error('KOMBOX inconnue ou ambiguë dans les marchés autorisés.');
    // Ne pas activer un scan si l'opérateur a changé de champ/flux pendant la lecture.
    if(val(c,'#boxScan')!==code||val(c,'#packFilter')!==group)throw Error('Le poste a changé : scanner de nouveau la KOMBOX.');
    const {sb,bx}=matches[0];
    activeScan={market:sb.market,unit:sb.id,code};
    c.select(bx);
    c.tell('KOMBOX reconnue ; scanner les articles.');
  }
  /** Le scan résout l'allocation réelle dans le marché de la KOMBOX ; jamais de rapprochement par nom, commande ou identifiant de maquette. */
  async function move(W, H, c, a, id, fill, send) {
    const code = need(val(c, '#unitScan'), 'Scanner l’étiquette ARTICLE Komerce.');
    const bx = need(a.startsWith('scan-') ? c.box(id) : c.activeBox(), 'Aucune KOMBOX active.');
    const sb = srvBox(H, bx), m = sb.market, boxScan = boxEvidence(H,c,bx);
    const result = await W.run(send, W.resolveLabel(m, code));
    if (!result.ok) throw new Error((result.code ? result.code + ' · ' : '') + result.message);
    if(val(c,'#unitScan')!==code||boxEvidence(H,c,bx)!==boxScan)throw Error('Le poste a changé : scanner de nouveau l’article.');
    const label = result.data?.label;
    if (label?.target_type !== 'ARTICLE' || !label.allocation_id) throw new Error('Ce scan ne correspond pas à une étiquette ARTICLE.');
    const matches = (fill ? H.fillable || [] : sb.contents || []).filter(x =>
      (!fill || x.market === m) && String(x.allocation_id) === String(label.allocation_id));
    if (matches.length !== 1) throw new Error(matches.length ? 'Plusieurs sources pour cette allocation : aucune sélection automatique.' : 'Article absent des allocations de ce poste.');
    const target = matches[0];
    if (fill && !target.from_unit_id) throw new Error('Réception source non disponible.');
    if (Number(target.quantity) < 1 || !Number.isFinite(Number(target.quantity))) throw new Error('Quantité disponible non disponible ou insuffisante.');
    const payload = { allocation_id: target.allocation_id, box_reference_scan: boxScan, evidence_method: 'SCAN', evidence_code: code, quantity: 1 };
    return fill ? [W.boxFill(m, sb.id, { ...payload, from_unit_id: target.from_unit_id })] : [W.boxUnfill(m, sb.id, payload)];
  }
  function sealProblem(H,id,checked,weight){
    const matches=(H?.boxes||[]).filter(x=>x.reference===id&&x.market===activeScan?.market&&x.id===activeScan?.unit);
    if(!H?.canWrite||matches.length!==1)return 'Scanner d’abord la KOMBOX active.';
    const box=matches[0];
    if(['PACKED','DISPATCHED'].includes(box.state))return 'KOMBOX déjà fermée.';
    if(!(box.contents||[]).some(x=>Number(x.quantity)>0))return 'Ajouter au moins un article.';
    if(!checked)return 'Confirmer le contrôle physique avant fermeture.';
    const n=Number(String(weight??'').trim().replace(',','.'));
    if(!Number.isFinite(n)||n<=0||n>100000)return 'Renseigner un poids réel positif.';
    return '';
  }
  function departure(H,c,existing){
    const d=c.departure;
    if(!H.canWrite||!d||!d.current()||!(H.markets||[]).includes(d.market))throw Error('Contexte de départ modifié.');
    const ref=String(d.reference||'').trim();
    if(!existing)return {market:d.market,ref:'',code:String(d.code||'').trim()};// ouverture : référence générée par le serveur
    if(!/^[a-z0-9_.:-]{3,96}$/i.test(ref))throw Error('Référence de dossier simple requise (3 à 96 caractères).');
    const matches=(H.shipments||[]).filter(s=>s.market===d.market&&s.reference===ref);
    if(existing?matches.length!==1:matches.length!==0)throw Error(existing?'Dossier ouvert absent ou ambigu.':'Ce dossier existe déjà.');
    return {market:d.market,ref,code:String(d.code||'').trim()};
  }
  async function departureBox(W,H,c,send,remove){
    const d=departure(H,c,true);
    if(!d.code)throw Error('Scanner la KOMBOX fermée.');
    const r=await W.run(send,W.resolveLabel(d.market,d.code));
    if(!r.ok)throw Error((r.code?r.code+' · ':'')+r.message);
    const after=departure(H,c,true);
    if(after.market!==d.market||after.ref!==d.ref||after.code!==d.code)throw Error('Contexte de départ modifié.');
    if(r.data?.label?.target_type!=='COMBOX'||!r.data.label.physical_unit_id)throw Error('Ce scan ne correspond pas à une KOMBOX.');
    const boxes=(H.boxes||[]).filter(b=>b.market===d.market&&String(b.id)===String(r.data.label.physical_unit_id));
    if(boxes.length!==1)throw Error('KOMBOX absente ou ambiguë dans la lecture serveur.');
    const b=boxes[0];
    if(remove?b.shipment!==d.ref||b.shipmentStage!=='hub_ready':!!b.shipment||!['PACKED','DISPATCHED'].includes(b.state))
      throw Error(remove?'KOMBOX non rattachée à ce dossier ouvert.':'KOMBOX non fermée ou déjà rattachée.');
    return {...d,unit:b.id};
  }
  function labelTarget(H,c,allocation){
    const l=c.labelWork;
    if(!H.canWrite||!l||!l.current()||!(H.markets||[]).includes(l.market))throw Error('Contexte étiquetage modifié.');
    const po=(H.pos||[]).filter(p=>p.market===l.market&&p.id===l.poId&&p.reference===l.poRef);
    if(po.length!==1)throw Error('PO absente ou ambiguë dans la lecture serveur.');
    const rows=(H.fillable||[]).filter(x=>x.market===l.market&&x.purchase_order_id===l.poId&&x.allocation_id&&Number(x.quantity)>0);
    if(allocation&&!rows.some(x=>x.allocation_id===allocation))throw Error('Allocation absente du dossier courant.');
    return {l,rows};
  }
  async function checkArticleLabel(W,H,c,send){
    const {l,rows}=labelTarget(H,c);
    const code=String(l.code||'').trim().toUpperCase();
    if(!/^KQ1_[A-F0-9]{32}$/.test(code)&&!/^[A-HJ-NP-Z2-9]{8}$/.test(code))throw Error('QR ou alias article invalide.');
    const r=await W.run(send,W.resolveLabel(l.market,code));
    if(!r.ok)throw Error((r.code?r.code+' · ':'')+r.message);
    labelTarget(H,c);
    if(String(c.labelWork.code||'').trim().toUpperCase()!==code)throw Error('Contexte étiquetage modifié.');
    const label=r.data?.label, matches=rows.filter(x=>x.allocation_id===label?.allocation_id);
    if(label?.target_type!=='ARTICLE'||!label.label_id||String(label.purchase_order_id)!==String(l.poId)||!matches.length||
      matches.some(x=>x.product_sku_id&&String(x.product_sku_id)!==String(label.product_sku_id)))throw Error('QR article hors du dossier courant.');
    c.tell('QR article reconnu dans ce dossier. Preuve de collage non enregistrée.');
  }
  function confirmation(W, p, c, fields) {
    const purchase_proof_ref = val(c, '#v11BuyProof');
    const seller_label = val(c, '#v11Seller');
    if (p.mode === 'manual' || p.mode === 'whatsapp') {
      if (purchase_proof_ref.length < 4) throw Error('Renseigner une référence de justificatif d’achat (4 caractères minimum).');
      need(seller_label, 'Indiquer le vendeur réel.');
    }
    return [W.confirmPo(p.id, { ...fields, purchase_proof_ref, seller_label, notes: val(c, '#v11Notes') })];
  }
  const GESTURES = {
    'article-issue':(W,H,c,a,id)=>{const {l}=labelTarget(H,c,id);return [W.issueArticleLabels(l.market,id)];},
    'shipment-open':(W,H,c)=>{const d=departure(H,c,false);return [W.shipmentOpen(d.market,{hub_unit_ids:[]})];},
    'shipment-attach':async(W,H,c,a,id,b,send)=>{const d=await departureBox(W,H,c,send,false);return [W.boxAttach(d.market,d.unit,{shipment_reference:d.ref})];},
    'shipment-detach':async(W,H,c,a,id,b,send)=>{const d=await departureBox(W,H,c,send,true);return [W.boxDetach(d.market,d.unit)];},
    engage: (W, H, c, a, id) => {
      const p = poRow(H, id);
      const indicative = p.mode === 'manual' && (p.amount == null || !p.currency);
      const amount = indicative ? Number(val(c, '#commitmentAmount')) : p.amount;
      const currency = indicative ? val(c, '#commitmentCurrency').toUpperCase() : p.currency;
      if (indicative && (!(Number.isFinite(amount) && amount > 0) || !/^[A-Z]{3}$/.test(currency)))
        throw new Error('Renseigner le budget indicatif positif et sa devise.');
      return [W.authorize(p.id, 'commitment', { proof_ref: val(c, '#proof'), amount, currency })];
    },
    'dir-pay': (W, H, c, a, id) => { const p = poRow(H, id); return [W.authorize(p.id, 'payment', { proof_ref: val(c, '#dirPayProof'), amount: p.amount, currency: p.currency })]; },
    buy: (W, H, c, a, id) => confirmation(W, poRow(H, id), c, { supplier_order_id: val(c, '#proof'), tracking_number: val(c, '#tracking') }),
    /** 2 « Valider l'achat / Lancer l'achat manuel » (V4) = soumission de la PO ; le canal `#v15Channel` n'est pas un champ du writer submit (corps vide) : ignoré. L'assistant V5 (v5-confirm) rappelle `buy` avec les champs du brouillon du module. */
    'v4-launch': (W, H, c, a, id) => [W.submitPo(poRow(H, id).id)],
    'po-sent': (W, H, c, a, id) => {
      const p = poRow(H, id);
      if (p.status !== 'notified' || p.sentAt || p.mode === 'auto') throw Error('Cette PO ne peut pas être attestée envoyée manuellement.');
      const channel = need(val(c, '#v15Channel'), 'Choisir le canal d’envoi.');
      return [W.sentPo(p.id, { channel })];
    },
    'v11-pay': (W, H, c, a, id) => {
      const p = poRow(H, id);
      return [W.authorize(p.id, 'payment', { proof_ref: need(val(c, '#v11PayProof'), 'Renseigner le justificatif de règlement.'), amount: need(val(c, '#v11PayAmount'), 'Renseigner le montant à autoriser.'), currency: p.commitmentCurrency })];
    },
    /** 5 « Enregistrer la confirmation fournisseur » (V11) : référence saisie = supplier_order_id (facultative côté serveur). */
    'v11-confirm': (W, H, c, a, id) => confirmation(W, poRow(H, id), c, { supplier_order_id: val(c, '#v11Ref'), tracking_number: val(c, '#v11Tracking') }),
    print: (W, H, c, a, id) => {
      const p = poRow(H, id), al = [...new Set((H.fillable || []).filter(f => f.purchase_order_id === p.id && f.market === p.market).map(f => f.allocation_id))];
      return need(al.length, 'Aucune allocation à étiqueter lue pour cette commande.') && al.map(x => W.issueArticleLabels(p.market, x));
    },
    'receive-legacy':(W,H,c,a,id)=>{
      const p=poRow(H,id),r=c.receipt;
      if(!r||!r.current()||r.market!==p.market||r.id!==p.id)throw Error('Contexte de réception modifié.');
      return [W.receivePackage(r.payload)];
    },
    'receive-quality':(W,H,c,a,id)=>{
      const p=poRow(H,id),r=c.receipt;
      if(!r||!r.current()||r.market!==p.market||r.id!==p.id)throw Error('Contexte de réception modifié.');
      return [W.receiptCheck(p.market,{...r.payload,purchase_order_id:p.id})];
    },
    'new-box': (W, H, c, a, id) => {
      const [market, relay, mode] = String(id || '').split('|');
      const rail = { SEA: 'SEA_STANDARD', AIR: 'AIR_EXPRESS' }[mode];
      return [W.createBox(need(market, 'Marché inconnu.'), relay && rail ? { workshop: { relay, rail } } : {})];
    },
    'scan-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, true, send),
    'add-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, true, send),
    'scan-remove': (W, H, c, a, id, b, send) => move(W, H, c, a, id, false, send),
    'remove-unit': (W, H, c, a, id, b, send) => move(W, H, c, a, id, false, send),
    /** « Vérifier QR » (KOMBOX fermée) : la seule transition serveur après la fermeture est PACKED -> DISPATCHED (NEXT_OPERATOR_STATE, hub-operations.js), qui exige le scan de l'étiquette définitive et sa pose confirmée (hub-physical-identity.js). Scan = champ de scan de la maquette (#boxScan) ; le clic atteste la pose. */
    'verify-box': (W, H, c, a, id) => {
      const bx = need(c.box(id), 'KOMBOX inconnue.'), scan = need(val(c, '#boxScan'), 'Scanner l’étiquette définitive de la KOMBOX dans le champ de scan.');
      return [W.boxAdvance(marketOfGroup(bx.group), srvBox(H, bx).id, { box_qr_scan: scan, label_applied_confirmed: true, to_state: 'DISPATCHED' })];
    },
    seal: (W, H, c, a, id) => {
      const bx = need(c.box(id), 'KOMBOX inconnue.'), c0 = c.$('#sealChecked');
      const code=boxEvidence(H,c,bx), weight=val(c,'#weight');
      const problem=sealProblem(H,id,c0?.checked&&!c0.disabled,weight);
      if(problem)throw Error(problem);
      return [W.boxClose(marketOfGroup(bx.group), srvBox(H, bx).id, { box_reference_scan: code, weight_kg: weight })];
    },
  };
  /** Sélection de poste : aucune écriture ni persistance, le scan est résolu sur le serveur. */
  const SELECTION = {
    'article-check':(W,H,c,id,send)=>checkArticleLabel(W,H,c,send),
    'identify-box': (W,H,c,id,send) => identify(W,H,c,send),
    'release-box': (W,H,c) => { activeScan=null; const bx=c.activeBox?.(); if(bx)c.select({id:null,group:bx.group}); c.tell('Poste libéré. Scanner une KOMBOX.'); },
  };
  /** Droits serveur (H.rights, lus de /api/hub/administration) : engagement et paiement = autorisations Hub ; false = non détenue (aucun envoi) ; null = non lu (le serveur tranche). Achat = rôle admin ou agent Hub. */
  const GATE = { engage: 'commitment', 'dir-pay': 'payment', 'v11-pay': 'payment', 'po-sent': 'po', buy: 'po', 'v4-launch': 'po', 'v11-confirm': 'po' };
  const NOGRANT = { commitment: 'Autorisation d’engagement non détenue : elle est attribuée par l’Admin central (lecture serveur).', payment: 'Autorisation de paiement non détenue : elle est attribuée par l’Admin central (lecture serveur).', po: 'Consultation : ce rôle ne peut pas écrire les achats.' };
  const has = a => Object.prototype.hasOwnProperty.call(GESTURES, a) || Object.prototype.hasOwnProperty.call(SELECTION, a);
  /** `deps` = { W (V43HubWriter), send (fetch), reread (relecture complète), hub (() => INIT._hub) }. */
  function configure(d) { deps = d; activeScan = null; }
  /** Responsable de marché (H.exec, issu des capabilities effectives) : seuls les gestes d'expédition, et seulement sur un marché où `execution.parcel.ship` est détenue. */
  const SHIP = new Set(['new-box', 'scan-unit', 'add-unit', 'scan-remove', 'remove-unit', 'verify-box', 'seal', 'shipment-open', 'shipment-attach', 'shipment-detach', 'identify-box', 'release-box']);
  const marketOfUrl = url => (/\/market\/([^/]+)\//.exec(String(url)) || [])[1];
  async function run(a, id, b, c) {
    if (!deps) return c.tell('Geste indisponible : module non initialisé.', true);
    const H = deps.hub();
    const gate = GATE[a];
    if (!H || !(gate ? H.rights : H.canWrite)) return c.tell('Consultation : ce rôle ne peut pas écrire.', true);
    if (H.exec && (!SHIP.has(a) || !H.exec.ship.length)) return c.tell('Geste non délégué à ce responsable de marché.', true);
    if (gate && H.rights[gate] === false) return c.tell(NOGRANT[gate], true);
    if (busy||deps.otherBusy?.()) return c.tell('Un envoi est déjà en cours.', true);
    busy = true; if (b) b.disabled = true;
    try {
      if(SELECTION[a]){try{await SELECTION[a](deps.W,H,c,id,deps.send);}catch(e){c.tell(e.message,true);}return;}
      let reqs;
      try { reqs = await GESTURES[a](deps.W, H, c, a, id, b, deps.send); } catch (e) { return c.tell(e.message, true); }
      let written = false, generated = null;
      if (H.exec && reqs.some(r => !H.exec.ship.includes(marketOfUrl(r.url)))) return c.tell('Marché hors des droits délégués (expédition).', true);
      for (const r of reqs) {
        const res = await deps.W.run(deps.send, r);
        if (!res.ok) {
          if (res.status === 0 || res.status >= 500) deps.invalidate?.('Résultat non confirmé.');
          else if (written) deps.invalidate?.('Envoi partiellement enregistré.');
          return c.tell((res.code ? res.code + ' · ' : '') + res.message, true);
        }
        written = true;
        if (a === 'shipment-open' && res.data?.result?.reference) generated = String(res.data.result.reference);
      }
      if (generated) c.generated = generated;
      const closed=a==='seal'?{...activeScan}:null;
      const departureReadback=a.startsWith('shipment-')?{market:c.departure.market,reference:generated||c.departure.reference,unit:a==='shipment-open'?null:(H.boxes||[]).find(x=>x.market===c.departure.market&&reqs[0].url===(a==='shipment-attach'?deps.W.boxAttach(x.market,x.id,{shipment_reference:c.departure.reference}):deps.W.boxDetach(x.market,x.id)).url)?.id}:null;
      if(closed)activeScan=null;
      const unreadable = message => {
        deps.invalidate?.(message);
        return c.tell(message, true);
      };
      try {
        await deps.reread();
        if(closed){
          const box=(deps.hub().boxes||[]).find(x=>x.market===closed.market&&x.id===closed.unit);
          if(!box||!['PACKED','DISPATCHED'].includes(box.state))return unreadable('Fermeture enregistrée ; état fermé non confirmé par la relecture.');
          if(deps.showManifest?.(box))return c.tell('KOMBOX fermée ; manifeste disponible.');
          return c.tell('KOMBOX fermée ; contenu relu. Document manifeste non disponible.',true);
        }
        if(a==='article-issue'){
          const l=c.labelWork;
          const rows=(deps.hub().fillable||[]).filter(x=>x.market===l.market&&x.purchase_order_id===l.poId&&x.allocation_id===id);
          if(!rows.length||rows.some(x=>!Number.isSafeInteger(x.issuedLabelCount)||x.issuedLabelCount<1))return unreadable('Émission enregistrée ; nombre d’étiquettes non confirmé par la relecture.');
        }
        if(departureReadback){
          const d=departureReadback,fresh=deps.hub();
          const ship=(fresh.shipments||[]).filter(s=>s.market===d.market&&s.reference===d.reference);
          const box=(fresh.boxes||[]).filter(x=>x.market===d.market&&x.id===d.unit);
          const confirmed=ship.length===1&&(a==='shipment-open'||(box.length===1&&(a==='shipment-attach'?box[0].shipment===d.reference&&box[0].shipmentStage==='hub_ready':box[0].shipment===null)));
          if(!confirmed)return unreadable('Enregistré par le serveur ; résultat du départ non confirmé par la relecture.');
        }
        c.tell(generated?'Expédition créée : '+generated+' (référence générée). Lecture rafraîchie.':'Enregistré par le serveur ; lecture rafraîchie.');
      } catch (e) { unreadable('Enregistré par le serveur ; relecture impossible.'); }
    } finally { busy = false; if (b && b.isConnected) b.disabled = false; }
  }
  const api = { has, run, configure, GESTURES, GATE, sealProblem, isBusy:()=>busy };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.V43HubGestures = api;
})(typeof window !== 'undefined' ? window : globalThis);
