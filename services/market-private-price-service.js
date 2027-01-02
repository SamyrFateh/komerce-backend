/**
 * @komerce-arch
 * @role          market-private-price-service
 * @domain        market-autonomy
 * @layer         service
 * @criticality   high
 * @inputs        caller transaction, accepted amount
 * @outputs       active market price of a reserved product
 * @depends       none
 * @used-by       services/client-request-order-service.js
 * @db-read       none
 * @db-write      product_market_price_drafts
 * @db-txn        caller-owned
 * @doctrine      reserved_to_requester, never_listed
 * @impact-areas  catalog, market-delegation, checkout
 * @version       2027-01
 */
'use strict';

/** Prix pays actif, exactement au montant que le client a accepté. */
async function activate(q, { marketId, productId, amount, currency, actorId, snapshot }) {
  await q.query(
    `INSERT INTO product_market_price_drafts(market_id,product_id,amount,currency,status,reason,source,decided_by,authorized_at,authorization_snapshot,active_at)
     VALUES($1,$2,$3,$4,'LOCAL_ACTIVE','Proposition acceptée par le client','client_proposal',$5,now(),$6,now())
     ON CONFLICT (market_id,product_id) DO UPDATE SET amount=EXCLUDED.amount, status='LOCAL_ACTIVE', authorized_at=now(),
       authorization_snapshot=EXCLUDED.authorization_snapshot, active_at=now(), updated_at=now()`,
    [marketId, productId, amount, currency, actorId, JSON.stringify(snapshot)]);
}

module.exports = { activate };
