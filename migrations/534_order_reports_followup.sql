-- @migration 534_order_reports_followup.sql
-- @domain    dashboard
-- @purpose   Signalements sur commande : qui s'en occupe, pour quand, et comment ça finit (décision propriétaire du 02/01/2027).
--            « Client absent » = client pas encore venu : suivi par le relais, sans échéance, clos seul à la remise ou à l'annulation.
ALTER TABLE public.order_incidents
  ADD COLUMN IF NOT EXISTS handler         text NOT NULL DEFAULT 'market',
  ADD COLUMN IF NOT EXISTS taken_by        uuid REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS taken_at        timestamptz,
  ADD COLUMN IF NOT EXISTS due_at          timestamptz,
  ADD COLUMN IF NOT EXISTS last_contact_at timestamptz,
  ADD COLUMN IF NOT EXISTS contact_count   integer NOT NULL DEFAULT 0;
ALTER TABLE public.order_incidents DROP CONSTRAINT IF EXISTS order_incidents_handler_check;
ALTER TABLE public.order_incidents ADD CONSTRAINT order_incidents_handler_check CHECK (handler IN ('market','hub','relay'));

UPDATE public.order_incidents SET handler = 'relay' WHERE type = 'client_absent';
-- Un client pas encore venu n'a qu'un suivi ouvert par commande : on garde le premier.
UPDATE public.order_incidents i
   SET status = 'closed', resolved_at = now(), resolution_note = 'Doublon du premier signalement'
 WHERE i.type = 'client_absent' AND i.status IN ('open','in_progress')
   AND EXISTS (SELECT 1 FROM public.order_incidents f
                WHERE f.order_id = i.order_id AND f.type = 'client_absent' AND f.status IN ('open','in_progress')
                  AND (f.created_at, f.id) < (i.created_at, i.id));
-- L'historique n'avait pas d'échéance : le délai court à partir d'aujourd'hui.
UPDATE public.order_incidents SET due_at = now() + interval '72 hours'
 WHERE type <> 'client_absent' AND status IN ('open','in_progress') AND due_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS order_incidents_one_open_absence
  ON public.order_incidents (order_id) WHERE type = 'client_absent' AND status IN ('open','in_progress');
CREATE INDEX IF NOT EXISTS order_incidents_open_due_idx
  ON public.order_incidents (due_at) WHERE status IN ('open','in_progress');
