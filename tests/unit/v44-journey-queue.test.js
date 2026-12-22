/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 */
'use strict';
const { journeyQueue } = require('../../public/dashboards/v44/bridge/logistics-presentation');
describe('V44 clickable dossier queue', () => {
  test('groups only server-projected references and marks the read dossier', () => {
    const html = journeyQueue([['INT-A','À traiter · INT-A',true],['INT-B','Suivi · INT-B',false]], 'INT-B');
    expect(html).toContain('À traiter · 1');
    expect(html).toContain('Suivi et consultation · 1');
    expect(html).toContain('data-v44-journey-ref="INT-B" aria-current="true"');
    expect(html).not.toContain('data-w=');
  });
  test('empty or missing read never creates a task; references are escaped', () => {
    expect(journeyQueue(null)).toBe('');
    expect(journeyQueue([])).toBe('');
    expect(journeyQueue([['<x>','"<x>"',true]],null)).toContain('data-v44-journey-ref="&lt;x&gt;"');
  });
});
