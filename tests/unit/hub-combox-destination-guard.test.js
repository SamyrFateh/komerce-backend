'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const {checkBoxDestination}=require('../../services/hub-combox-destination-guard');
const allocation={market_id:'KM',destination_ref:'relais:A'};
const check=async(rows,incoming=allocation)=>{
  const db={query:jest.fn(async()=>({rows}))};
  const result=await checkBoxDestination(db,'box-1',incoming);
  expect(db.query).toHaveBeenCalledTimes(1);
  expect(db.query).toHaveBeenCalledWith(expect.stringContaining('p.removed_at IS NULL'),['box-1']);
  return result;
};
test('COMBOX empty or same relay is accepted even across distinct orders',async()=>{
  expect(await check([])).toBeNull();
  expect(await check([{...allocation,order_id:'one'},{...allocation,order_id:'two'}])).toBeNull();
});
test('market mismatch takes precedence over relay mismatch',async()=>{
  expect(await check([{market_id:'CM',destination_ref:'relais:B'}])).toEqual({code:'HUB_BOX_MARKET_MISMATCH'});
});
test('different or unknown relay fails closed',async()=>{
  for(const rows of [[{market_id:'KM',destination_ref:'relais:B'}],[{market_id:'KM',destination_ref:null}]]){
    expect(await check(rows)).toMatchObject({code:'HUB_BOX_RELAY_MISMATCH'});
  }
  expect(await check([],{market_id:'KM',destination_ref:null})).toMatchObject({code:'HUB_BOX_RELAY_MISMATCH'});
});

describe('V42 (C8) : compatibilité de rail de transport', () => {
  const {checkBoxRail}=require('../../services/hub-combox-destination-guard');
  const rail=async(incomingRail,presentRails)=>{
    const db={query:jest.fn(async(sql)=>/FROM order_items WHERE id/.test(sql)?{rows:[{rail:incomingRail}]}:{rows:presentRails.map(r=>({rail:r}))})};
    return checkBoxRail(db,'box-1',{order_item_id:'item-1'});
  };
  test('positif : KOMBOX vide ou même rail, plusieurs PO sans importer',async()=>{
    expect(await rail('SEA_STANDARD',[])).toBeNull();
    expect(await rail('SEA_STANDARD',['SEA_STANDARD'])).toBeNull();
    expect(await rail(null,[null])).toBeNull();
    // NULL = rail par défaut du registre (SEA_STANDARD) : compatible avec un article explicitement SEA, refusé face à AIR
    expect(await rail(null,['SEA_STANDARD'])).toBeNull();
    expect(await rail('SEA_STANDARD',[null])).toBeNull();
  });
  test('négatif : rail différent, ou rail explicite face à une absence de choix',async()=>{
    expect(await rail('AIR_EXPRESS',['SEA_STANDARD'])).toMatchObject({code:'HUB_BOX_RAIL_MISMATCH'});
    expect(await rail('AIR_EXPRESS',[null])).toMatchObject({code:'HUB_BOX_RAIL_MISMATCH'});
    expect(await rail(null,['AIR_EXPRESS'])).toMatchObject({code:'HUB_BOX_RAIL_MISMATCH'});
  });
  test('checkBoxDestination applique le rail après marché et relais',async()=>{
    const db={query:jest.fn(async(sql)=>/FROM order_items WHERE id/.test(sql)?{rows:[{rail:'AIR_EXPRESS'}]}
      :/requested_transport_rail/.test(sql)?{rows:[{rail:'SEA_STANDARD'}]}:{rows:[{market_id:'KM',destination_ref:'relais:A'}]})};
    expect(await checkBoxDestination(db,'box-1',{market_id:'KM',destination_ref:'relais:A',order_item_id:'item-1'})).toMatchObject({code:'HUB_BOX_RAIL_MISMATCH'});
  });
});

test('packing projection shares the guard rail resolver and preserves existing explicit legacy rail', () => {
  const {effectiveRail}=require('../../services/hub-combox-destination-guard');
  expect(effectiveRail(null)).toBe('SEA_STANDARD');
  expect(effectiveRail('SEA_STANDARD')).toBe('SEA_STANDARD');
  expect(effectiveRail('AIR_EXPRESS')).toBe('AIR_EXPRESS');
});
