/* Promo datée dans la fiche d'un produit en vente : un prix, deux dates. Le prix normal revient seul. */
(function(root){
 'use strict';
 const day=value=>new Date(value).toLocaleDateString('fr-FR',{day:'numeric',month:'long'});
 async function mount(slot,{el,btn,call,say,money,amountOf,url,switchUrl}){
  const draw=data=>{
   slot.replaceChildren();
   if(!data.enabled&&!data.can_switch)return;
   const box=el('details',null,slot);box.open=!!data.promotion;el('summary',data.promotion?'Promo en cours ou prévue':'Promo datée',box);
   let busy=false;const run=async work=>{if(busy)return;busy=true;try{draw(await work());}catch(error){say(error.message,true);}finally{busy=false;}};
   if(data.enabled&&data.promotion){const p=data.promotion;
    el('p',money(p.amount,p.currency)+' au lieu de '+money(data.current_price,data.currency)+' · '+(p.state==='planned'?'du '+day(p.starts_at)+' au ':'jusqu’au ')+day(p.ends_at),box,'tv-note');
    btn(['Arrêter la promo','promo.arreter'],box,()=>run(async()=>{const next=await call(url+'/cancel',{});say('Promo arrêtée : le prix normal est revenu.');return next;}),'is-danger');}
   else if(data.enabled){
    const field=(text,type)=>{const label=el('label',text,box),input=el('input',null,label);if(type)input.type=type;return input;};
    const price=field('Prix en promo en '+data.currency),from=field('Début','date'),to=field('Fin incluse','date');price.inputMode='decimal';
    const today=new Date().toLocaleDateString('fr-CA');from.value=today;from.min=today;to.min=today;let warned=null;
    btn(['Lancer la promo','promo.lancer'],box,()=>run(async()=>{
     const amount=amountOf(price.value);if(!amount||!to.value)throw Error('Indiquez le prix en promo et la date de fin.');
     const key=amount+'|'+from.value+'|'+to.value;
     try{const next=await call(url,{amount,starts_at:from.value===today?null:new Date(from.value+'T00:00:00').toISOString(),ends_at:new Date(to.value+'T23:59:59').toISOString(),acknowledged_risk:warned===key});say('Promo enregistrée.');return next;}
     catch(error){if(/Confirmez/.test(error.message))warned=key;throw error;}
    }),'is-primary');}
   if(data.can_switch)btn([data.enabled?'Désactiver les promos pour ce pays':'Activer les promos pour ce pays','promo.interrupteur'],box,()=>run(async()=>{await call(switchUrl,{enabled:!data.enabled},'PUT');return call(url);}));
  };
  draw(await call(url));
 }
 root.V44Promo={mount};
})(typeof window!=='undefined'?window:globalThis);
