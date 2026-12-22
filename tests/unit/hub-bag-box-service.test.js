'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
jest.mock('../../db',()=>({query:jest.fn(),withTransaction:jest.fn()}));
const s=require('../../services/hub-bag-box-service');
const id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
test('relay lookup refuses absent scoped bag without loading contents',async()=>{const q={query:jest.fn().mockResolvedValue({rows:[]})};await expect(s.getBagAtRelay({bagReference:'BAG',shipmentReference:'EXP',expectedMarketId:id,relaisId:id},q)).rejects.toMatchObject({status:404,code:'RELAY_BAG_NOT_FOUND'});expect(q.query).toHaveBeenCalledTimes(1);expect(q.query.mock.calls[0][1]).toEqual(['BAG','EXP',id,id]);});
