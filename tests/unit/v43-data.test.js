/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';

const {build}=require('../../public/dashboards/v43/v43-data');

test('le profil Sourcing ouvre seulement les destinations émises par le serveur',()=>{
 expect(build({caps:{role:'sourcing',destinations:['sourcing'],markets:[]}}))
  .toMatchObject({role:'sourcing',page:'sourcing',destinations:['sourcing']});
 expect(build({caps:{role:'sourcing',destinations:[]}}).denied).toBe(true);
});
