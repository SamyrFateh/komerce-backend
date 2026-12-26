/** V43 B4 candidate, read projection only. No UI, writer, or new authority. */
(function (root) {
  'use strict';
  const GLOBAL = '/api/admin/workspaces/catalog';
  const CAPS = '/api/market-delegation/session/capabilities';
  const MARKETS = '/api/market-delegation/catalog/authorized-markets';
  const MARKET = '/api/market-delegation/markets/';
  const value = v => v == null || v === '' ? null : v;
  const pick = (obj, keys) => Object.fromEntries(keys.map(k => [k, value(obj && obj[k])]));
  const allowed = caps => !!(caps && (caps.destinations || []).includes('catalog'));
  const globalAllowed = caps => allowed(caps) && caps.role === 'admin';
  const scopes = caps => allowed(caps) ? (caps.markets || []).filter(m => globalAllowed(caps) || m.capabilities?.includes('catalog.read')).map(m => m.market_code) : [];
  const row = p => pick(p, ['record_kind','product_ref','candidate_ref','name','description','name_source','description_source','image_url','supplier_name','supplier_product_id','supplier_category','economic_category_key','boutique_category_key','boutique_subcategory_key','boutique_category_label','boutique_subcategory_label','lifecycle_status','work_status','operator_group','requires_arbitration','active_media_count','media_status','updated_at','supplier_name_original','supplier_description','source_locale','content_source','candidate_state','sourcing_decision','issues','approval_audited']);
  const taxonomy = c => ({ ...pick(c,['key','label','is_active','customs_category_key']), subcategories: Array.isArray(c.subcategories) ? c.subcategories.map(s => pick(s,['key','label','is_active'])) : null });
  const groups = s => pick(s,['correction','review','validated','processing','excluded']);
  const page = s => pick(s,['total','limit','offset','has_previous','has_next']);
  function buildGlobal(caps, data) {
    if (!globalAllowed(caps)) return { denied:true };
    if (!data || !data.scope || data.scope.mode !== 'global_catalog_registry') return { denied:false, available:false };
    const s = data.summary || {};
    return { denied:false, available:true, scope:'global', rows:Array.isArray(data.products) ? data.products.map(row) : null,
      categories:Array.isArray(data.categories) ? data.categories.map(taxonomy) : null,
      page:page(data.registry_page), counts: { total:value(s.registry_total), arbitrations:value(s.operator_arbitrations), groups:groups(s.operator_groups) } };
  }
  function query(filters = {}) {
    const q = new URLSearchParams({unified:'1'});
    for (const k of ['search','supplier','category','subcategory']) if(typeof filters[k] === 'string' && filters[k].trim()) q.set(k,filters[k].trim());
    if(['arbitration','correction','review','validated','processing','excluded'].includes(filters.status)) q.set('status',filters.status);
    if(Number.isSafeInteger(filters.limit) && filters.limit > 0) q.set('catalog_limit',String(Math.min(100,filters.limit)));
    if(Number.isSafeInteger(filters.offset) && filters.offset >= 0) q.set('catalog_offset',String(filters.offset));
    return q.toString();
  }
  async function loadGlobal(fetchJson, filters) {
    const caps = await fetchJson(CAPS);
    if(!globalAllowed(caps)) return {denied:true};
    // Unified registry requires BOTH Catalogue and Sourcing grants on server.
    // A denied GET must never silently fall back to another global projection.
    try { return buildGlobal(caps,await fetchJson(GLOBAL+'?'+query(filters))); }
    catch(e) { if(e && [401,403].includes(e.status)) return {denied:true}; throw e; }
  }
  const rows = (items, project) => Array.isArray(items) ? items.map(project) : null;
  const section = (obj, keys) => obj && typeof obj === 'object' ? pick(obj, keys) : null;
  const exposureRow = x => pick(x, ['product_id','product_ref','product_name','sku','category','subcategory','image_url','is_available','needs_review','quality_frozen','commercial_exposure','decided_at','decision_recorded']);
  const reviewRow = x => pick(x, ['product_id','product_ref','product_name','description','sku','category','subcategory','image_url','stock','is_available','media_count','updated_at']);
  const readyRow = x => ({ ...pick(x, ['product_ref','product_name','sku','category','subcategory','catalog_state','decision_recorded','commercial_exposure','exposure_enabled','local_price_active','local_price_status','variable_cost_local','landed_relay_cost_local','minimum_safe_price_local','economic_reference_local','contribution_at_proposed_local','can_approve','bulk_eligible','blocker']),
    proposed: section(x.proposed_price,['amount','currency','source']), decision:section(x.decision_state,['key','label','tone']), corridor:section(x.corridor,['status','confidence','sample_count','low','target','high','currency','viability','viability_label']) });
  function buildMarket(market, data) {
    if(!data || !data.market || data.market.code !== market) return {denied:true};
    const ready = data.ready_to_sell;
    const scopedReady = ready && ready.market && ready.market.code === market && ready.market.currency === data.market.currency ? ready : null;
    return {denied:false, scope:'market', market:pick(data.market,['code','name','currency']), available:true,
      canExpose:Array.isArray(data.actor_capabilities)&&data.actor_capabilities.includes('catalog.expose'),
      summary:section(data.summary,['catalog_products','exposed_products','hidden_products','decided_products','undecided_products','explicit_hidden_products','exposed_needs_review','exposure_pct','incoming_products']),
      exposure:rows(data.exposure,exposureRow), review:data.review_queue ? {total:value(data.review_queue.total),page:section(data.review_queue.pagination,['offset','limit','total','has_more']),items:rows(data.review_queue.items,reviewRow)} : null,
      ready:scopedReady ? { items:rows(scopedReady.items,readyRow), page:section(scopedReady.pagination,['offset','limit','total','has_more']), pageCounts:section(scopedReady.summary,['total','ready','review','blocked','bulk_eligible']) } : null };
  }
  function buildDossier(caps, ref, d) {
    if(!globalAllowed(caps)) return {denied:true};
    if(!d || d.product_ref !== ref) return {denied:false,available:false};
    const m=d.media, v=d.variants;
    return {denied:false,available:true,productRef:ref,
      identity:section(d.identity,['title_fr','description_fr','content_source','locale','needs_review','customs_category','boutique_category_key','boutique_subcategory_key','taxonomy_active']),
      supplier:section(d.supplier,['name','reference','internal_source_label','source_contract_v2','source_kind','sourcing_decision']),
      availability:section(d.availability,['lifecycle_status','is_active','is_available','inventory_model','stock','stock_is_authoritative','weight_kg','has_variants']),
      editorial:section(d.editorial,['short_description','demonstration_url']),
      media:m ? {product_id:value(m.product_id),sourcing_linked:m.sourcing_linked===true,active:value(m.active_canonical),truncated:value(m.gallery_truncated),video:section(m.supplier_video,['media_id','url','poster_url','state','reviewed_at']),gallery:rows(m.gallery,x=>({ ...pick(x,['source_media_id','media_id','display_order','alt','role']), option_values:x.option_values??null, cover_eligible:m.visual_fr?.results?.some(r=>r.ready===true&&r.source_media_id===x.source_media_id)===true, url:typeof x.url==='string' && /^https:\/\//i.test(x.url)?x.url:null, review:section(x.review,['text_presence','source_transcription','french_translation','french_presentation','reviewed_at']) }))} : null,
      variants:v ? {inventoryModel:value(v.inventory_model),stockSemantics:value(v.stock_semantics),truncated:value(v.truncated),rows:rows(v.rows,x=>pick(x,['sku','supplier_sku','supplier_unit_ref','variant_type','variant_value','stock','is_active']))} : null,
      gate:section(d.catalogue_gate,['phase','technically_certified','reasons','note']), marketDataScope:value(d.market_data_scope), markets:rows(d.markets,x=>pick(x,['code','name','currency','commercial_exposure','exposure_decision_recorded','price_status','buyer_visible_according_to_market_thread'])) };
  }
  const buildQuality = (ref,d) => !d || d.product_ref !== ref ? null : ({...pick(d,['product_ref','frozen','reports','active_reports']), activeHold:section(d.active_hold,['reason','comment','frozen_at']), notes:rows(d.notes,x=>pick(x,['note','created_at'])),history:rows(d.hold_history,x=>pick(x,['reason','comment','frozen_at','released_at','release_comment']))});
  async function loadDossier(fetchJson,ref) {
    const caps=await fetchJson(CAPS);
    if(!globalAllowed(caps)) return {denied:true};
    if(typeof ref!=='string'||!ref.trim()) return {denied:false,available:false};
    try {
      const d=buildDossier(caps,ref,await fetchJson(GLOBAL+'?'+new URLSearchParams({dossier_product_ref:ref})));
      if(!d.available) return d;
      try { return {...d,quality:buildQuality(ref,await fetchJson(GLOBAL+'/products/'+encodeURIComponent(ref)+'/quality'))}; }
      catch(e) { if(e && [401,403,404].includes(e.status)) return {...d,quality:null}; throw e; }
    } catch(e) { if(e && [401,403].includes(e.status)) return {denied:true}; if(e && e.status===404) return {denied:false,available:false}; throw e; }
  }
  function buildRefinery(caps,data) {
    if(!globalAllowed(caps)) return {denied:true};
    const r=data&&data.refinery;
    if(!data||data.scope?.mode!=='refinery_preparation'||!r||r.scope!=='refinery_readonly_diagnostic') return {denied:false,available:false};
    return {denied:false,available:true,scope:'refinery',coverage:section(r.coverage,['in_approval_queue','unprepared_candidates','active_products','rejected_products','handoff_already_active','active_recheck']),
      unprepared:rows(r.unprepared,x=>({...pick(x,['product_ref','name','candidate_ref','supplier_name']),reason:section(x.reason,['code','label','detail'])})),unpreparedPage:section(r.unprepared_page,['total','limit','offset','has_previous','has_next']),
      recheck:rows(r.recheck,row),recheckPage:section(r.recheck_page,['total','limit','offset','has_previous','has_next']),
      approval:rows(data.approval,x=>({...pick(x,['product_ref','name','supplier_name','source_locale','needs_review','sourcing_decision','sourcing_reason']),certification:section(x.certification,['certified','reasons'])})),
      approvalPage:section(data.approval_page,['total','limit','offset','has_previous','has_next'])};
  }
  async function loadRefinery(fetchJson,filters={}) {
    const caps=await fetchJson(CAPS);
    if(!globalAllowed(caps)) return {denied:true};
    const params=new URLSearchParams({refinery_view:'1',include_readiness:'1'});
    for(const [key,max] of [['refinery_limit',50],['approval_limit',100]]) if(Number.isSafeInteger(filters[key])&&filters[key]>0) params.set(key,String(Math.min(max,filters[key])));
    for(const key of ['refinery_offset','refinery_recheck_offset','approval_offset']) if(Number.isSafeInteger(filters[key])&&filters[key]>=0) params.set(key,String(filters[key]));
    try {return buildRefinery(caps,await fetchJson(GLOBAL+'?'+params));}
    catch(e){if(e&&[401,403].includes(e.status))return {denied:true};throw e;}
  }
  async function loadMarketPayload(fetchJson, market, filters={}) {
    const caps = await fetchJson(CAPS);
    if(!scopes(caps).includes(market)) return {denied:true};
    try {
      const a = await fetchJson(MARKETS);
      if(!a || !Array.isArray(a.market_codes) || !a.market_codes.includes(market)) return {denied:true};
      const params=new URLSearchParams();
      if(Number.isSafeInteger(filters.page)&&filters.page>=1) params.set('price_page',String(Math.min(10000,filters.page)));
      if(typeof filters.search==='string'&&filters.search.trim()) params.set('price_search',filters.search.trim().slice(0,120));
      if(Number.isSafeInteger(filters.reviewPage)&&filters.reviewPage>=1) params.set('review_page',String(Math.min(10000,filters.reviewPage)));
      if(typeof filters.reviewSearch==='string'&&filters.reviewSearch.trim()) params.set('review_search',filters.reviewSearch.trim().slice(0,120));
      const data = await fetchJson(MARKET+encodeURIComponent(market)+'/catalog/exposure'+(params.size?'?'+params:''));
      return data?.market?.code===market ? data : {denied:true};
    } catch(e) { if(e && [401,403].includes(e.status)) return {denied:true}; throw e; }
  }
  async function loadMarket(fetchJson,market,filters={}) {
    const data=await loadMarketPayload(fetchJson,market,filters);
    return data?.denied?data:buildMarket(market,data);
  }
  async function verifyPrice(fetchJson,{market,row,amount,exposed}) {
    if(!row?.product_ref||!productId(row.product_id)||!Number.isFinite(amount)||amount<=0)return false;
    for(let page=1;page<=10;page++){
      const data=await loadMarketPayload(fetchJson,market,{page,search:row.product_ref});
      const q=data?.ready_to_sell;
      if(data?.denied||q?.market?.code!==market||q.market.currency!==data.market.currency||!Array.isArray(q.items))return false;
      const found=q.items.find(item=>item.product_ref===row.product_ref&&item.product_id===row.product_id);
      if(found)return found.local_price_active===true&&found.local_price_status==='LOCAL_ACTIVE'
        &&found.proposed_price?.currency===data.market.currency&&Number(found.proposed_price.amount)===amount
        &&found.exposure_enabled===exposed;
      if(q.pagination?.has_more!==true)return false;
    }
    return false;
  }
  const productId = value => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
  function decisionTarget(state, id, action) {
    if (!state?.available || state.scope !== 'market' || !state.canExpose || !productId(id)) return null;
    if (action === 'validate') return state.review?.items?.find(row => row.product_id === id) || null;
    if (action !== 'enable' && action !== 'disable') return null;
    return state.exposure?.find(row => row.product_id === id && !(action==='enable'&&row.quality_frozen===true) && (row.decision_recorded === false
      || row.commercial_exposure === (action === 'enable' ? 'DISABLED' : 'ENABLED'))) || null;
  }
  async function decide(fetchJson, requestJson, { market, id, action, filters }) {
    const current = await loadMarket(fetchJson, market, filters);
    if (!decisionTarget(current, id, action)) return { refused:true, current };
    const base = MARKET + encodeURIComponent(market) + '/catalog/';
    const expected = action === 'disable' ? 'DISABLED' : 'ENABLED';
    const target = encodeURIComponent(id);
    let feedback = '';
    try {
      if (action === 'validate') await requestJson(base + 'review/' + target + '/validate', 'POST', {});
      else await requestJson(base + 'exposure/' + target, 'PUT', { commercial_exposure: expected });
    } catch (error) {
      feedback = error.status >= 400 && error.status < 500 ? 'Action refusée. ' + error.message : 'Réponse de la décision indisponible.';
    }
    const refreshed = await loadMarket(fetchJson, market, filters);
    const confirmed = refreshed.exposure?.some(row => row.product_id === id
      && row.decision_recorded === true && row.commercial_exposure === expected) === true;
    return { confirmed, feedback, current:refreshed };
  }
  const api = {decisionTarget,decide,scopes,buildGlobal,loadGlobal,buildMarket,loadMarket,loadMarketPayload,verifyPrice,buildDossier,loadDossier,buildQuality,buildRefinery,loadRefinery,query};
  if(typeof module !== 'undefined' && module.exports) module.exports=api; else root.V43CatalogAdapter=api;
})(typeof window !== 'undefined' ? window : globalThis);
