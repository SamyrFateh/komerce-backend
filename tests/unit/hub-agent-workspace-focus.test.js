/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('fs');
const path=require('path');
const css=fs.readFileSync(path.join(__dirname,'../../public/dashboards/canonical/css/hub-agent-workspace-focus.css'),'utf8');
test('le poste agent libère la largeur sans conserver la réserve du menu',()=>{
 expect(css).toMatch(/body\.kmc-shell-v4\.kmc-hub-agent-focus\{--kmc-shell-sidebar-width:0px;padding-left:0;\}/);
 expect(css).toContain('#canonical-admin-root.kmc-hub-app{box-sizing:border-box;width:100%;max-width:none;margin:0;}');
});
