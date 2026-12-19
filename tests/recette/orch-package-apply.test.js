'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const pk=require('../../scripts/recette/local/orchestrator/package-apply.cjs');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'pk-'));
const put=(d,rel,txt)=>{const f=path.join(d,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,txt);};
function fixture(){
  const wt=tmp(),pl=tmp(),bk=path.join(tmp(),'bk');
  put(wt,'a/old.txt','v1\n');put(pl,'a/old.txt','v2\n');put(pl,'a/new.txt','n\n');
  const h=t=>pk.normHash(Buffer.from(t));
  const pre={files:{'a/old.txt':{pre:h('v1\n'),post:h('v2\n')},'a/new.txt':{pre:null,post:h('n\n')}}};
  return {wt,pl,bk,pre,h};
}
test('B-lanceur application idempotente : 1er passage applique, 2e = rien a faire', () => {
  const f=fixture();
  assert.deepEqual(pk.plan({worktree:f.wt,payload:f.pl,pre:f.pre}).toApply,2);
  const r=pk.apply({worktree:f.wt,payload:f.pl,pre:f.pre,backupDir:f.bk});assert.equal(r.applied.length,2);
  assert.equal(fs.readFileSync(path.join(f.wt,'a/old.txt'),'utf8'),'v2\n');
  const r2=pk.apply({worktree:f.wt,payload:f.pl,pre:f.pre,backupDir:f.bk+'2'});assert.deepEqual(r2.applied,[]);assert.equal(r2.skipped.length,2);
});
test('B-lanceur refus de derive : fichier local modifie => aucune ecriture', () => {
  const f=fixture();put(f.wt,'a/old.txt','local edit\n');
  assert.throws(()=>pk.apply({worktree:f.wt,payload:f.pl,pre:f.pre,backupDir:f.bk}),{code:'PACKAGE_SOURCE_DRIFT'});
  assert.equal(fs.readFileSync(path.join(f.wt,'a/old.txt'),'utf8'),'local edit\n');assert.ok(!fs.existsSync(path.join(f.wt,'a/new.txt')));
});
test('B-lanceur indifferent a CRLF/LF', () => {
  const f=fixture();put(f.wt,'a/old.txt','v1\r\n');
  assert.equal(pk.plan({worktree:f.wt,payload:f.pl,pre:f.pre}).drift.length,0);
});
test('B-lanceur sauvegarde + rollback ; fichier cree modifie ensuite n\'est pas supprime', () => {
  const f=fixture();pk.apply({worktree:f.wt,payload:f.pl,pre:f.pre,backupDir:f.bk});
  put(f.wt,'a/new.txt','edited by user\n');
  const r=pk.rollback({worktree:f.wt,backupDir:f.bk});
  assert.equal(fs.readFileSync(path.join(f.wt,'a/old.txt'),'utf8'),'v1\n');assert.deepEqual(r.kept,['a/new.txt']);
});
test('B-lanceur payload corrompu ou chemin dangereux refuses', () => {
  const f=fixture();put(f.pl,'a/old.txt','tampered\n');
  assert.throws(()=>pk.plan({worktree:f.wt,payload:f.pl,pre:f.pre}),{code:'PACKAGE_PAYLOAD_HASH_MISMATCH'});
  assert.throws(()=>pk.plan({worktree:f.wt,payload:f.pl,pre:{files:{'../x':{pre:null,post:'0'}}}}),{code:'PACKAGE_PATH_UNSAFE'});
});
