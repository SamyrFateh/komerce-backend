-- Supplier-negotiated policy; no implicit defaults and no invented observations.
CREATE TABLE supplier_offer_continuity_policies (
 supplier_id uuid PRIMARY KEY REFERENCES suppliers(id),
 max_age_ms bigint NOT NULL CHECK (max_age_ms > 0 AND max_age_ms <= 9007199254740991),
 renew_before_ms bigint NOT NULL CHECK (renew_before_ms >= 0 AND renew_before_ms < max_age_ms),
 configured_by uuid NOT NULL REFERENCES users(id),
 configured_at timestamptz NOT NULL DEFAULT now()
);
-- Approval is explicit, versioned and linked to existing source evidence.
CREATE TABLE supplier_offer_continuity_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 product_sku_id uuid NOT NULL REFERENCES product_skus(id),
 supplier_id uuid NOT NULL REFERENCES suppliers(id),
 canonical_unit_id uuid NOT NULL REFERENCES sourcing_canonical_entities(canonical_entity_id),
 observation_id uuid NOT NULL REFERENCES sourcing_observations(observation_id),
 approved_by uuid NOT NULL REFERENCES users(id),
 approved_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX supplier_offer_continuity_approvals_latest_idx
 ON supplier_offer_continuity_approvals(product_sku_id,supplier_id,approved_at DESC,id DESC);
