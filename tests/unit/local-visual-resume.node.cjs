const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createResume} = require('../../scripts/lib-local-visual-resume');
test('direct PASS only, invalidation, corruption, context and command isolation', () => {
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gov-resume-'));
 try {
  let input='a'; const step={file:'node',argv:['css']};
  const make=context=>createResume({dir,context,snapshot:()=>input,eligible:s=>s.argv[0]==='css'});
  const r=make('sha1'); assert.equal(r.lookup(step),false);
  r.pass(step,r.begin(step)); assert.equal(r.lookup(step),true);
  assert.equal(make('sha2').lookup(step),false);
  input='b'; assert.equal(r.lookup(step),false);
  const before=r.begin(step); input='c'; r.pass(step,before); assert.equal(r.lookup(step),false);
  r.pass(step,r.begin(step)); assert.equal(r.lookup(step),true);
  r.begin(step); assert.equal(r.lookup(step),false);
  r.pass(step,r.begin(step)); fs.writeFileSync(path.join(dir,fs.readdirSync(dir)[0]),'{'); assert.equal(r.lookup(step),false);
  assert.equal(r.lookup({file:'node',argv:['other']}),false);
  input=null; assert.equal(r.lookup(step),false);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
