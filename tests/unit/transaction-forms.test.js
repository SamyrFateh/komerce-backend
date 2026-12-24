/** @test-kind unit @test-runner jest @test-requires none */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../../public');
const css=fs.readFileSync(path.join(root,'dashboards/v44/bridge/transaction-forms.css'),'utf8');
test('universal light shell',()=>{expect(css).toContain('body.v44-post-shell:has(> #nav > [data-v44-post-sidebar])');expect(css).not.toContain('data-v44-sidebar-role');expect(css).toContain('--v44-market-canvas:var(--kmc-canon-bg,#f8fbff)');expect(css).toContain('--v44-market-card:var(--kmc-canon-card,#fff)');});
test('official logo',()=>{expect(css).toContain('/images/Logo_Komerce.png');expect(fs.existsSync(path.join(root,'images/Logo_Komerce.png'))).toBe(true);});
test('responsive control sizes',()=>{expect(css).toMatch(/details\[data-v44-direction-group\]>summary\s*\{[^}]*min-height:40px/);expect(css).toContain(':is(button,a,summary){min-height:44px!important}');});
test('no duplicate native mobile sidebar',()=>{expect(css).toContain('body.v44-post-shell.km-mobile-m1 > #nav > [data-v44-post-sidebar]{display:none!important}');});

test('V44 light sidebar final polish',()=>{expect(css).toContain('[data-v44-post-sidebar]{background:#fff;border-right:1px solid #dfe7f2');expect(css).toContain('a[data-v44-order360]{background:#fff0e5;color:#9a3412');expect(css).toContain('div.v44-post-sidebar-title{font-weight:700;color:#102143;}');});
