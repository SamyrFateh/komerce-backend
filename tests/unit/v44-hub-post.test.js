/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
const { classify, visibleLanes, horizontalTracks } = require('../../public/dashboards/v44/bridge/hub-post');
describe('Hub operational Kanban', () => {
  test('les écrans de tri sont des liens séparés ; la supervision n’est proposée qu’à la Direction', () => {
    const { mountScanSurfaces } = require('../../public/dashboards/v44/bridge/hub-post');
    const node = () => ({ dataset: {}, children: [], attrs: {}, append(...n) { this.children.push(...n); }, setAttribute(k, v) { this.attrs[k] = v; } });
    const app = { ownerDocument: { createElement: node } };
    const header = (found) => ({ ...node(), querySelector: () => found });
    const agent = header(null); mountScanSurfaces(app, agent, false);
    expect(agent.children[0].children.map((a) => [a.href, a.target])).toEqual([['/admin/hub-poste', '_blank'], ['/admin/hub-mural', '_blank']]);
    const direction = header(null); mountScanSurfaces(app, direction, true);
    expect(direction.children[0].children.map((a) => a.textContent)).toContain('Supervision du tri');
    const again = header({}); mountScanSurfaces(app, again, true); expect(again.children).toHaveLength(0);
  });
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

test('V44 dossier choice keeps an available task and falls back to the native next task',()=>{
  const {chooseTask}=require('../../public/dashboards/v44/bridge/hub-post');
  expect(chooseTask(['receipt','labels'],'receipt',null)).toBe('receipt');
  expect(chooseTask(['receipt','labels'],'receipt','labels')).toBe('labels');
  expect(chooseTask(['labels'],'receipt','receipt')).toBe('labels');
  expect(chooseTask([],'receipt',null)).toBeNull();
});
test('V44 dossier focus retains native panels and listeners rather than copying forms',()=>{
  const {mountDossier}=require('../../public/dashboards/v44/bridge/hub-post');
  const make=()=>({dataset:{},children:[],attrs:{},classList:{toggle(){}},setAttribute(k,v){this.attrs[k]=v},toggleAttribute(k,v){if(v)this.attrs[k]='';else delete this.attrs[k]},append(n){this.children.push(n)},addEventListener(k,fn){this[k]=fn}});
  const receipt=make(),labels=make(),board=make(),nav=make();board.textContent='Tableau';nav.querySelector=()=>board;
  let bar=null,remembered=null,blocked=false;nav.after=x=>bar=x;
  const app={dataset:{},ownerDocument:{createElement:make},querySelector:s=>({'.v22nav':nav,'.receipt-work':receipt,'[data-r1="labels"]':labels,'[data-v44-hub-dossier-tasks]':bar}[s]||null)};
  mountDossier(app,{key:'KM|PO-1',kind:'po',preferred:'receipt',remember:id=>remembered=id,busy:()=>blocked});
  expect(board.textContent).toBe('Kanban');
  expect(receipt.attrs['data-v44-hub-primary']).toBe('');
  expect(labels.attrs['data-v44-hub-task-hidden']).toBe('');
  expect(remembered).toBe('receipt');
  blocked=true;bar.children[1].children[1].click();expect(remembered).toBe('receipt');
  blocked=false;bar.children[1].children[1].click();
  expect(receipt.attrs['data-v44-hub-task-hidden']).toBe('');
  expect(labels.attrs['data-v44-hub-primary']).toBe('');
  expect(remembered).toBe('labels');
  const original=bar;
  mountDossier(app,{key:'KM|PO-1',kind:'po',preferred:'receipt'});
  expect(bar).toBe(original);
});

 test('Hub top-level read views survive refresh without inventing a dossier',()=>{
 const {keepView}=require('../../public/dashboards/v44/bridge/hub-post');
 for(const view of ['board','management','exceptions','archive'])expect(keepView(view,[])).toBe(true);
 expect(keepView('PO-1',['PO-1'])).toBe(true);
 expect(keepView('PO-1',[])).toBe(false);
 });
