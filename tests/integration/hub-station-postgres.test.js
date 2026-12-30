'use strict';

/**
 * @test-kind integration
 * @test-runner jest
 * @test-requires postgres
 * @integration hub-station-postgres.test.js
 * @brief Hub Scan First : identité réservée à la PO (D1), double scan (D2), les onze cas du mandat, concurrence, rejeu réseau, réaffectation explicite (D6) et projection murale, sur KM, CM et CG, sans aucun mock métier.
 */

jest.setTimeout(120000);
if (!process.env.DATABASE_URL) {
  describe.skip('hub-station (needs DATABASE_URL)', () => { test('skipped', () => {}); });
} else {
  const crypto = require('crypto');
  const db = require('../../db');
  const station = require('../../services/hub-station-service');
  const supervision = require('../../services/hub-station-supervision');
  const labels = require('../../services/hub-opaque-labels');
  const { createUser } = require('./test-harness/seed-helpers');
  const { dropFixtures, seedPurchaseOrder, openBox, labelsOf, q } = require('../helpers/hubScanFirstFixture');

  let admin; let agent; let marketIds;
  const tx = (work) => db.withTransaction(work);
  const post = async (st, code, key = crypto.randomUUID()) => {
    const out = await station.scan({ stationId: st, code, requestKey: key, actorId: agent.id, role: 'agent_hub', marketIds }, { transaction: db.withTransaction });
    return { ...out, view: await station.stationView(db, st) };
  };
  const newStation = async () => (await tx((c) => supervision.createStation(c))).id;
  const settings = (patch) => tx((c) => supervision.updateSettings(c, { patch, actorId: admin.id }));
  const two = [{ relay: 0, paidAt: '2026-12-01T08:00:00Z', items: [[0, 2]] }, { relay: 1, rail: 'SEA_STANDARD', paidAt: '2026-12-02T08:00:00Z', items: [[1, 1]] }];
  const received = async (lineId) => (await q('SELECT purchase_line_received_quantity($1)::int AS n', [lineId])).rows[0].n;
  const boxCount = async (boxId) => (await q('SELECT COALESCE(SUM(quantity),0)::int AS n FROM hub_physical_unit_placements WHERE physical_unit_id=$1 AND removed_at IS NULL', [boxId])).rows[0].n;
  const freeStations = async () => { // chaque test repart de postes libres, comme entre deux colis
    const { rows } = await q('SELECT id FROM hub_scan_stations WHERE parcel_unit_id IS NOT NULL OR pending IS NOT NULL');
    for (const s of rows) await tx((c) => supervision.releaseStation(c, { stationId: s.id, reason: 'fin de scénario', marketIds, actorId: admin.id }));
  };

  beforeAll(async () => {
    admin = await createUser({ role: 'admin' }); agent = await createUser({ role: 'agent_hub' });
    marketIds = (await q('SELECT id FROM markets WHERE is_active')).rows.map((r) => r.id);
  });
  beforeEach(async () => { await freeStations(); await settings({ direct_box_allowed: true, lanes_allowed: true, printer_available: true }); });
  afterAll(async () => { await freeStations(); await dropFixtures(); await db.pool.end().catch(() => {}); });

  test.each(['KM', 'CM', 'CG'])('%s — nominal : identités réservées à la PO, deux scans par pièce, instruction neutre puis confirmation', async (marketCode) => {
    const po = await seedPurchaseOrder({ marketCode, clients: two, actor: admin });
    const reserved = await labelsOf(po.poId);
    expect(reserved).toHaveLength(3);
    expect(reserved.every((l) => l.activated_at === null && l.allocation_id === null)).toBe(true); // réservée ≠ reçue
    const box = await openBox({ po, actor: admin }); const sea = await openBox({ po, relay: 1, rail: 'SEA_STANDARD', actor: admin });
    const st = await newStation();
    expect((await post(st, 'KQ1_FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF')).signal).toBe('bad'); // aucun colis ouvert
    expect(await post(st, po.tag)).toMatchObject({ signal: 'good', message: 'Colis ouvert' });
    for (const label of reserved) {
      const shown = await post(st, label.qr_value);
      const expected = label.product_sku_id === po.skus[0].id ? box : sea;
      expect(shown).toMatchObject({ signal: 'warn', message: 'Contrôle requis' });
      expect(shown.view).toMatchObject({ instruction: expected.code, phase: 'normal', product: { market: marketCode } });
      expect(await post(st, expected.qr)).toMatchObject({ signal: 'good', view: { phase: 'article' } });
    }
    expect((await station.stationView(db, st)).stats).toEqual({ ok: 3, exceptions: 0, left: 0, treated: 3, expected: 3 });
    expect(await boxCount(box.id)).toBe(2); expect(await boxCount(sea.id)).toBe(1);
    const active = await labelsOf(po.poId);
    expect(active.every((l) => l.activated_at && l.allocation_id)).toBe(true);
    const bound = (await q('SELECT ordinal FROM order_reference_unit_labels WHERE order_id=$1 ORDER BY ordinal', [po.orders[0].id])).rows;
    expect(bound.map((b) => b.ordinal)).toEqual([1, 2]); // ordinaux client V2 liés à l'activation seulement
    const closed = await post(st, 'TERMINÉ');
    expect(closed).toMatchObject({ signal: 'good', message: 'Colis terminé', view: { instruction: 'Colis terminé', detail: 'Scanner le colis suivant' } });
    const { rows: check } = await q('SELECT l.expected_quantity, l.received_quantity, l.rejected_quantity FROM hub_supplier_receipt_checks c JOIN hub_supplier_receipt_check_lines l ON l.check_id=c.id WHERE c.purchase_order_id=$1 ORDER BY 1 DESC', [po.poId]);
    expect(check).toEqual([{ expected_quantity: 2, received_quantity: 2, rejected_quantity: 0 }, { expected_quantity: 1, received_quantity: 1, rejected_quantity: 0 }]);
    // l'atelier et l'impression existants restent compatibles : aucune seconde série d'étiquettes
    const again = await tx((c) => labels.issueArticleLabels(c, { allocationId: active[0].allocation_id, marketId: po.market, actorId: admin.id }));
    expect(again).toHaveLength(2); expect(await labelsOf(po.poId)).toHaveLength(3);
  });

  test('photos de contrôle : la variante attendue seule, actives seulement, sinon photo générale annoncée', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin });
    const [first] = await labelsOf(po.poId);
    const { rows: [sku] } = await q('SELECT id, product_id FROM product_skus WHERE id=$1', [first.product_sku_id]);
    const { rows: [other] } = await q(`INSERT INTO product_skus(product_id, sku, stock, is_active, source, variant_combo) VALUES ($1, 'AUTRE-' || gen_random_uuid(), 0, true, 'MANUAL', '{"couleur":"Rose"}') RETURNING id`, [sku.product_id]);
    await q(`UPDATE products SET image_url='https://img.test/generale.jpg' WHERE id=$1`, [sku.product_id]);
    const shown = async () => { const l = await station.labelById(db, first.id); return { urls: l.image_urls, first: l.image_url, general: l.image_general }; };
    const media = async (name, order, active, skuId) => {
      const { rows: [m] } = await q('INSERT INTO catalog_media(product_id,url,display_order,is_active) VALUES ($1,$2,$3,$4) RETURNING id', [sku.product_id, `https://img.test/${name}.jpg`, order, active]);
      if (skuId) await q('INSERT INTO product_sku_media(sku_id,media_id) VALUES ($1,$2)', [skuId, m.id]);
    };
    await media('commune', 0, true); await media('rose', 1, true, other.id);
    expect(await shown()).toEqual({ urls: ['https://img.test/generale.jpg'], first: 'https://img.test/generale.jpg', general: true });
    await media('noir-retiree', 2, false, sku.id); await media('noir-face', 3, true, sku.id); await media('noir-dos', 4, true, sku.id);
    expect(await shown()).toEqual({ urls: ['https://img.test/noir-face.jpg', 'https://img.test/noir-dos.jpg'], first: 'https://img.test/noir-face.jpg', general: false });
    await q('DELETE FROM product_sku_media WHERE sku_id=$1', [other.id]); await q('DELETE FROM product_skus WHERE id=$1', [other.id]);
    expect((await shown()).urls).toEqual(['https://img.test/noir-face.jpg', 'https://img.test/noir-dos.jpg', 'https://img.test/commune.jpg', 'https://img.test/rose.jpg']);
    await q('DELETE FROM catalog_media WHERE product_id=$1', [sku.product_id]);
  });

  test('1. défectueux : identité conservée, bac rouge, photo obligatoire avant décision, remplacement lié', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); await openBox({ po, actor: admin });
    const st = await newStation(); const [first] = await labelsOf(po.poId);
    await post(st, po.tag); await post(st, first.qr_value);
    expect(await post(st, 'DÉFAUT CASSE')).toMatchObject({ view: { instruction: 'BAC ROUGE', awaiting_photo: true } });
    expect((await post(st, 'BAC JAUNE')).signal).toBe('bad');
    expect(await post(st, 'BAC ROUGE')).toMatchObject({ signal: 'good', view: { stats: { ok: 0, exceptions: 1, left: 2 } } }); // l'agent n'attend pas la photo
    expect((await supervision.wall(db, { marketIds })).metrics.photos).toBeGreaterThanOrEqual(1);
    await post(st, 'TERMINE');
    const { rows: [piece] } = await q("SELECT * FROM hub_piece_results WHERE purchase_order_id=$1 AND kind='DEFECT'", [po.poId]);
    expect(piece).toMatchObject({ label_id: first.id, defect_reason: 'CASSE', counted: true });
    const decide = () => tx((c) => supervision.resolvePiece(c, { resultId: piece.id, resolution: 'REPLACEMENT_EXPECTED', reason: 'fournisseur renvoie', marketIds, actorId: admin.id }));
    await expect(decide()).rejects.toMatchObject({ code: 'HUB_PIECE_PHOTO_REQUIRED' });
    await tx((c) => supervision.completePhoto(c, { resultId: piece.id, photoUrl: '/uploads/hub/a.jpg', marketIds, actorId: admin.id }));
    await decide();
    const all = await labelsOf(po.poId); const replacement = all.find((l) => l.replaces_label_id === first.id);
    expect(all.find((l) => l.id === first.id).retired_reason).toBe('DEFECT'); expect(replacement.unit_number).toBe(3);
    // la pièce de remplacement arrive : elle prend la nouvelle identité et sert le même client
    await post(st, po.tag); expect((await post(st, po.tag)).message).toBe('Colis ouvert'); // autre colis, confirmé par un second scan
    const shown = await post(st, replacement.qr_value); await post(st, shown.view.target.code);
    expect(await received(po.lineIds[0])).toBe(1);
    expect((await post(st, first.qr_value)).message).toBe('Déjà compté · isoler'); // l'identité défectueuse ne ressert jamais
  });

  test('2. variante incorrecte : LITIGE puis bac jaune, rien n’est compté, l’étiquette fautive est remplacée', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: two, actor: admin }); await openBox({ po, actor: admin });
    const st = await newStation(); const [first] = await labelsOf(po.poId);
    await post(st, po.tag); await post(st, first.short_alias);
    expect((await post(st, 'LITIGE')).view.instruction).toBe('BAC JAUNE');
    expect(await post(st, 'BAC JAUNE')).toMatchObject({ signal: 'good', view: { stats: { ok: 0, exceptions: 1, left: 3 } } });
    expect((await post(st, first.qr_value)).message).toBe('Déjà compté · isoler'); // la pièce est au bac, son identité est tenue
    await post(st, 'ANNULER'); await post(st, 'ANNULER');
    const { rows: [piece] } = await q("SELECT id FROM hub_piece_results WHERE purchase_order_id=$1 AND kind='DISPUTE'", [po.poId]);
    const out = await tx((c) => supervision.resolvePiece(c, { resultId: piece.id, resolution: 'RELABELLED', reason: 'mauvaise planche', marketIds, actorId: admin.id }));
    expect(out.replacement_alias).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect((await post(st, out.replacement_alias)).message).toBe('Contrôle requis');
  });

  test('2 bis. commande annulée avant l’arrivée : bac jaune, jamais en KomBox ; le client suivant est servi d’abord', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: two, actor: admin }); await openBox({ po, actor: admin });
    const st = await newStation(); const [first] = await labelsOf(po.poId);
    await q(`UPDATE orders SET status='cancelled' WHERE id=(SELECT oi.order_id FROM hub_scan_labels l JOIN purchase_lines pl ON pl.id=l.purchase_line_id JOIN order_items oi ON oi.id=pl.order_item_id WHERE l.qr_value=$1)`, [first.qr_value]);
    await post(st, po.tag);
    const seen = await post(st, first.short_alias);
    expect(seen.message).toBe('Commande annulée · isoler'); expect(seen.view.instruction).toBe('BAC JAUNE');
    expect(await post(st, 'BAC JAUNE')).toMatchObject({ signal: 'good', view: { stats: { ok: 0, exceptions: 1 } } });
  });
  test('3. non identifiable et excédent : bac jaune sans affectation, comptés à part', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CG', clients: [two[0]], actor: admin }); const box = await openBox({ po, actor: admin }); const st = await newStation();
    await post(st, po.tag);
    expect((await post(st, '9999999999994')).message).toMatch(/^EAN inconnu/);
    await post(st, 'INCONNU'); expect((await post(st, 'BAC JAUNE')).signal).toBe('good');
    for (const l of await labelsOf(po.poId)) { await post(st, l.qr_value); await post(st, box.alias); }
    expect(await post(st, po.skus[0].ean)).toMatchObject({ message: 'Excédent · isoler', view: { instruction: 'BAC JAUNE' } });
    await post(st, 'BAC JAUNE');
    const { rows } = await q("SELECT kind,label_id,counted FROM hub_piece_results WHERE purchase_order_id=$1 AND bin='BAC JAUNE' ORDER BY accepted_at", [po.poId]);
    expect(rows).toEqual([{ kind: 'UNKNOWN', label_id: null, counted: false }, { kind: 'EXCESS', label_id: null, counted: false }]);
    expect((await station.progress(db, po.poId))).toMatchObject({ expected: 2, treated: 2, remaining: 0 });
  });

  test('4. manquant à la clôture : l’agent termine, la PO reste ouverte, seul le responsable rouvre le colis', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); await openBox({ po, actor: admin }); const st = await newStation();
    await post(st, po.tag); const [l] = await labelsOf(po.poId); const s = await post(st, l.qr_value); await post(st, s.view.target.code);
    expect((await post(st, 'TERMINE')).signal).toBe('good');
    expect((await supervision.wall(db, { marketIds })).alerts.map((a) => a.text).join()).toContain(`${station.poRef(po.poId)} : 2 attendus non reçus`);
    expect((await q('SELECT status FROM purchase_orders WHERE id=$1', [po.poId])).rows[0].status).toBe('notified');
    const { rows: [parcel] } = await q('SELECT u.reference, p.unit_id FROM hub_station_parcels p JOIN hub_physical_units u ON u.id=p.unit_id WHERE p.purchase_order_id=$1', [po.poId]);
    expect(await post(st, parcel.reference)).toMatchObject({ signal: 'bad', message: 'Colis déjà terminé' });
    await tx((c) => supervision.reopenParcel(c, { unitId: parcel.unit_id, stationId: st, reason: 'pièce retrouvée', marketIds, actorId: admin.id }));
    expect((await station.stationView(db, st)).instruction).toBe('Scanner l’article');
  });

  test('5. scanné deux fois : signal distinct, bac jaune, jamais une seconde réception', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); await openBox({ po, actor: admin }); const st = await newStation();
    await post(st, po.tag); const [l] = await labelsOf(po.poId); const s = await post(st, l.qr_value); await post(st, s.view.target.code);
    expect(await post(st, l.qr_value)).toMatchObject({ signal: 'warn', message: 'Déjà compté · isoler', view: { instruction: 'BAC JAUNE' } });
    await post(st, 'BAC JAUNE'); expect(await received(po.lineIds[0])).toBe(1);
  });

  test('6. mauvaise destination : refus, l’instruction et la pièce restent, un scan parasite ne les efface pas', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: two, actor: admin }); const box = await openBox({ po, actor: admin }); const sea = await openBox({ po, relay: 1, rail: 'SEA_STANDARD', actor: admin });
    const st = await newStation(); await post(st, po.tag); const [l, other] = await labelsOf(po.poId); await post(st, l.qr_value);
    for (const code of [sea.qr, 'BAC ROUGE', other.qr_value, 'TERMINE', 'VOIE 99', po.tag]) {
      const out = await post(st, code);
      expect(out.signal).toBe('bad'); expect(out.view).toMatchObject({ instruction: box.code, phase: 'normal' });
    }
    expect(await boxCount(sea.id)).toBe(0); expect((await post(st, box.code)).signal).toBe('good');
  });

  test('7. KOMBOX pleine entre deux scans : nouvelle destination sans rescanner l’article ; rien d’ouvert = attendre', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); const box = await openBox({ po, actor: admin });
    const lane = await tx((c) => supervision.createLane(c, { relaisId: po.relays[0].id, rail: 'AIR_EXPRESS', marketIds, actorId: admin.id }));
    const st = await newStation(); await post(st, po.tag); const [l, l2] = await labelsOf(po.poId);
    expect((await post(st, l.qr_value)).view.instruction).toBe(box.code);
    await post(st, 'PLEIN'); const full = await post(st, box.qr);
    expect(full).toMatchObject({ message: 'Contenant plein', view: { instruction: lane.code, phase: 'normal' } });
    expect((await post(st, box.qr)).signal).toBe('bad'); expect((await post(st, lane.code)).signal).toBe('good');
    await post(st, l2.qr_value); await post(st, 'PLEIN');
    expect((await post(st, lane.code)).view.instruction).toMatch(/^(Attendre une destination|Prendre un carton vide)$/);
    expect((await supervision.wall(db, { marketIds })).alerts[0].text).toMatch(/en attente : ouvrir une KOMBOX KM/);
    const second = await openBox({ po, actor: admin }); // ouverte ailleurs : l'instruction arrive seule
    expect((await station.stationView(db, st)).instruction).toBe(second.code); expect((await post(st, second.qr)).signal).toBe('good');
  });

  test('8. réétiquetage au Hub : EAN ou ligne du bon, planche ou impression, imprimante en panne, alias unitaire fournisseur', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CG', clients: [...two, { relay: 0, paidAt: '2026-11-01T08:00:00Z', items: [[0, 1]] }], actor: admin });
    await openBox({ po, actor: admin }); const st = await newStation(); await post(st, po.tag);
    const all = await labelsOf(po.poId); const shirts = all.filter((l) => l.product_sku_id === po.skus[0].id); const polo = all.find((l) => l.product_sku_id === po.skus[1].id);
    expect(shirts[0].order_id).toBe(po.orders[2].id); // D1 : le premier payé est servi d'abord
    expect((await post(st, `0${po.skus[0].ean}`)).view).toMatchObject({ phase: 'label', detail: expect.stringContaining('Planche') });
    expect((await post(st, polo.qr_value)).message).toMatch(/^QR incompatible/);
    await settings({ printer_available: false }); expect((await post(st, 'IMPRIMER')).message).toMatch(/^Imprimante indisponible/);
    await settings({ printer_available: true });
    const printed = await post(st, 'IMPRIMER'); expect(printed.view.print).toEqual({ label_id: shirts[0].id });
    expect((await post(st, shirts[1].qr_value)).signal).toBe('bad'); // l'étiquette imprimée est la seule acceptée
    expect((await post(st, shirts[0].qr_value)).view.phase).toBe('normal');
    await post(st, 'ANNULER'); await post(st, 'ANNULER');
    await post(st, `KL1_${po.skus[0].id.replace(/-/g, '')}`); expect((await post(st, shirts[2].qr_value)).view.phase).toBe('normal'); // planche : toute étiquette libre de la variante
    await post(st, 'ANNULER'); await post(st, 'ANNULER');
    await tx((c) => supervision.linkSupplierAlias(c, { poId: po.poId, supplierCode: 'sn-000123', labelCode: polo.short_alias, marketIds, actorId: admin.id }));
    expect((await post(st, 'SN-000123')).view.product.identity).toBe(polo.short_alias);
  });

  test('9. interruption et reprise : l’état survit, un renvoi réseau n’a aucun second effet, ANNULER est tracé', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); const box = await openBox({ po, actor: admin }); const st = await newStation();
    await post(st, po.tag); const [l] = await labelsOf(po.poId); await post(st, l.qr_value);
    expect((await station.stationView(db, st))).toMatchObject({ instruction: box.code, parcel_open: true });
    const key = crypto.randomUUID(); await post(st, box.qr, key);
    expect(await post(st, box.qr, key)).toMatchObject({ signal: 'good', replayed: true }); expect(await boxCount(box.id)).toBe(1);
    await expect(post(st, 'TERMINE', key)).rejects.toMatchObject({ code: 'HUB_STATION_REQUEST_KEY_REUSED' });
    await post(st, 'ANNULER'); expect((await post(st, 'ANNULER')).message).toMatch(/^Dernier résultat annulé/);
    expect(await boxCount(box.id)).toBe(0); expect(await received(po.lineIds[0])).toBe(0);
    const { rows } = await q('SELECT voided_at, void_reason FROM hub_piece_results WHERE label_id=$1', [l.id]);
    expect(rows).toEqual([{ voided_at: expect.any(Date), void_reason: 'ANNULER au poste' }]); // rien n'est effacé
    // la même pièce, finalement défectueuse, puis remplacée : l'ordinal client suit le remplacement
    await post(st, l.qr_value); await post(st, 'DEFAUT'); await post(st, 'BAC ROUGE'); await post(st, 'TERMINE');
    const { rows: [d] } = await q("SELECT id FROM hub_piece_results WHERE label_id=$1 AND kind='DEFECT'", [l.id]);
    await tx((c) => supervision.completePhoto(c, { resultId: d.id, photoUrl: '/uploads/hub/b.jpg', marketIds, actorId: admin.id }));
    const r = await tx((c) => supervision.resolvePiece(c, { resultId: d.id, resolution: 'REPLACEMENT_EXPECTED', reason: 'remplacement', marketIds, actorId: admin.id }));
    await post(st, po.tag); await post(st, po.tag);
    for (const code of [r.replacement_alias, (await labelsOf(po.poId))[1].qr_value]) { const s = await post(st, code); expect((await post(st, s.view.target.code)).signal).toBe('good'); }
    expect((await q('SELECT COUNT(*)::int AS n FROM order_reference_unit_labels b JOIN hub_scan_labels x ON x.id=b.label_id WHERE b.order_id=$1 AND x.retired_at IS NULL', [po.orders[0].id])).rows[0].n).toBe(2);
  });

  test('10. transfert voie → KOMBOX, pièce par pièce, destination contrôlée', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: two, actor: admin });
    const lane = await tx((c) => supervision.createLane(c, { relaisId: po.relays[0].id, rail: 'AIR_EXPRESS', marketIds, actorId: admin.id }));
    const st = await newStation(); await settings({ direct_box_allowed: false }); await post(st, po.tag);
    const [l] = await labelsOf(po.poId); expect((await post(st, l.qr_value)).view.instruction).toBe(lane.code); await post(st, lane.code);
    expect((await post(st, 'TRANSFERT')).message).toBe('Terminer le colis avant transfert'); await post(st, 'TERMINE');
    const wrong = await openBox({ po, relay: 1, rail: 'SEA_STANDARD', actor: admin }); const box = await openBox({ po, actor: admin });
    await post(st, 'TRANSFERT'); await post(st, wrong.qr); expect((await post(st, l.qr_value)).message).toBe('Transfert incompatible'); await post(st, 'FIN TRANSFERT');
    await post(st, 'TRANSFERT'); await post(st, box.qr);
    expect(await post(st, l.qr_value)).toMatchObject({ signal: 'good', message: 'Transfert accepté', view: { instruction: 'Scanner une pièce de la voie' } });
    expect((await post(st, l.qr_value)).signal).toBe('bad'); expect(await boxCount(box.id)).toBe(1); expect(await received(po.lineIds[0])).toBe(1);
  });

  test('11. concurrence : même étiquette sur deux postes = une réception ; deux EAN identiques = deux identités', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: [{ relay: 0, paidAt: '2026-12-01T08:00:00Z', items: [[0, 4]] }], actor: admin }); const box = await openBox({ po, actor: admin });
    const [a, b] = [await newStation(), await newStation()];
    await post(a, po.tag); const { rows: [first] } = await q('SELECT u.reference FROM hub_scan_stations s JOIN hub_physical_units u ON u.id=s.parcel_unit_id WHERE s.id=$1', [a]);
    expect((await post(b, first.reference)).message).toBe('Colis déjà ouvert à un autre poste'); // le même carton
    expect((await post(b, po.tag)).message).toMatch(/autre colis : le scanner de nouveau$/); // même KOM-IN sur un second carton de la PO
    expect((await post(b, po.tag)).message).toBe('Colis ouvert');
    const [l] = await labelsOf(po.poId); await post(a, l.qr_value); await post(b, l.qr_value);
    const race = await Promise.all([post(a, box.qr), post(b, box.qr)]);
    expect(race.map((r) => r.signal).sort()).toEqual(['good', 'warn']); expect(await received(po.lineIds[0])).toBe(1);
    const loser = race[0].signal === 'warn' ? a : b; await post(loser, 'BAC JAUNE');
    await Promise.all([post(a, po.skus[0].ean), post(b, po.skus[0].ean)]);
    const printed = await Promise.all([post(a, 'IMPRIMER'), post(b, 'IMPRIMER')]);
    expect(new Set(printed.map((p) => p.view.print.label_id)).size).toBe(2);
    await expect(q("INSERT INTO hub_piece_results SELECT gen_random_uuid(),station_id,parcel_unit_id,purchase_order_id,market_id,piece_ref,kind,label_id,product_sku_id,counted,physical_unit_id,bin,destination_code,defect_reason,photo_url,photo_by,photo_at,accepted_by FROM hub_piece_results WHERE label_id=$1 AND counted", [l.id])).rejects.toMatchObject({ code: '23505' });
  });

  test('D6 — réaffectation : jamais automatique, conséquences affichées, décision tracée, l’ancien client garde sa place', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: [{ relay: 0, paidAt: '2026-12-01T08:00:00Z', items: [[0, 1]] }, { relay: 1, paidAt: '2026-12-05T08:00:00Z', items: [[0, 1]] }], actor: admin });
    for (const n of [0, 1]) await tx((c) => supervision.createLane(c, { relaisId: po.relays[n].id, rail: 'AIR_EXPRESS', marketIds, actorId: admin.id }));
    const st = await newStation(); await settings({ direct_box_allowed: false }); await post(st, po.tag); const [first, second] = await labelsOf(po.poId);
    await post(st, first.qr_value); await post(st, 'DEFAUT'); await post(st, 'BAC ROUGE');
    const s = await post(st, second.qr_value); await post(st, s.view.target.code); await post(st, 'TERMINE');
    expect(await received(po.lineIds[0])).toBe(0); expect(await received(po.lineIds[1])).toBe(1); // rien n'a changé tout seul
    const [option] = await supervision.reassignmentOptions(db, po.poId);
    expect(option).toMatchObject({ from: { order: po.orders[1].reference }, to: { order: po.orders[0].reference }, consequences: { purchase_cost: 'inchangé (même PO, même prix)' } });
    await tx((c) => supervision.completePhoto(c, { resultId: option.defect_id, photoUrl: '/uploads/hub/c.jpg', marketIds, actorId: admin.id }));
    const run = () => tx((c) => supervision.reassign(c, { defectId: option.defect_id, resultId: option.result_id, reason: 'client payé en premier', marketIds, actorId: admin.id }));
    await run(); await expect(run()).rejects.toMatchObject({ code: 'HUB_PIECE_ALREADY_SETTLED' });
    expect(await received(po.lineIds[0])).toBe(1); expect(await received(po.lineIds[1])).toBe(0);
    expect((await q('SELECT from_order_id, to_order_id, reason FROM hub_piece_reassignments WHERE from_order_id=$1', [po.orders[1].id])).rows).toEqual([{ from_order_id: po.orders[1].id, to_order_id: po.orders[0].id, reason: 'client payé en premier' }]);
    expect((await labelsOf(po.poId)).filter((l) => l.order_id === po.orders[1].id && !l.retired_at)).toHaveLength(1); // une identité attend la prochaine pièce
  });

  // ── Fermeture et Départ ──
  const job = async (activity) => (await tx((c) => supervision.createStation(c, activity))).id;
  const sorted = async ({ marketCode = 'KM', clients, boxes }) => { // tri complet d'une PO dans ses KomBox
    const po = await seedPurchaseOrder({ marketCode, clients, actor: admin }); const open = [];
    for (const [relay, rail] of boxes) open.push(await openBox({ po, relay, rail, actor: admin }));
    const st = await newStation(); await post(st, po.tag);
    for (const l of await labelsOf(po.poId)) { const v = await post(st, l.qr_value); expect((await post(st, v.view.instruction)).signal).toBe('good'); }
    expect((await post(st, 'TERMINE')).signal).toBe('good'); return { po, boxes: open, st };
  };
  const unit = async (id) => (await q('SELECT state, gross_weight_kg::float AS kg FROM hub_physical_units WHERE id=$1', [id])).rows[0];
  const forwarder = () => createUser({ role: 'agent_transitaire' });

  test('fermeture : poids obligatoire en aérien, facultatif en maritime, étiquette rescannée, KomBox vide refusée', async () => {
    const { po, boxes: [air, sea] } = await sorted({ clients: two, boxes: [[0, 'AIR_EXPRESS'], [1, 'SEA_STANDARD']] }); const empty = await openBox({ po, actor: admin });
    const p = await job('PACK');
    expect((await post(p, empty.qr)).message).toBe('KomBox vide'); expect((await post(p, 'TERMINE')).signal).toBe('bad');
    expect((await post(p, air.qr)).view.instruction).toBe('Poser sur la balance');
    expect((await post(p, air.qr)).message).toMatch(/Poids obligatoire en aérien/); expect((await post(p, '0')).signal).toBe('bad'); expect((await post(p, '900')).signal).toBe('bad');
    expect((await post(p, '12.45 kg')).view.print).toEqual({ box_id: air.id }); expect((await post(p, sea.qr)).message).toMatch(/Mauvaise étiquette/);
    expect(await unit(air.id)).toEqual({ state: 'RECEIVED', kg: null });
    expect((await post(p, air.alias)).signal).toBe('good'); expect(await unit(air.id)).toEqual({ state: 'PACKED', kg: 12.45 });
    expect((await post(p, sea.qr)).view.instruction).toMatch(/Coller/); expect((await post(p, sea.qr)).signal).toBe('good'); expect(await unit(sea.id)).toEqual({ state: 'PACKED', kg: null });
    expect((await post(p, sea.qr)).message).toMatch(/Déjà fermée/);
  });
  test('fermeture : une pièce de commande annulée après rangement bloque la KomBox, avec la référence à retirer', async () => {
    const { po, boxes: [air] } = await sorted({ clients: two, boxes: [[0, 'AIR_EXPRESS'], [1, 'SEA_STANDARD']] });
    const { rows: [o] } = await q('SELECT DISTINCT x.id, x.reference FROM hub_box_effective_placements p JOIN hub_purchase_allocations a ON a.id=p.allocation_id JOIN orders x ON x.id=a.order_id WHERE p.box_unit_id=$1', [air.id]);
    await q("UPDATE orders SET status='cancelled' WHERE id=$1", [o.id]);
    const seen = await post(await job('PACK'), air.qr); expect(seen.signal).toBe('bad'); expect(seen.message).toContain(o.reference);
    expect(await unit(air.id)).toEqual({ state: 'RECEIVED', kg: null }); expect(po.poId).toBeTruthy();
  });
  test('fermeture anticipée : pièces encore attendues = décision motivée du responsable ; PLEIN suffit ; un seul poste par KomBox', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: [{ relay: 0, rail: 'SEA_STANDARD', paidAt: '2026-12-01T08:00:00Z', items: [[0, 3]] }], actor: admin });
    const first = await openBox({ po, rail: 'SEA_STANDARD', actor: admin }); const [a, b] = await labelsOf(po.poId); const st = await newStation(); await post(st, po.tag); await post(st, a.qr_value); await post(st, first.qr);
    const p = await job('PACK'); const p2 = await job('PACK'); expect((await post(p, first.qr)).message).toMatch(/^2 pièce\(s\) encore attendue/);
    await expect(tx((c) => supervision.approveClose(c, { boxId: first.id, reason: '', marketIds, actorId: admin.id }))).rejects.toMatchObject({ code: 'HUB_STATION_REASON_REQUIRED' });
    await tx((c) => supervision.approveClose(c, { boxId: first.id, reason: 'Départ du navire ce soir', marketIds, actorId: admin.id }));
    expect((await post(p, first.qr)).signal).toBe('good'); expect((await post(p2, first.qr)).message).toMatch(/déjà en fermeture/); await post(p, 'ANNULER'); expect((await unit(first.id)).state).not.toBe('PACKED');
    await post(st, 'PLEIN'); await post(st, first.qr); const second = await openBox({ po, rail: 'SEA_STANDARD', actor: admin }); await post(st, b.qr_value); await post(st, second.qr); await post(st, 'PLEIN'); await post(st, second.qr);
    expect((await post(p, second.qr)).signal).toBe('good');
  });
  test('départ : seul le bon chargement passe, puis badge et confirmation du transitaire ; tout ou rien', async () => {
    const { boxes: [air, sea], po } = await sorted({ clients: two, boxes: [[0, 'AIR_EXPRESS'], [1, 'SEA_STANDARD']] }); const cg = await sorted({ marketCode: 'CG', clients: [two[1]], boxes: [[1, 'SEA_STANDARD']] });
    const p = await job('PACK'); await post(p, sea.qr); await post(p, sea.qr); await post(p, cg.boxes[0].qr); await post(p, cg.boxes[0].qr);
    const { rows: [market] } = await q('SELECT code FROM markets WHERE id=$1', [po.market]);
    const shipment = await tx((c) => supervision.createShipment(c, { marketId: market.code, marketIds, actor: { id: admin.id, role: 'admin' } })); const s = await job('SHIP');
    expect((await post(s, 'RIEN')).message).toMatch(/^Scanner une KomBox fermée/); expect((await post(s, shipment.reference)).signal).toBe('good');
    expect((await post(s, 'TERMINE')).message).toBe('Aucune KomBox chargée'); expect((await post(s, cg.boxes[0].qr)).message).toMatch(/pour CG/); expect((await post(s, air.qr)).message).toMatch(/non fermée/);
    expect((await post(s, sea.qr)).signal).toBe('good'); expect((await post(s, sea.qr)).message).toBe('Déjà chargée');
    await post(p, air.qr); await post(p, '3.2'); await post(p, air.qr); expect((await post(s, air.qr)).message).toMatch(/Aérien · ce chargement est Maritime/);
    let end = await post(s, 'TERMINE'); if (/reste\(nt\) à quai/.test(end.message)) end = await post(s, 'TERMINE'); expect(end.view.instruction).toBe('Badge du transitaire');
    const t = await forwarder(); const badge = require('../../services/hub-dispatch-station').badgeOf(t.id);
    expect((await post(s, 'PRISE EN CHARGE')).message).toMatch(/non reconnu/); expect((await post(s, badge)).view.instruction).toBe('Prise en charge');
    expect((await unit(sea.id)).state).toBe('PACKED'); // le badge seul n'engage rien
    const key = crypto.randomUUID(); const done = await station.scan({ stationId: s, code: 'PRISE EN CHARGE', requestKey: key, actorId: agent.id, role: 'agent_hub', marketIds }, { transaction: db.withTransaction }); expect(done).toMatchObject({ signal: 'good' });
    expect((await station.scan({ stationId: s, code: 'PRISE EN CHARGE', requestKey: key, actorId: agent.id, role: 'agent_hub', marketIds }, { transaction: db.withTransaction })).replayed).toBe(true);
    const { rows: [x] } = await q("SELECT stage, transport_mode, (SELECT COUNT(*)::int FROM hub_box_custody_scans c WHERE c.shipment_id=s.id AND c.event_type='HUB_HANDOVER') AS scans FROM international_shipments s WHERE reference=$1", [shipment.reference]);
    expect(x).toEqual({ stage: 'handed_over', transport_mode: 'sea', scans: 1 }); expect((await unit(sea.id)).state).toBe('DISPATCHED'); expect((await post(s, shipment.reference)).message).toBe('Expédition déjà partie');
  });
  test('carton vide étiqueté : son premier scan ouvre la KomBox pour la pièce en main et l’y dépose', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'CM', clients: two, actor: admin }); const st = await newStation(); const all = await labelsOf(po.poId);
    const [a, b] = all.filter((l) => l.product_sku_id === po.skus[0].id); const other = all.find((l) => l.product_sku_id === po.skus[1].id);
    const blank = labels.newBlankBoxLabel(); const second = labels.newBlankBoxLabel(); const forged = `${blank.qr_value.slice(0, -1)}${blank.qr_value.endsWith('0') ? '1' : '0'}`;
    const boxes = async () => (await q("SELECT COUNT(*)::int AS n FROM hub_physical_units WHERE unit_type='MARKET_PARCEL'")).rows[0].n; const before = await boxes();
    await post(st, po.tag); expect((await post(st, blank.qr_value)).message).toMatch(/^Scanner d’abord un article/);
    expect((await post(st, a.qr_value)).view.instruction).toBe('Prendre un carton vide');
    expect((await post(st, forged)).signal).toBe('bad'); expect(await boxes()).toBe(before); // étiquette fabriquée ailleurs : rien ne s'ouvre
    const key = crypto.randomUUID(); expect(await post(st, blank.qr_value, key)).toMatchObject({ signal: 'good', message: `✓ Résultat accepté · KOMBOX ${blank.short_alias}` });
    expect((await post(st, blank.qr_value, key)).replayed).toBe(true); expect(await boxes()).toBe(before + 1);
    const [box] = (await station.openBoxes(db, [po.market])).filter((x) => x.qr_value === blank.qr_value); expect(box).toMatchObject({ pieces: 1, relay_code: po.relays[0].code, rail: 'AIR_EXPRESS' });
    // Même destination : la KomBox ouverte sert d'abord ; un second carton ne s'ouvre pas à côté.
    expect((await post(st, b.qr_value)).view.instruction).toBe(box.code); expect((await post(st, second.qr_value)).message).toMatch(/est déjà ouverte/); expect((await post(st, blank.qr_value)).signal).toBe('good');
    // Autre destination : une étiquette déjà posée ne se réutilise pas, un carton neuf s'ouvre.
    await post(st, other.qr_value); expect((await post(st, blank.qr_value)).signal).toBe('bad'); expect((await post(st, second.qr_value)).signal).toBe('good'); expect(await boxes()).toBe(before + 2);
    expect(await boxCount(box.id)).toBe(2); expect((await post(st, 'TERMINE')).signal).toBe('good');
  });
  test('départ : la première KomBox scannée ouvre l’expédition de son pays, la suivante la complète, une autre la reprend', async () => {
    await q("DELETE FROM international_shipments s WHERE s.stage='hub_ready' AND s.hub_draft AND NOT EXISTS (SELECT 1 FROM international_shipment_hub_units h WHERE h.shipment_id=s.id)").catch(() => {});
    const drafts = async (m) => (await q("SELECT reference FROM international_shipments WHERE market_id=$1 AND stage='hub_ready' AND hub_draft", [m])).rows.length;
    const lot = async () => { const { boxes: [box], po } = await sorted({ marketCode: 'CG', clients: [two[1]], boxes: [[1, 'SEA_STANDARD']] }); return { box, po }; };
    const one = await lot(); const p = await job('PACK'); const s = await job('SHIP'); const had = await drafts(one.po.market);
    expect((await post(s, one.box.qr)).message).toMatch(/non fermée/); expect(await drafts(one.po.market)).toBe(had);
    await post(p, one.box.qr); await post(p, one.box.qr);
    const first = await post(s, one.box.qr); if (had > 1) { expect(first.message).toMatch(/expéditions ouvertes/); return; }
    expect(first).toMatchObject({ signal: 'good' }); expect(first.message).toMatch(had ? /^Expédition reprise/ : /^Expédition ouverte · EXP-\d{4}-\d+/); expect(first.view.stats.ok).toBeGreaterThanOrEqual(1);
    const two2 = await lot(); await post(p, two2.box.qr); await post(p, two2.box.qr);
    if (String(two2.po.market) === String(one.po.market)) expect((await post(s, two2.box.qr)).signal).toBe('good');
    await post(s, 'ANNULER'); expect((await post(s, one.box.qr)).message).toMatch(/^Expédition reprise .* Déjà chargée$/); // la KomBox chargée ramène son expédition
    expect(await drafts(one.po.market)).toBe(Math.max(1, had));
  });
  test('départ : deux postes sur la même KomBox, déchargement, reprise par un autre agent', async () => {
    const { boxes: [box], po } = await sorted({ clients: [two[1]], boxes: [[1, 'SEA_STANDARD']] }); const p = await job('PACK'); await post(p, box.qr); await post(p, box.qr);
    const { rows: [market] } = await q('SELECT code FROM markets WHERE id=$1', [po.market]); const open = () => tx((c) => supervision.createShipment(c, { marketId: market.code, marketIds, actor: { id: admin.id, role: 'admin' } }));
    const [e1, e2] = [await open(), await open()]; const [s1, s2] = [await job('SHIP'), await job('SHIP')]; await post(s1, e1.reference); await post(s2, e2.reference);
    const race = await Promise.all([post(s1, box.qr), post(s2, box.qr)]); expect(race.map((r) => r.signal).sort()).toEqual(['bad', 'good']);
    const winner = race[0].signal === 'good' ? s1 : s2; await post(winner, 'RETIRER'); expect((await post(winner, box.qr)).message).toMatch(/déchargée/); expect((await station.stationView(db, winner)).stats.ok).toBe(0);
    await post(winner, 'ANNULER'); expect((await post(winner, winner === s1 ? e1.reference : e2.reference)).signal).toBe('good');
  });
  test('postes : activité changée poste libre seulement ; un poste qui a servi ne verrouille plus les réglages ; base sans ligne de réglages', async () => {
    const st = await newStation(); await post(st, 'INCONNU'); expect((await q('SELECT pending IS NULL AS free FROM hub_scan_stations WHERE id=$1', [st])).rows[0].free).toBe(true);
    await settings({ direct_box_allowed: false }); expect((await station.settingsOf(db)).direct_box_allowed).toBe(false);
    await tx((c) => supervision.setActivity(c, { stationId: st, activity: 'PACK' })); expect((await station.stationView(db, st)).instruction).toBe('Scanner une KomBox');
    await expect(tx((c) => supervision.setActivity(c, { stationId: st, activity: 'X' }))).rejects.toMatchObject({ code: 'HUB_STATION_ACTIVITY_INVALID' });
    await db.withTransaction(async (c) => { await c.query('DELETE FROM hub_station_settings'); expect((await station.settingsOf(c)).lanes_allowed).toBe(true); throw new Error('annuler'); }).catch((e) => { if (e.message !== 'annuler') throw e; });
  });

  test('réglages : verrouillés pendant un colis ; voie occupée non fermable ; mural sans donnée client', async () => {
    const po = await seedPurchaseOrder({ marketCode: 'KM', clients: two, actor: admin }); const st = await newStation(); await post(st, po.tag);
    await expect(settings({ direct_box_allowed: false })).rejects.toMatchObject({ code: 'HUB_STATION_SETTINGS_BUSY' });
    const wall = JSON.stringify(await supervision.wall(db, { marketIds }));
    for (const o of po.orders) expect(wall).not.toContain(o.reference);
    const sheet = await tx((c) => supervision.purchaseOrderSheet(c, { poId: po.poId, marketIds, actorId: admin.id }));
    expect(sheet).toContain('LIGNE DU BON'); for (const o of po.orders) expect(sheet).not.toContain(o.reference);
    expect(sheet).not.toContain(`KM · ${po.relays[0].code}`); // D2 : deux relais dans la PO, le relais n'est pas imprimé
  });
}
