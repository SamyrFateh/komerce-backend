/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const source=fs.readFileSync(path.resolve(__dirname,'../../public/dashboards/v44/bridge/mobile.js'),'utf8');
test('mobile semantic disclosure',()=>{expect(source).toMatch(/const station=document\.createElement\('details'\);[^\n]*station\.open=true/);expect(source).toMatch(/const caption=document\.createElement\('summary'\);[^\n]*station\.append\(caption\)/);});
test('native callback and disabled state preserved',()=>{expect(source).toContain('button(entry.page,entry.label,null,()=>openPrimary(entry.id),entry.active)');expect(source).toContain('control.dataset.v44MobileEntry=entry.id;control.disabled=entry.disabled;station.append(control)');});
