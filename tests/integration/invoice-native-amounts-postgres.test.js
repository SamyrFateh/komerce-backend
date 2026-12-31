'use strict';
/** @test-kind integration @test-runner jest @test-requires postgres
 * @brief Facture lue sur les faits réels (lignes, débit wallet, reste payé) dans la monnaie du client. Tables temporaires seulement.
 */
const { Client } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const invoiceService = require('../../services/invoice-service');
const { invoiceFromHtml } = require('../../services/documents/pdf-renderer');

const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const KM = id(1), CM = id(2), CG = id(3), product = id(10), walletXaf = id(20), walletKmf = id(21);
let db, seq = 100;

const migration = name => fs.readFileSync(path.join(__dirname, '../../migrations', name), 'utf8').replace(/public\./g, '');

beforeAll(async () => {
  db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  await db.query(`
    CREATE TEMP TABLE markets(id uuid PRIMARY KEY, code text, name text, minor_unit int);
    CREATE TEMP TABLE recipients(id uuid, full_name text, phone text);
    CREATE TEMP TABLE relais(id uuid, name text);
    CREATE TEMP TABLE products(id uuid, name text);
    CREATE TEMP TABLE parcels(id uuid, reference text, order_id uuid);
    CREATE TEMP TABLE wallets(id uuid, currency text);
    CREATE TEMP TABLE wallet_transactions(wallet_id uuid, type text, reason text, amount_kmf numeric, reference_id uuid, created_at timestamptz DEFAULT now());
    CREATE TEMP TABLE orders(id uuid, reference text, total_kmf numeric, total_eur numeric, cost_transport_kmf numeric, payment_mode text, payment_status text,
      relais_id uuid, recipient_id uuid, user_id uuid, market_id uuid, display_total_amount numeric, display_currency text, wallet_applied_kmf numeric DEFAULT 0);
    CREATE TEMP TABLE order_items(order_id uuid, product_id uuid, quantity int, price_kmf numeric, created_at timestamptz DEFAULT now());
    CREATE TEMP TABLE invoices(id uuid DEFAULT gen_random_uuid(), invoice_number text, order_id uuid UNIQUE, parcel_id uuid, client_name text, client_phone text,
      relay_name text, items_snapshot jsonb, subtotal_kmf numeric, shipping_kmf numeric, total_kmf numeric, payment_mode text, payment_status text, owner_user_id uuid,
      total_eur numeric, payment_total_amount numeric(18,4), payment_currency text, payment_minor_unit int, created_at timestamptz DEFAULT now());
    CREATE TEMP SEQUENCE invoice_seq;`);
  await db.query('INSERT INTO markets VALUES($1,\'KM\',\'Comores\',0),($2,\'CM\',\'Cameroun\',0),($3,\'CG\',\'Congo\',0)', [KM, CM, CG]);
  await db.query('INSERT INTO products VALUES($1,\'Tissu wax\')', [product]);
  await db.query('INSERT INTO wallets VALUES($1,\'XAF\'),($2,\'KMF\')', [walletXaf, walletKmf]);
  await db.query(migration('522_invoice_legal_seller.sql'));
  await db.query(migration('523_invoice_native_amounts.sql'));
});
afterAll(() => db?.end());

/** Pose une commande payée puis rend ce que la facture affiche. */
async function invoiceOf({ market, mode = 'cash_relais', totalKmf, native = null, eur = null, wallet = null, items }) {
  const order = id(seq += 1);
  await db.query(
    `INSERT INTO orders(id,reference,total_kmf,total_eur,payment_mode,payment_status,market_id,display_total_amount,display_currency,wallet_applied_kmf)
     VALUES($1,$2,$3,$4,$5,'paid',$6,$7,$8,$9)`,
    [order, `CMD-${seq}`, totalKmf, eur, mode, market, native, market === KM ? 'KMF' : 'XAF', wallet?.kmf || 0]);
  for (const [qty, kmf, unit, currency] of items) {
    await db.query('INSERT INTO order_items(order_id,product_id,quantity,price_kmf,market_unit_price,market_currency) VALUES($1,$2,$3,$4,$5,$6)',
      [order, product, qty, kmf, unit, currency]);
  }
  if (wallet) {
    await db.query("INSERT INTO wallet_transactions(wallet_id,type,reason,amount_kmf,reference_id) VALUES($1,'debit','checkout',$2,$3)",
      [market === KM ? walletKmf : walletXaf, wallet.native, order]);
  }
  const html = invoiceService.generateHTML(await invoiceService.getOrCreateInvoice(order, { dbClient: db }));
  const plain = value => String(value ?? '').replace(/[\u202f\u00a0]/g, ' ');
  const read = invoiceFromHtml(html);
  return {
    html: plain(html), total: plain(read.total_text), paid: read.payment_label, discount: plain(read.discount_text), seller: read.seller.lines[0],
    lines: read.items.map(i => `${i.qty} x ${i.unit_price} = ${i.total} ${read.item_currency_label}`), payments: read.payments.map(p => `${p.label} ${plain(p.amount)}`),
  };
}

test('Cameroun, espèces : lignes et total en XAF, au franc près', async () => {
  const invoice = await invoiceOf({ market: CM, totalKmf: 29981, native: 39975, items: [[1, 14990.25, 19987, 'XAF'], [2, 7495.5, 9994, 'XAF']] });
  expect(invoice).toMatchObject({ total: '39 975 XAF', paid: 'Paiement Cash', seller: 'Komerce Cameroun', discount: '' });
  expect(invoice.lines).toEqual(['1 x 19987 = 19987 XAF', '2 x 9994 = 19988 XAF']);
  expect(invoice.html).not.toContain('KMF');
});

test('Congo, wallet et espèces : chacun son montant, total complet', async () => {
  const invoice = await invoiceOf({ market: CG, totalKmf: 11240, native: 14987, wallet: { native: 5000, kmf: 3750 }, items: [[1, 14990, 19987, 'XAF']] });
  expect(invoice.total).toBe('19 987 XAF');
  expect(invoice.payments).toEqual(['Wallet Komerce 5 000 XAF', 'Paiement Cash 14 987 XAF']);
});

test.each([['Cameroun', CM, 19987, 'XAF'], ['Comores', KM, 14990, 'KMF']])('%s, wallet seul : le vrai total, jamais 0 ni « espèces »', async (_name, market, unit, currency) => {
  const invoice = await invoiceOf({ market, totalKmf: 0, native: 0, wallet: { native: unit, kmf: 14990 }, items: [[1, 14990, unit, currency]] });
  expect(invoice.total).toBe(`${unit.toLocaleString('fr-FR').replace(/\u202f/g, ' ')} ${currency}`);
  expect(invoice.paid).toBe('Wallet Komerce');
});

test('Comores, wallet et carte : deux monnaies affichées, jamais additionnées', async () => {
  const invoice = await invoiceOf({ market: KM, mode: 'stripe_eur', totalKmf: 9990, native: 9990, eur: 20.31, wallet: { native: 5000, kmf: 5000 }, items: [[1, 14990, 14990, 'KMF']] });
  expect(invoice.total).toBe('5 000 KMF + 20,31 €');
});

test('remise fidélité : écart entre les lignes et le payé nommé', async () => {
  const invoice = await invoiceOf({ market: CM, totalKmf: 14241, native: 18988, items: [[1, 14990, 19987, 'XAF']] });
  expect(invoice).toMatchObject({ total: '18 988 XAF', discount: '999 XAF' });
});

test('commande antérieure sans prix local : lignes annoncées en KMF, aucune conversion inventée', async () => {
  const invoice = await invoiceOf({ market: CM, totalKmf: 14990, native: 19987, items: [[1, 14990, null, null]] });
  expect(invoice.lines).toEqual(['1 x 14990 = 14990 KMF']);
  expect(invoice.html).toContain('P.U. (KMF)');
  expect(invoice.total).toBe('19 987 XAF');
});

test('débit wallet introuvable : refus, pas de facture fausse', async () => {
  const order = id(seq += 1);
  await db.query("INSERT INTO orders(id,reference,total_kmf,payment_mode,payment_status,market_id,wallet_applied_kmf) VALUES($1,'CMD-X',0,'cash_relais','paid',$2,100)", [order, CM]);
  await expect(invoiceService.getOrCreateInvoice(order, { dbClient: db })).rejects.toThrow('débit wallet introuvable');
});
