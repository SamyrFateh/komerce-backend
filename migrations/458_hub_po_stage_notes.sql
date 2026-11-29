-- @migration 458_hub_po_stage_notes.sql
-- @domain purchasing
-- @purpose Immutable internal notes attached to a grouped PO and its actual workflow step
CREATE TABLE public.purchase_order_stage_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  stage_key text NOT NULL CHECK (stage_key IN ('commitment','submission','send','confirmation','reception','summary')),
  author_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  author_name text NOT NULL,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 3 AND 1500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_order_stage_notes_po_idx ON public.purchase_order_stage_notes(purchase_order_id,stage_key,created_at DESC,id DESC);
CREATE FUNCTION public.prevent_po_stage_note_changes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR EXISTS (SELECT 1 FROM public.purchase_orders WHERE id=OLD.purchase_order_id) THEN
    RAISE EXCEPTION 'PO_STAGE_NOTE_IMMUTABLE' USING ERRCODE='P0001';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER trg_immutable_po_stage_note BEFORE UPDATE OR DELETE ON public.purchase_order_stage_notes
FOR EACH ROW EXECUTE FUNCTION public.prevent_po_stage_note_changes();
