'use strict';
/** @test-kind unit @test-runner jest @test-requires none */
const mockRequests = { authority: jest.fn(), find: jest.fn(), read: jest.fn() };
const mockAppend = jest.fn();
const mockSuppliers = jest.fn();
jest.mock('../../services/market-delegation-client-request-service', () => mockRequests);
jest.mock('../../services/conversation-service', () => ({ append: mockAppend }));
jest.mock('../../services/supplier-registry-service', () => ({ listSuppliers: mockSuppliers }));
const desk = require('../../services/client-request-treatment-service');

const SUPPLIER = { supplier_id: 's1', name: 'Pièces du port', is_active: true, system: false, acquisition: 'MANUAL', contact_phone: '+2691', contact_email: null };
const OFFER = { outcome: 'confirmed', item_label: ' Alternateur ', cost_amount: '65,5', cost_currency: 'USD', weight_kg: '4.2', delay_days: '15', valid_days: '7', safety_critical: 'yes' };
const input = { actor: { role: 'market_operator' }, market: 'CM', ref: 'D-1' };
let row, q, consultation;
beforeEach(() => {
  jest.clearAllMocks();
  row = { id: 'r1', status: 'new', qualification: 'sufficient', handling: 'supplier' };
  consultation = { id: 'c1', outcome: null };
  mockRequests.authority.mockResolvedValue({ userId: 'u1', marketId: 7 });
  mockRequests.find.mockImplementation(async () => row);
  mockRequests.read.mockResolvedValue({ request: { reference: 'D-1' }, messages: [] });
  mockAppend.mockResolvedValue({ id: 'm1' });
  mockSuppliers.mockResolvedValue([SUPPLIER, { ...SUPPLIER, supplier_id: 's2', is_active: false }, { ...SUPPLIER, supplier_id: 's3', system: true }, { ...SUPPLIER, supplier_id: 's4', acquisition: 'API' }]);
  q = { query: jest.fn(async sql => ({ rows: /^\s*SELECT/.test(sql) ? (consultation ? [consultation] : []) : /RETURNING/.test(sql) ? [{ id: 'c9' }] : [] })) };
});
const call = part => q.query.mock.calls.find(([sql]) => sql.includes(part));
const refuse = (work, code) => expect(work).rejects.toMatchObject({ code });

test('fournisseurs : ceux du marché pour un responsable, tout le registre pour la Direction', async () => {
  expect(await desk.suppliers(q, input)).toEqual([{ id: 's1', name: 'Pièces du port', phone: '+2691', email: null }]);
  expect(mockSuppliers).toHaveBeenLastCalledWith(q, { marketId: 7 });
  await desk.suppliers(q, { ...input, actor: { role: 'admin' } });
  expect(mockSuppliers).toHaveBeenLastCalledWith(q, {});
});

test('qualifier : choix contrôlé, demande clôturée refusée, aucun doublon', async () => {
  await refuse(desk.qualify(q, { ...input, value: 'autre' }), 'CLIENT_REQUEST_QUALIFICATION_INVALID');
  await desk.qualify(q, { ...input, value: 'sufficient' });
  expect(mockAppend).not.toHaveBeenCalled();
  await desk.qualify(q, { ...input, value: 'more' });
  expect(mockAppend).toHaveBeenCalledWith(q, expect.objectContaining({ visibility: 'internal', eventType: 'qualified' }));
  expect(call('UPDATE client_requests')[1]).toEqual(['r1', 'more', 'supplier']);
  row.status = 'closed';
  await refuse(desk.qualify(q, { ...input, value: 'sufficient' }), 'CLIENT_REQUEST_CLOSED');
});

test('traiter directement : noté une seule fois', async () => {
  await desk.take(q, input);
  expect(call('UPDATE client_requests')[1]).toEqual(['r1', 'sufficient', 'manual']);
  row.handling = 'manual';
  await desk.take(q, input);
  expect(mockAppend).toHaveBeenCalledTimes(1);
});

test('transmettre : éléments suffisants, canal connu et fournisseur du marché exigés', async () => {
  const send = { ...input, supplierId: 's1', channel: 'whatsapp', text: ' Bonjour ' };
  await refuse(desk.forward(q, { ...send, channel: 'fax' }), 'CLIENT_REQUEST_CHANNEL_INVALID');
  await refuse(desk.forward(q, { ...send, supplierId: 's2' }), 'CLIENT_REQUEST_SUPPLIER_INVALID');
  await desk.forward(q, send);
  expect(call('INSERT INTO client_request_consultations')[1]).toEqual(['r1', 's1', 'whatsapp', 'u1']);
  expect(mockAppend.mock.calls[0][1].body).toBe('Transmis à Pièces du port · WhatsApp\nBonjour');
  row.qualification = 'more';
  await refuse(desk.forward(q, send), 'CLIENT_REQUEST_NOT_QUALIFIED');
});

test.each([
  [{ item_label: '' }, 'CLIENT_REQUEST_REPLY_INVALID'], [{ cost_currency: 'XXX' }, 'CLIENT_REQUEST_REPLY_INVALID'],
  [{ cost_amount: '0' }, 'CLIENT_REQUEST_REPLY_INVALID'], [{ delay_days: '1.5' }, 'CLIENT_REQUEST_REPLY_INVALID'],
  [{ safety_critical: '' }, 'CLIENT_REQUEST_SAFETY_REQUIRED'], [{ outcome: 'oui' }, 'CLIENT_REQUEST_REPLY_INVALID'],
  [{ outcome: 'unavailable' }, 'CLIENT_REQUEST_REPLY_NOTE_REQUIRED'],
])('réponse incomplète refusée sans rien écrire : %j', async (change, code) => {
  await refuse(desk.reply(q, { ...input, body: { ...OFFER, ...change }, files: [{}] }), code);
  expect(mockAppend).not.toHaveBeenCalled();
});

test('réponse : photo exigée, une seule fois, et seulement si la demande est prise en charge', async () => {
  await refuse(desk.reply(q, { ...input, body: OFFER }), 'CLIENT_REQUEST_REPLY_PHOTO_REQUIRED');
  consultation.outcome = 'confirmed';
  await refuse(desk.reply(q, { ...input, body: OFFER, files: [{}] }), 'CLIENT_REQUEST_REPLY_RECORDED');
  row.handling = null;
  await refuse(desk.reply(q, { ...input, body: OFFER, files: [{}] }), 'CLIENT_REQUEST_NOT_HANDLED');
});

test('réponse confirmée : valeurs normalisées et message interne', async () => {
  await desk.reply(q, { ...input, body: OFFER, files: [{}] });
  expect(call('UPDATE client_request_consultations')[1]).toEqual(['c1', 'confirmed', 'Alternateur', 65.5, 'USD', 4.2, 15, 7, true, 'm1', 'u1']);
  expect(mockAppend.mock.calls[0][1]).toMatchObject({ visibility: 'internal', eventType: 'supplier_reply' });
  expect(mockAppend.mock.calls[0][1].body).toContain('touche à la sécurité');
});

test('précision demandée : la demande repasse en attente du client', async () => {
  await desk.reply(q, { ...input, body: { outcome: 'more', note: 'Numéro de châssis ?' } });
  expect(call('UPDATE client_requests')[1]).toEqual(['r1', 'more', 'supplier']);
});

test('traitement direct : seule une confirmation complète est acceptée', async () => {
  row.handling = 'manual';
  await refuse(desk.reply(q, { ...input, body: { outcome: 'more', note: 'x' } }), 'CLIENT_REQUEST_REPLY_INVALID');
  await desk.reply(q, { ...input, body: { ...OFFER, safety_critical: 'no' }, files: [{}] });
  expect(call('UPDATE client_request_consultations')[1][0]).toBe('c9');
});

test('dossier du marché : avancement et dernière consultation', async () => {
  consultation = null;
  expect((await desk.read(q, input)).request).toEqual({ reference: 'D-1', qualification: 'sufficient', handling: 'supplier', consultation: null });
  expect(mockRequests.read).toHaveBeenCalledWith(q, expect.objectContaining({ scope: 'market' }));
});
