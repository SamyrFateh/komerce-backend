/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const {classify,controlIdentity}=require('../../scripts/recette/local/v44-link-census');
test('safe census follows actual navigation but not writers or external links',()=>{
expect(classify({tag:'a',attrs:{href:'/admin/orders/KM-ABC'}})).toBe('NAVIGATION');
expect(classify({tag:'a',attrs:{href:'https://example.com'}})).toBe('EXTERNAL_NOT_VISITED');
expect(classify({tag:'a',attrs:{href:'/api/admin/delete'}})).toBe('SENSITIVE_OR_ACTION_LINK');
expect(classify({tag:'button',attrs:{'data-w':'transition'},label:'Confirmer'})).toBe('BUSINESS_ACTION_NOT_EXECUTED');
expect(classify({tag:'button',attrs:{'data-hub-task':'receipt'}})).toBe('NAVIGATION');
expect(classify({tag:'button',attrs:{},label:'Ouvrir le dossier'})).toBe('UNVERIFIED_CONTROL');
expect(controlIdentity({tag:'button',attrs:{'data-tab':'history','aria-pressed':'true'}})).toBe(controlIdentity({tag:'button',attrs:{'data-tab':'history','aria-pressed':'false'}}));
});
