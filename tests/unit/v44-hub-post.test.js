const { classify } = require('../../public/dashboards/v44/bridge/hub-post');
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
