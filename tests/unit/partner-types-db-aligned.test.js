'use strict';
/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
// RM5712 t2-1 : les types de partenaire proposés par l'écran V44 doivent être acceptés par le validateur ET par la contrainte DB.
const fs = require('fs');
const path = require('path');
const { admin } = require('../../validators');
const root = path.join(__dirname, '../..');
const dbTypes = /chk_partners_partner_type[\s\S]{0,200}?ARRAY\[([^\]]+)\]/.exec(fs.readFileSync(path.join(root, 'docs/db/railway-live-schema.sql'), 'utf8'))[1].match(/'([a-z_0-9]+)'/g).map(x => x.replace(/'/g, ''));
const ui = require('../../scripts/v43-front/partners-actions.js');

describe('RM5712 t2-1 partenaire : types et île', () => {
  test('chaque type de la contrainte DB est accepté par le validateur de création', () => {
    const schema = admin.createPartner.body;
    expect(schema).toBeTruthy();
    for (const t of dbTypes) expect(schema.validate({ name: 'X', partner_type: t }).error).toBeUndefined();
  });
  test('l\'écran V44 ne propose que des types valides en base', () => {
    const src = fs.readFileSync(path.join(root, 'scripts/v43-front/partners-actions.js'), 'utf8');
    const ids = [...(/const TYPES = (\[\[[\s\S]*?\]\]);/.exec(src)[1]).matchAll(/\['([a-z_0-9]+)'/g)].map(m => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(dbTypes).toContain(id);
    expect(typeof ui.mount).toBe('function');
  });
  test('la création sans île est possible (migration 471 : colonne nullable, sans défaut géographique)', () => {
    const sql = fs.readFileSync(path.join(root, 'migrations/471_partners_island_nullable.sql'), 'utf8');
    expect(sql).toMatch(/ALTER COLUMN island DROP NOT NULL/);
    expect(sql).toMatch(/ALTER COLUMN island DROP DEFAULT/);
  });
});

test('manual sourcing supplier type is added by migration 500 and accepted by the audit',()=>{
 const sql=fs.readFileSync(path.join(root,'migrations/500_partners_allow_manual_sourcing.sql'),'utf8');
 const types=[...sql.matchAll(/'([a-z_0-9]+)'/g)].map(m=>m[1]);
 expect(types).toEqual(['relais_simple','relais_showroom','partenaire_avance','atelier_couture','artisan_retouche','franchise_s5','sourcing']);
 for(const t of dbTypes)expect(types).toContain(t);
 expect(admin.createPartner.body.validate({name:'RECETTE-V44',partner_type:'sourcing',country_code:'KM'}).error).toBeUndefined();
 expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|INSERT)\s+(?:INTO\s+|FROM\s+)?(?:public\.)?partners\b/i);
 const audit=fs.readFileSync(path.join(root,'scripts/audit-sourcing.js'),'utf8');
 expect(audit).toContain("'atelier_couture', 'artisan_retouche', 'franchise_s5', 'sourcing'");
});
