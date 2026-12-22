-- @migration 501_hub_task_leases_relay_receipt.sql
-- Expand the shared coordination engine; no new table and no business mutation.
ALTER TABLE public.hub_task_leases DROP CONSTRAINT hub_task_leases_task_kind_check;
ALTER TABLE public.hub_task_leases ADD CONSTRAINT hub_task_leases_task_kind_check CHECK (task_kind IN ('purchase','receipt','labels','packing','shipping','relay_receipt'));
