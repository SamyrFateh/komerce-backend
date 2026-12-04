-- @migration 465_hub_box_departure_proof.sql
-- @domain logistics
-- @purpose Persist departure evidence independently for each KomBox.
ALTER TABLE public.hub_box_custody_scans
  DROP CONSTRAINT hub_box_custody_scans_event_type_check,
  ADD CONSTRAINT hub_box_custody_scans_event_type_check
    CHECK (event_type IN ('HUB_HANDOVER','CARRIER_ACCEPTED','CARRIER_LOADED','CARRIER_DEPARTED')),
  ADD COLUMN transport_evidence jsonb;
