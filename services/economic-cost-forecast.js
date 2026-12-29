/** @komerce-arch-lite
 * @role economic-cost-forecast
 * @domain economic-engine
 * @layer service
 * @owner economic-engine
 * @purpose Exact decimal forecast calculation for budget planning only.
 * @db-read none
 * @db-write none
 * @impact-areas economic-engine, finance
 */
'use strict';
// Exact decimal calculation. A forecast only informs planning, never actuals.
const SCALE=10000n;
function reject(){throw Object.assign(new Error('Hypothèses prévisionnelles invalides'),{code:'economic_forecast_invalid',status:400});}
function decimal(value){
  if(typeof value!=='string'||!/^(0|[1-9][0-9]{0,13})(\.[0-9]{1,4})?$/.test(value))reject();
  const [whole,fraction='']=value.split('.');
  return BigInt(whole)*SCALE+BigInt(fraction.padEnd(4,'0'));
}
function format(n,scale=4){
  const digits=n.toString().padStart(scale+1,'0');
  return scale?digits.slice(0,-scale)+'.'+digits.slice(-scale):digits;
}
function canonical(n){return format(n);}
function forecast(raw,post,currency,minorUnits){
  if(raw==null)return null;
  if(typeof raw!=='object'||Array.isArray(raw)||!Number.isInteger(minorUnits)||minorUnits<0||minorUnits>4)reject();
  const fixed=['FIXED','MIXED'].includes(post.economic_nature),variable=['VARIABLE','MIXED'].includes(post.economic_nature);
  if(!fixed&&!variable)reject();
  const share=decimal(raw.sharePercent);
  if(share>100n*SCALE||(post.allocation_perimeter==='DIRECT'&&share!==100n*SCALE))reject();
  const a={sharePercent:canonical(share)};
  // Common denominator: 12 months, decimal multiplications, percentages.
  const denominator=12n*SCALE*SCALE*100n;
  let numerator=0n;
  if(fixed){
    if(!['MONTH','QUARTER','YEAR'].includes(raw.frequency))reject();
    const months={MONTH:1n,QUARTER:3n,YEAR:12n}[raw.frequency];
    const rate=decimal(raw.fixedAmount);
    a.fixedAmount=canonical(rate);a.frequency=raw.frequency;
    numerator+=rate*12n/months*SCALE*100n;
  }
  if(variable){
    const rate=decimal(raw.variableRate);
    const basis=raw.variableBasis;
    if(!['AMOUNT','KG','UNIT','ORDER','PERCENT'].includes(basis))reject();
    const volume=basis==='AMOUNT'?SCALE:decimal(raw.volume);
    if(basis==='PERCENT'&&rate>100n*SCALE)reject();
    a.variableRate=canonical(rate);a.variableBasis=basis;a.volume=canonical(volume);
    numerator+=rate*volume*12n*(basis==='PERCENT'?1n:100n);
  }
  // numerator/denominator is in decimal currency units; apply the share once.
  const n=numerator*share*10n**BigInt(minorUnits),d=denominator*100n*SCALE;
  let units=n/d;
  const rem=n%d;
  if(rem*2n>d||(rem*2n===d&&units%2n===1n))units++;
  if(units>=10n**BigInt(14+minorUnits))reject();
  return {assumptions:a,amountNative:format(units,minorUnits),currency};
}
module.exports={forecast};
