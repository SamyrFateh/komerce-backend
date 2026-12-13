const { compose } = require('../../public/dashboards/v44/bridge/post-navigation');
const { destinationsFor } = require('../../services/session-capabilities-service');

describe('V44 functional workspaces', () => {
  test.each([
    ['agent_hub', ['hub', 'docs', 'action'], 'hub', 'Kanban Hub'],
    ['agent_transitaire', ['shipping', 'docs', 'action'], 'shipping', 'Poste transitaire'],
    ['agent_relais', ['hub', 'relay', 'cash', 'docs', 'action'], 'relay', 'Comptoir Relais'],
    ['finance', ['hub', 'cash', 'docs'], 'cash', 'Poste finance'],
    ['sourcing', ['hub', 'sourcing', 'docs'], 'sourcing', 'Poste sourcing'],
  ])('%s lands in its own actual workspace', (role, keys, home, label) => {
    const model = compose(role, keys);
    expect(model.home).toBe(home);
    expect(model.labels[home]).toBe(label);
    expect(model.groups[0].label).toBe('Mon poste');
    expect(model.groups[0].keys).toContain(home);
    expect(model.groups.flatMap(group => group.keys).sort()).toEqual([...keys].sort());
  });
  test('relay combines only server-issued relay and cash; hub remains a consultation', () => {
    const model = compose('agent_relais', ['hub', 'relay', 'cash', 'docs']);
    expect(model.groups[0].keys).toEqual(['relay', 'cash']);
    expect(model.labels.hub).toBe('Suivi Hub (lecture)');
    expect(compose('agent_relais', ['hub', 'relay', 'docs']).groups[0].keys).toEqual(['relay']);
  });
  test('missing finance or sourcing grant does not imply operational access', () => {
    for (const role of ['finance', 'sourcing', 'support']) {
      const model = compose(role, ['hub', 'docs']);
      expect(model.home).toBe('docs');
      expect(model.groups.some(group => group.label === 'Mon poste')).toBe(false);
      expect(model.groups.some(group => group.label === 'Mes exceptions')).toBe(false);
    }
  });
  test.each(['admin', 'market_operator'])('preserve supervision for %s', role => {
    expect(compose(role, ['hub', 'pilot', 'docs'])).toBeNull();
  });
  test.each(['agent_hub', 'agent_relais', 'agent_transitaire', 'finance', 'sourcing', 'support'])(
    '%s never grants, duplicates or drops an authorized destination',
    role => {
      const keys = destinationsFor({ role, markets: [], sourcingWrite: true, financePosting: true });
      const model = compose(role, [...keys, ...keys]);
      expect(model.groups.flatMap(group => group.keys).sort()).toEqual([...new Set(keys)].sort());
      expect(keys).toContain(model.home);
    }
  );
});
