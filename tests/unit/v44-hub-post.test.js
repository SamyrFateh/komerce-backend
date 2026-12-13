const { classify, visibleLanes, horizontalTracks } = require('../../public/dashboards/v44/bridge/hub-post');
describe('Hub operational Kanban', () => {
  const titles = ['Commandes clients', 'Achats', 'Réception Hub', 'Emballage', 'Expédition', 'Réception Relais'];
  const rows = titles.map(title => ({ title, ...classify(title) }));
  test.each([...titles, 'Réception relais', 'Réceptions attendues', 'Autre'])('keeps native label %s and identifies downstream only', title => {
    expect(classify(title)).toEqual({ label: title, downstream: /^réception relais$/i.test(title) });
  });
  test('default overview retains all six canonical stages in native order', () => {
    expect(visibleLanes(rows, 'work', null)).toEqual(rows);
    expect(horizontalTracks(visibleLanes(rows, 'work', null).length)).toBe('repeat(6, minmax(165px, 1fr))');
  });
  test('operations hides only downstream; follow is an optional read-only navigation filter', () => {
    expect(visibleLanes(rows, 'operations', null)).toEqual(rows.slice(0, 5));
    expect(visibleLanes(rows, 'follow', null)).toEqual(rows.slice(5));
    expect(horizontalTracks(5)).toBe('repeat(5, minmax(165px, 1fr))');
  });
  test('lane filtering and reset use native lane IDs and do not cross view scope', () => {
    expect(visibleLanes(rows, 'work', 'Réception Relais')).toEqual(rows.slice(5));
    expect(visibleLanes(rows, 'work', 'Achats')).toEqual([rows[1]]);
    expect(visibleLanes(rows, 'work', null)).toEqual(rows);
    expect(visibleLanes(rows, 'operations', 'Réception Relais')).toEqual(rows.slice(0, 5));
    expect(visibleLanes(rows, 'work', 'absent')).toEqual(rows);
    expect(horizontalTracks(1)).toBe('repeat(1, minmax(165px, 1fr))');
    expect(horizontalTracks(0)).toBe('');
  });
  test('preserves partial native boards without creating missing stages', () => {
    const partial = [{ title: 'Réceptions attendues', ...classify('Réceptions attendues') }];
    expect(visibleLanes(partial, 'work', null)).toEqual(partial);
    expect(visibleLanes(partial, 'follow', null)).toEqual([]);
  });
});
