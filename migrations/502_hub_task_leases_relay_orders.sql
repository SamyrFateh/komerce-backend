ALTER TABLE public.hub_task_leases DROP CONSTRAINT hub_task_leases_task_kind_check;
ALTER TABLE public.hub_task_leases ADD CONSTRAINT hub_task_leases_task_kind_check CHECK (task_kind IN ('purchase','receipt','labels','packing','shipping','relay_receipt','relay_cash','relay_sav'));
