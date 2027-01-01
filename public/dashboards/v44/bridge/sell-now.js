/* « Mettre en vente » : enchaîne les gestes existants (valider, compter les pièces, fixer et activer le prix). Le serveur garde tous ses contrôles. */
(function(root){
 'use strict';
 const seg=encodeURIComponent,REASON='Prix fixé à la création de la fiche';
 /** Chaque étape garde ce qui est fait ; la première qui refuse dit pourquoi et la suite s'arrête là. */
 async function run({call,send,key,reviewUrl,localBase=null,priceBase,verdict},{ref,productId,name,description,category,subcategory,customs,relais,prices}){
  const out={stage:null,reason:null,sold:[],held:[]},stop=(stage,error)=>Object.assign(out,{stage,reason:error.message});
  try{
   const p=await call(reviewUrl+'/'+seg(ref)),duty=customs||p.customs?.value;
   await call(reviewUrl+'/'+seg(ref)+'/validate',{name,...(description||p.description?{description:description||p.description}:{}),category,subcategory,facts:(p.facts||[]).slice(0,3).map(f=>f.key),removed_photos:[],photos_without_text:true,
    ...(p.customs&&duty?{customs_category:duty}:{}),...(p.video?{video_decision:'APPROVED',video_url:p.video.url,video_confirmed:true}:{})});
  }catch(error){return stop('validate',error);}
  // Achat local : ce que la personne a déclaré avoir devient le stock du relais choisi.
  if(localBase)try{
   const {offers=[]}=await call(localBase+'/'+seg(productId)),pieces=offers.filter(o=>o.quantity_available>0).map(o=>({offer_id:o.id,quantity:o.quantity_available}));
   await send(localBase+'/'+seg(productId)+'/receive',{relais_id:relais,pieces},key);
  }catch(error){return stop('stock',error);}
  for(const x of prices){
   const at=priceBase+seg(x.market)+'/products/'+seg(ref)+'/local-price';
   try{
    const v=await call(at+'/price-preview',{amount:x.amount});
    if(!v.can_proceed){out.held.push({...x,reason:verdict(v).text});continue;}
    await call(at,{amount:x.amount,reason:REASON});await call(at+'/activate',{reason:REASON});out.sold.push(x);
   }catch(error){out.held.push({...x,reason:error.message});}
  }
  return out;
 }
 /** Ce que la personne lit à la fin : où c'est en vente, et ce qui reste à faire ailleurs. */
 function summary(name,out,money){
  if(out.stage==='validate')return name+' est enregistré, mais pas encore en vente : '+out.reason;
  if(out.stage==='stock')return name+' est validé, mais pas encore en vente. Comptez les pièces dans « Prix à fixer » : '+out.reason;
  const list=out.sold.map(x=>x.name+' ('+money(x.amount,x.currency)+')').join(', '),held=out.held.map(x=>x.name+' : '+x.reason).join(' ');
  return list?name+' est en vente : '+list+'.'+(held?' Reste à fixer le prix. '+held:''):name+' est validé, mais pas encore en vente. Reste à fixer le prix. '+held;
 }
 const api={run,summary};
 if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.V44SellNow=api;
})(typeof window!=='undefined'?window:globalThis);
