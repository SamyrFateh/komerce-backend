-- Global coordination, same tables and same lease engine. No fictional market.
ALTER TABLE public.hub_task_leases DROP CONSTRAINT hub_task_leases_pkey;
ALTER TABLE public.hub_task_leases ALTER COLUMN market_id DROP NOT NULL;
ALTER TABLE public.hub_task_leases ADD CONSTRAINT hub_task_leases_scope_key UNIQUE NULLS NOT DISTINCT (market_id,task_kind,resource_key);
ALTER TABLE public.hub_task_leases DROP CONSTRAINT hub_task_leases_task_kind_check;
ALTER TABLE public.hub_task_leases ADD CONSTRAINT hub_task_leases_task_kind_check CHECK (task_kind IN ('purchase','receipt','labels','packing','shipping','relay_receipt','relay_cash','relay_sav','finance_payment','sourcing_supplier'));
ALTER TABLE public.hub_task_leases ADD CONSTRAINT hub_task_leases_global_scope_check CHECK ((market_id IS NULL) = (task_kind IN ('finance_payment','sourcing_supplier')));
ALTER TABLE public.hub_task_lease_events ALTER COLUMN market_id DROP NOT NULL;
ALTER TABLE public.hub_task_lease_events ADD CONSTRAINT hub_task_lease_events_global_scope_check CHECK ((market_id IS NULL) = (task_kind IN ('finance_payment','sourcing_supplier')));
