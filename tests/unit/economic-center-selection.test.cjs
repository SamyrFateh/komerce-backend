const test=require('node:test');
const assert=require('node:assert/strict');
const {selectedCenterPost}=require('../../public/dashboards/canonical/js/pricing-economic-cockpit.js');
test('un geste exige le poste choisi dans le centre et la famille courants',()=>{
 const posts=[{id:'p1',center_id:'c1',family_id:'f1'},{id:'p2',center_id:'c2',family_id:'f2'}];
 assert.equal(selectedCenterPost(posts,{centerId:'c1',familyId:'f1',postId:null}),null);
 assert.equal(selectedCenterPost(posts,{centerId:'c1',familyId:'f1',postId:'p2'}),null);
 assert.equal(selectedCenterPost(posts,{centerId:'c1',familyId:'f1',postId:'p1'}),posts[0]);
});
