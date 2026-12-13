const { classify, visibleLanes, horizontalTracks } = require('../../public/dashboards/v44/bridge/hub-post');
describe('Hub operational Kanban', () => {
  test.each([
    ['Commandes clients', 'Commandes à préparer', false],
    ['Achats', 'Achats', false],
    ['Réception Hub', 'Réception & contrôle', false],
    ['Emballage', 'KomBox', false],
    ['Expédition', 'Expéditions', false],
    ['Réception Relais', 'Suivi aval · relais', true],
    ['Réceptions attendues', 'Réceptions attendues', false],
    ['Autre', 'Autre', false],
  ])('projects %s without inventing a business state', (title, label, downstream) => {
    expect(classify(title)).toEqual({ label, downstream });
  });
});

test('Hub mock metric filter selects only an actual operational lane and never leaks downstream', () => {
  const rows = [{title:'Achats',downstream:false},{title:'Réception Hub',downstream:false},{title:'Réception Relais',downstream:true}];
  expect(visibleLanes(rows,'work','Achats')).toEqual([rows[0]]);
  expect(visibleLanes(rows,'work','Réception Relais')).toEqual(rows.slice(0,2));
  expect(visibleLanes(rows,'work','absent')).toEqual(rows.slice(0,2));
  expect(visibleLanes(rows,'follow',null)).toEqual([rows[2]]);
});

test('all visible stages occupy separate horizontal tracks, including operations',()=>{
  expect(horizontalTracks(5)).toBe('repeat(5, minmax(165px, 1fr))');
  expect(horizontalTracks(1)).toBe('repeat(1, minmax(165px, 1fr))');
  expect(horizontalTracks(0)).toBe('');
  expect(visibleLanes([{title:'Achats',downstream:false},{title:'Réception Hub',downstream:false}],'operations',null)).toHaveLength(2);
});
