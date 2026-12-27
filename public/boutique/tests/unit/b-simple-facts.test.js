/**
 * @test-kind unit
 * @test-runner jest
 * @test-requires none
 * @brief Fiche simple : trois dessins au plus, écoute au doigt, fiche habituelle inchangée sans dessin.
 */
import { renderSimpleFacts, drawnFacts } from '../../js/b-simple-facts.js';

const fact = (key, label) => ({ key, label, icon: 'M0 0h1' });
const detail = (highlights) => ({ product: { name: 'Lampe solaire' }, content: { highlights } });

afterEach(() => { delete window.speechSynthesis; delete window.SpeechSynthesisUtterance; });

test('sans dessin, rien n’est ajouté', () => {
  expect(renderSimpleFacts(detail([{ key: 'h1', label: 'Point fort' }]))).toBeNull();
  expect(renderSimpleFacts({})).toBeNull();
});

test('trois dessins au plus, pas de bouton si le téléphone ne sait pas lire', () => {
  const node = renderSimpleFacts(detail([fact('sun', 'Marche au soleil'), fact('water', 'Résiste à l’eau'), fact('garden', 'Pour le jardin'), fact('gift', 'À offrir')]));
  expect([...node.querySelectorAll('.k-simple-fact span')].map((n) => n.textContent)).toEqual(['Marche au soleil', 'Résiste à l’eau', 'Pour le jardin']);
  expect(node.querySelector('button')).toBeNull();
});

test('le bouton lit le nom et les dessins ; un second appui arrête', () => {
  const synth = { speaking: false, speak: jest.fn(), cancel: jest.fn() };
  window.speechSynthesis = synth;
  window.SpeechSynthesisUtterance = function Utterance(text) { this.text = text; };
  const node = renderSimpleFacts(detail([fact('sun', 'Marche au soleil')]));
  node.querySelector('button').click();
  expect(synth.speak.mock.calls[0][0]).toMatchObject({ text: 'Lampe solaire. Marche au soleil', lang: 'fr-FR' });
  synth.speaking = true;
  node.querySelector('button').click();
  expect(synth.speak).toHaveBeenCalledTimes(1);
  expect(drawnFacts(detail([fact('sun', '')]))).toEqual([]);
});
