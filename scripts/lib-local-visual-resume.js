/**
 * @komerce-arch
 * @role          visual-gate-resume-store
 * @domain        infrastructure
 * @layer         tooling
 * @criticality   low
 * @inputs        étapes éligibles du preflight, empreinte des entrées visuelles
 * @outputs       succès locaux expérimentaux dans <git-dir>/komerce-visual-resume-v1
 * @depends       none
 * @used-by       scripts/pr-preflight.js
 * @db-read       none
 * @db-write      none
 * @db-txn        none
 * @doctrine      AGENTS.md
 * @impact-areas  governance, developer-workflow
 * @version       2026-12
 */
'use strict';
// Local experimental evidence only; never an admission or certification proof.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
function createResume({dir, context, snapshot, eligible}) {
  const key = step => digest(JSON.stringify([context, step.file, step.argv]));
  const file = step => path.join(dir, key(step)+'.json');
  const input = step => eligible(step) ? snapshot() : null;
  return {
    lookup(step) {
      try {
        const before = input(step);
        if (!before) return false;
        const r = JSON.parse(fs.readFileSync(file(step), 'utf8'));
        return r.version === 1 && r.status === 'PASS' && r.key === key(step) && r.input === before;
      } catch { return false; }
    },
    begin(step) {
      if (!eligible(step)) return null;
      // Invalidate prior success before attempting a new execution.
      fs.rmSync(file(step), {force:true});
      return input(step);
    },
    pass(step, before) {
      if (!before || input(step) !== before) return;
      fs.mkdirSync(dir, {recursive:true});
      const target = file(step), tmp = target+'.'+crypto.randomUUID()+'.tmp';
      fs.writeFileSync(tmp, JSON.stringify({version:1,status:'PASS',key:key(step),input:before}), {flag:'wx'});
      fs.renameSync(tmp,target);
    }
  };
}
module.exports = {createResume,digest};
