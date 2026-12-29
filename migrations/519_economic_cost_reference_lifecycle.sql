-- Archive metadata only. Budgets and actual events retain their original identities.
ALTER TABLE public.economic_cost_centers
 ADD COLUMN archived_at timestamptz,
 ADD COLUMN successor_center_id uuid REFERENCES public.economic_cost_centers(id) ON DELETE RESTRICT,
 ADD CONSTRAINT economic_center_archived_inactive CHECK (archived_at IS NULL OR NOT is_active),
 ADD CONSTRAINT economic_center_successor_shape CHECK (successor_center_id IS NULL OR (archived_at IS NOT NULL AND successor_center_id<>id));
ALTER TABLE public.economic_cost_posts ADD COLUMN archived_at timestamptz;
CREATE FUNCTION public.economic_cost_guard_live_post() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p_archived timestamptz; c_archived timestamptz;
BEGIN
 SELECT p.archived_at,c.archived_at INTO STRICT p_archived,c_archived
 FROM public.economic_cost_posts p JOIN public.economic_cost_centers c ON c.id=p.center_id
 WHERE p.id=NEW.post_id FOR SHARE OF p,c;
 IF p_archived IS NOT NULL OR c_archived IS NOT NULL THEN
  RAISE EXCEPTION 'economic_cost_reference_archived' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_economic_budget_live_post BEFORE INSERT ON public.economic_cost_budget_revisions
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_live_post();
CREATE TRIGGER trg_economic_commitment_live_post BEFORE INSERT ON public.economic_cost_commitments
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_live_post();
CREATE FUNCTION public.economic_cost_guard_reference_lifecycle() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c_archived timestamptz; source_market uuid; target_market uuid; target_archived timestamptz;
BEGIN
 IF TG_OP='UPDATE' AND OLD.archived_at IS NOT NULL THEN
  RAISE EXCEPTION 'economic_cost_reference_archived' USING ERRCODE='23514';
 END IF;
 IF TG_TABLE_NAME='economic_cost_posts' THEN
  SELECT archived_at INTO STRICT c_archived FROM public.economic_cost_centers WHERE id=NEW.center_id FOR SHARE;
  IF c_archived IS NOT NULL THEN RAISE EXCEPTION 'economic_cost_center_archived' USING ERRCODE='23514'; END IF;
  IF NEW.archived_at IS NOT NULL AND NEW.structure_charge_id IS NOT NULL THEN
   RAISE EXCEPTION 'economic_cost_source_linked' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW.center_id<>OLD.center_id THEN
   SELECT market_id INTO STRICT source_market FROM public.economic_cost_centers WHERE id=OLD.center_id FOR SHARE;
   SELECT market_id INTO STRICT target_market FROM public.economic_cost_centers WHERE id=NEW.center_id FOR SHARE;
   IF source_market IS DISTINCT FROM target_market OR OLD.structure_charge_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.economic_cost_budget_revisions WHERE post_id=OLD.id)
      OR EXISTS(SELECT 1 FROM public.economic_cost_commitments WHERE post_id=OLD.id) THEN
    RAISE EXCEPTION 'economic_cost_transfer_forbidden' USING ERRCODE='23514';
   END IF;
  END IF;
 ELSE
  IF NEW.archived_at IS NOT NULL AND EXISTS(SELECT 1 FROM public.economic_cost_posts WHERE center_id=NEW.id AND archived_at IS NULL) THEN
   RAISE EXCEPTION 'economic_cost_center_has_live_posts' USING ERRCODE='23514';
  END IF;
  IF NEW.successor_center_id IS NOT NULL THEN
   SELECT market_id,archived_at INTO STRICT target_market,target_archived
      FROM public.economic_cost_centers WHERE id=NEW.successor_center_id FOR SHARE;
   IF target_market IS DISTINCT FROM NEW.market_id OR target_archived IS NOT NULL THEN
    RAISE EXCEPTION 'economic_cost_transfer_scope' USING ERRCODE='23514';
   END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_economic_post_lifecycle BEFORE INSERT OR UPDATE ON public.economic_cost_posts
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_reference_lifecycle();
CREATE TRIGGER trg_economic_center_lifecycle BEFORE INSERT OR UPDATE ON public.economic_cost_centers
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_reference_lifecycle();
CREATE FUNCTION public.economic_cost_guard_live_center_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c_archived timestamptz;
BEGIN
 SELECT archived_at INTO STRICT c_archived FROM public.economic_cost_centers WHERE id=NEW.center_id FOR SHARE;
 IF c_archived IS NOT NULL THEN
  RAISE EXCEPTION 'economic_cost_center_archived' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER trg_economic_family_live_center BEFORE INSERT OR UPDATE ON public.economic_cost_families
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_live_center_child();
CREATE TRIGGER trg_economic_resource_live_center BEFORE INSERT OR UPDATE ON public.economic_cost_resources
 FOR EACH ROW EXECUTE FUNCTION public.economic_cost_guard_live_center_child();
