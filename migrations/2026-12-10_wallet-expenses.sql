-- Run after 2026-12-10_atomic-wallet-transfers.sql, before deploying the Wallet routes.
-- No existing transactions are reclassified. A NULL cash status retains legacy behavior.
-- Owner preflight: inspect installed transaction triggers before cutover.
-- SELECT t.tgname, pg_get_triggerdef(t.oid), pg_get_functiondef(t.tgfoid)
-- FROM pg_trigger t WHERE t.tgrelid='public.transactions'::regclass AND NOT t.tgisinternal;
-- The commands below post the balance. A pre-existing balance-posting trigger
-- needs to be reconciled before installing. Feed and timestamp triggers have separate jobs.
BEGIN;
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS wallet_cash_status text
  CHECK (wallet_cash_status IN ('paid','review'));
ALTER TABLE public.transactions ADD COLUMN IF NOT EXISTS wallet_private_source boolean NOT NULL DEFAULT false
  CHECK (NOT wallet_private_source OR is_private);
-- A private Budget chat is stricter than an ordinary masked household purchase.
-- Keep the established permissive transaction policies and intersect this boundary.
DROP POLICY IF EXISTS wallet_private_source_owner ON public.transactions;
CREATE POLICY wallet_private_source_owner ON public.transactions AS RESTRICTIVE FOR SELECT
  USING (NOT wallet_private_source OR user_id=(SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.wallet_expense_operations (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id),
  kind text NOT NULL CHECK (kind IN ('post','confirm','draft','edit','delete','restore')),
  request jsonb NOT NULL,
  before_row jsonb,
  after_row jsonb NOT NULL,
  reversed_at timestamptz
);
ALTER TABLE public.wallet_expense_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_expense_operations FROM PUBLIC, anon, authenticated;

-- Shared validation for the two commands. Only their definer may call this helper.
CREATE OR REPLACE FUNCTION public.wallet_expense_account(p_actor uuid, p_entry jsonb)
RETURNS public.accounts LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  a public.accounts;
  cat uuid := (p_entry->>'category_id')::uuid;
  subcat uuid := nullif(p_entry->>'subcategory_id','')::uuid;
  amt numeric := (p_entry->>'amount')::numeric;
  partner uuid;
BEGIN
  IF p_actor IS NULL OR amt IS NULL OR amt::text IN ('NaN','Infinity','-Infinity') OR amt=0
     OR (p_entry->>'date')::date IS NULL THEN
    RAISE EXCEPTION 'Invalid expense amount or date' USING ERRCODE='22023';
  END IF;
  SELECT CASE WHEN h.owner_user_id=p_actor THEN h.partner_user_id ELSE h.owner_user_id END
    INTO partner FROM public.household_links h WHERE h.active
    AND p_actor IN (h.owner_user_id,h.partner_user_id) ORDER BY h.created_at DESC LIMIT 1;
  SELECT * INTO a FROM public.accounts WHERE id=(p_entry->>'account_id')::uuid
    AND visible AND (user_id=p_actor OR (is_public AND user_id=partner)) FOR UPDATE;
  IF a.id IS NULL THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
  IF cat IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_categories
    WHERE id=cat AND user_id=a.user_id AND account_id=a.id) OR
    (subcat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.user_categories
      WHERE id=subcat AND user_id=a.user_id AND account_id=a.id AND parent_id=cat)) THEN
    RAISE EXCEPTION 'Invalid category' USING ERRCODE='22023';
  END IF;
  IF p_entry->>'trip_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trips
    WHERE id=(p_entry->>'trip_id')::uuid AND (user_id=p_actor OR (scope='household' AND user_id=partner))) THEN
    RAISE EXCEPTION 'Invalid trip' USING ERRCODE='42501';
  END IF;
  RETURN a;
END $$;
REVOKE ALL ON FUNCTION public.wallet_expense_account(uuid,jsonb) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wallet_post_expense(p_id uuid,p_entry jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  a public.accounts;
  t public.transactions;
  op public.wallet_expense_operations;
  partner uuid;
  suggested numeric;
  category_name text;
BEGIN
  IF actor IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  a := public.wallet_expense_account(actor,p_entry);
  SELECT * INTO op FROM public.wallet_expense_operations WHERE id=p_id;
  IF FOUND THEN
    IF op.actor_id<>actor OR op.kind<>'post' OR op.request<>p_entry OR op.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Expense operation conflicts with the receipt' USING ERRCODE='23505';
    END IF;
    RETURN op.after_row;
  END IF;
  IF coalesce((p_entry->>'split_requested')::boolean,false) THEN
    SELECT CASE WHEN h.owner_user_id=actor THEN h.partner_user_id ELSE h.owner_user_id END INTO partner
      FROM public.household_links h WHERE h.active AND actor IN (h.owner_user_id,h.partner_user_id)
      ORDER BY h.created_at DESC LIMIT 1;
    IF partner IS NULL OR coalesce((p_entry->>'is_private')::boolean,false) THEN
      RAISE EXCEPTION 'Split requires an active shared purchase' USING ERRCODE='22023';
    END IF;
  END IF;
  INSERT INTO public.transactions(id,user_id,account_id,category_id,subcategory_id,date,amount,description,
    is_private,wallet_private_source,split_requested,collaborator_id,lbp_change_received,trip_id)
  VALUES (p_id,actor,a.id,(p_entry->>'category_id')::uuid,nullif(p_entry->>'subcategory_id','')::uuid,
    (p_entry->>'date')::date,(p_entry->>'amount')::numeric,coalesce(p_entry->>'description',''),
    coalesce((p_entry->>'is_private')::boolean,false),coalesce((p_entry->>'wallet_private_source')::boolean,false),partner IS NOT NULL,partner,
    (p_entry->>'lbp_change_received')::numeric,(p_entry->>'trip_id')::uuid) RETURNING * INTO t;
  PERFORM public.wallet_apply_delta(a.id,CASE WHEN a.type='expense' THEN -t.amount ELSE t.amount END,
    'transaction',actor,t.id,NULL,t.description,t.date);
  IF partner IS NOT NULL THEN
    SELECT name INTO category_name FROM public.user_categories WHERE id=t.category_id;
    suggested := (p_entry->>'total_bill_amount')::numeric-t.amount;
    IF suggested<=0 THEN suggested:=NULL; END IF;
    INSERT INTO public.notifications(user_id,title,message,icon,notification_type,severity,source,
      priority,action_type,action_data,transaction_id)
    VALUES(partner,'Split Bill Request',CASE WHEN suggested IS NULL THEN 'Your portion of '||category_name
      ELSE 'Your share: $'||round(suggested,2)||' · Total: $'||round(t.amount+suggested,2) END,
      'split','transaction_pending','action','transaction','high','log_transaction',
      jsonb_build_object('transaction_id',t.id,'owner_amount',t.amount,'owner_description',t.description,
        'owner_category',category_name,'owner_date',t.date,'suggested_amount',suggested,
        'total_bill_amount',p_entry->'total_bill_amount'),t.id);
  END IF;
  INSERT INTO public.wallet_expense_operations VALUES(p_id,actor,t.id,'post',p_entry,NULL,to_jsonb(t),NULL);
  RETURN to_jsonb(t);
END $$;

CREATE OR REPLACE FUNCTION public.wallet_confirm_draft(p_id uuid,p_operation_id uuid,p_entry jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  a public.accounts;
  t public.transactions;
  old public.transactions;
  op public.wallet_expense_operations;
  delta numeric;
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  SELECT * INTO t FROM public.transactions WHERE id=p_id AND user_id=actor FOR UPDATE;
  IF NOT FOUND OR t.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO op FROM public.wallet_expense_operations WHERE id=p_operation_id;
  IF FOUND AND (op.actor_id<>actor OR op.transaction_id<>p_id OR op.kind<>'confirm') THEN
    RAISE EXCEPTION 'Operation already used' USING ERRCODE='23505';
  END IF;
  IF p_undo THEN
    IF op.id IS NULL THEN RAISE EXCEPTION 'Confirmation unavailable' USING ERRCODE='P0002'; END IF;
    IF op.reversed_at IS NOT NULL THEN RETURN to_jsonb(t); END IF;
    IF to_jsonb(t)<>op.after_row THEN RAISE EXCEPTION 'Expense changed since confirmation' USING ERRCODE='23505'; END IF;
    a:=public.wallet_expense_account(actor,op.request);
    old:=jsonb_populate_record(NULL::public.transactions,op.before_row);
    delta:=CASE WHEN a.type='expense' AND NOT t.is_debt_return THEN t.amount ELSE -t.amount END;
    PERFORM public.wallet_apply_delta(t.account_id,delta,'transaction_updated',actor,t.id,NULL,'Undo categorization',t.date);
    UPDATE public.transactions SET amount=old.amount,date=old.date,description=old.description,category_id=old.category_id,
      subcategory_id=old.subcategory_id,account_id=old.account_id,is_draft=true,scheduled_date=old.scheduled_date
      WHERE id=p_id RETURNING * INTO t;
    UPDATE public.wallet_expense_operations SET reversed_at=clock_timestamp() WHERE id=op.id;
    RETURN to_jsonb(t);
  END IF;
  IF op.id IS NOT NULL THEN
    IF op.request<>p_entry OR op.reversed_at IS NOT NULL THEN RAISE EXCEPTION 'Confirmation changed' USING ERRCODE='23505'; END IF;
    RETURN op.after_row;
  END IF;
  IF NOT t.is_draft THEN RAISE EXCEPTION 'Draft already posted' USING ERRCODE='23505'; END IF;
  PERFORM id FROM public.accounts WHERE id IN (t.account_id,(p_entry->>'account_id')::uuid) ORDER BY id FOR UPDATE;
  a:=public.wallet_expense_account(actor,p_entry);
  old:=t;
  UPDATE public.transactions SET amount=(p_entry->>'amount')::numeric,date=(p_entry->>'date')::date,
    description=coalesce(nullif(p_entry->>'description',''),t.voice_transcript,t.description,''),
    account_id=a.id,category_id=(p_entry->>'category_id')::uuid,subcategory_id=nullif(p_entry->>'subcategory_id','')::uuid,
    is_draft=false,scheduled_date=NULL WHERE id=t.id RETURNING * INTO t;
  delta:=CASE WHEN a.type='expense' AND NOT t.is_debt_return THEN -t.amount ELSE t.amount END;
  PERFORM public.wallet_apply_delta(a.id,delta,'draft_confirmed',actor,t.id,NULL,t.description,t.date);
  INSERT INTO public.wallet_expense_operations VALUES(p_operation_id,actor,t.id,'confirm',p_entry,to_jsonb(old),to_jsonb(t),NULL);
  RETURN to_jsonb(t);
END $$;

-- Only callable from another authorized receipt command. Refuse to undo an edited
-- expense or a purchase with dependents. Its ordinary editor owns those corrections.
CREATE OR REPLACE FUNCTION public.wallet_undo_post(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.transactions; op public.wallet_expense_operations; a public.accounts;
BEGIN
  SELECT * INTO op FROM public.wallet_expense_operations WHERE id=p_id AND actor_id=auth.uid() AND kind='post' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO STRICT t FROM public.transactions WHERE id=p_id AND user_id=auth.uid() FOR UPDATE;
  IF op.reversed_at IS NOT NULL THEN RETURN to_jsonb(t); END IF;
  IF (to_jsonb(t)-'receipt_url')<>(op.after_row-'receipt_url') OR t.split_completed_at IS NOT NULL OR EXISTS(SELECT 1 FROM public.debts WHERE transaction_id=p_id)
    OR EXISTS(SELECT 1 FROM public.transactions WHERE parent_transaction_id=p_id) THEN
    RAISE EXCEPTION 'Expense changed since posting' USING ERRCODE='23505';
  END IF;
  a:=public.wallet_expense_account(auth.uid(),op.request);
  IF t.split_requested THEN
    DELETE FROM public.notifications WHERE transaction_id=p_id AND user_id=t.collaborator_id AND notification_type='transaction_pending';
  END IF;
  UPDATE public.transactions SET deleted_at=clock_timestamp() WHERE id=p_id RETURNING * INTO t;
  PERFORM public.wallet_apply_delta(a.id,CASE WHEN a.type='expense' THEN t.amount ELSE -t.amount END,
    'transaction_deleted',auth.uid(),p_id,NULL,'Undo purchase',t.date);
  UPDATE public.wallet_expense_operations SET reversed_at=t.deleted_at WHERE id=p_id;
  RETURN to_jsonb(t);
END $$;
REVOKE ALL ON FUNCTION public.wallet_undo_post(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.wallet_post_expense(uuid,jsonb), public.wallet_confirm_draft(uuid,uuid,jsonb,boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wallet_post_expense(uuid,jsonb), public.wallet_confirm_draft(uuid,uuid,jsonb,boolean) TO authenticated;

-- Creating a paid draft changes expected cash. Serialize with counts and retain
-- the original response even if this draft has since been categorized.
CREATE OR REPLACE FUNCTION public.wallet_create_draft(p_id uuid,p_entry jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid(); a public.accounts; t public.transactions; op public.wallet_expense_operations;
  cat uuid:=(p_entry->>'category_id')::uuid; subcat uuid:=(p_entry->>'subcategory_id')::uuid;
  amount_value numeric:=(p_entry->>'amount')::numeric; status text:=p_entry->>'wallet_cash_status';
BEGIN
  IF actor IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  IF amount_value IS NULL OR amount_value=0 OR amount_value::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'Invalid draft amount' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  SELECT * INTO a FROM public.accounts WHERE id=(p_entry->>'account_id')::uuid AND visible AND
    (user_id=actor OR (is_public AND EXISTS(SELECT 1 FROM public.household_links h WHERE h.active AND
      ((h.owner_user_id=actor AND h.partner_user_id=accounts.user_id) OR (h.partner_user_id=actor AND h.owner_user_id=accounts.user_id))))) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO op FROM public.wallet_expense_operations WHERE id=p_id;
  IF FOUND THEN
    IF op.kind='draft' AND op.actor_id=actor AND op.request=p_entry THEN
      SELECT * INTO t FROM public.transactions WHERE id=p_id AND user_id=actor AND deleted_at IS NULL AND is_draft;
      IF FOUND THEN RETURN to_jsonb(t); END IF;
      RAISE EXCEPTION 'Draft has already been resolved' USING ERRCODE='23505';
    END IF;
    RAISE EXCEPTION 'Different request with that identity' USING ERRCODE='23505';
  END IF;
  IF (cat IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_categories WHERE id=cat AND user_id=a.user_id AND account_id=a.id)) OR
    (subcat IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_categories WHERE id=subcat AND user_id=a.user_id AND parent_id=cat AND account_id=a.id)) THEN
    RAISE EXCEPTION 'Category unavailable' USING ERRCODE='22023'; END IF;
  IF p_entry->>'trip_id' IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.trips trip WHERE trip.id=(p_entry->>'trip_id')::uuid
    AND (trip.user_id=actor OR (trip.scope='household' AND EXISTS(SELECT 1 FROM public.household_links h WHERE h.active AND
      ((h.owner_user_id=actor AND h.partner_user_id=trip.user_id) OR (h.partner_user_id=actor AND h.owner_user_id=trip.user_id)))))) THEN
    RAISE EXCEPTION 'Invalid trip' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.transactions(id,user_id,account_id,amount,category_id,subcategory_id,description,voice_transcript,confidence_score,
    trip_id,lbp_change_received,date,scheduled_date,is_draft,is_private,wallet_cash_status) VALUES
    (p_id,actor,a.id,amount_value,cat,subcat,coalesce(p_entry->>'description',''),p_entry->>'voice_transcript',
    (p_entry->>'confidence_score')::numeric,(p_entry->>'trip_id')::uuid,(p_entry->>'lbp_change_received')::numeric,
    coalesce((p_entry->>'date')::date,current_date),(p_entry->>'scheduled_date')::date,true,
    coalesce((p_entry->>'is_private')::boolean,false),CASE WHEN a.type='expense' AND p_entry->>'scheduled_date' IS NULL AND status='paid' THEN 'paid' ELSE 'review' END)
    RETURNING * INTO t;
  INSERT INTO public.wallet_expense_operations VALUES(p_id,actor,p_id,'draft',p_entry,NULL,to_jsonb(t),NULL);
  RETURN to_jsonb(t);
END $$;
REVOKE ALL ON FUNCTION public.wallet_create_draft(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wallet_create_draft(uuid,jsonb) TO authenticated;

-- Both expense editors and the Recycle Bin share this command. The old and new
-- amount, both account legs, dependent repayments and the receipt commit together.
CREATE OR REPLACE FUNCTION public.wallet_change_transaction(p_id uuid,p_action text,p_entry jsonb,
  p_operation_id uuid DEFAULT gen_random_uuid()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid(); prior public.transactions; edited public.transactions; child public.transactions;
  a public.accounts; b public.accounts; op public.wallet_expense_operations;
  old_effect numeric; new_effect numeric; factor integer; stamp timestamptz; target uuid; child_ids uuid[];
BEGIN
  IF actor IS NULL OR p_operation_id IS NULL OR p_action NOT IN ('edit','delete','restore') THEN
    RAISE EXCEPTION 'Invalid operation' USING ERRCODE='22023'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text,0));
  SELECT * INTO prior FROM public.transactions WHERE id=p_id AND user_id=actor FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry unavailable' USING ERRCODE='P0002'; END IF;
  SELECT * INTO op FROM public.wallet_expense_operations WHERE id=p_operation_id;
  IF FOUND THEN
    IF op.actor_id<>actor OR op.transaction_id<>p_id OR op.kind<>p_action OR op.request<>p_entry THEN
      RAISE EXCEPTION 'Operation already used' USING ERRCODE='23505'; END IF;
    RETURN op.after_row;
  END IF;
  IF p_entry ? 'undo_of' AND NOT EXISTS(SELECT 1 FROM public.wallet_expense_operations previous
    WHERE previous.id=(p_entry->>'undo_of')::uuid AND previous.actor_id=actor AND previous.transaction_id=p_id
      AND previous.kind='edit' AND previous.after_row=to_jsonb(prior)) THEN
    RAISE EXCEPTION 'Entry changed since that edit' USING ERRCODE='PT409';
  END IF;
  IF p_entry ? 'draft_only' AND (p_entry->>'draft_only')::boolean AND NOT prior.is_draft THEN
    RAISE EXCEPTION 'Draft unavailable' USING ERRCODE='P0002'; END IF;
  target:=coalesce((p_entry->>'account_id')::uuid,prior.account_id);
  PERFORM id FROM public.accounts WHERE id IN (prior.account_id,target,prior.collaborator_account_id) OR id IN
    (SELECT account_id FROM public.transactions WHERE parent_transaction_id=p_id) ORDER BY id FOR UPDATE;
  SELECT * INTO STRICT a FROM public.accounts WHERE id=prior.account_id;
  IF a.user_id<>actor AND NOT (a.visible AND a.is_public AND EXISTS(
    SELECT 1 FROM public.household_links h WHERE h.active AND actor IN(h.owner_user_id,h.partner_user_id)
      AND a.user_id IN(h.owner_user_id,h.partner_user_id))) THEN
    RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
  old_effect:=CASE WHEN a.type='expense' AND NOT coalesce(prior.is_debt_return,false) THEN -prior.amount ELSE prior.amount END;
  edited:=prior;
  IF p_action='edit' THEN
    IF prior.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Entry was deleted' USING ERRCODE='23505'; END IF;
    SELECT * INTO STRICT b FROM public.accounts WHERE id=target;
    IF target<>prior.account_id AND NOT (b.visible AND (b.user_id=actor OR (b.is_public AND EXISTS (
      SELECT 1 FROM public.household_links h WHERE h.active AND actor IN(h.owner_user_id,h.partner_user_id)
        AND b.user_id IN(h.owner_user_id,h.partner_user_id))))) THEN
      RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
    -- Only these whitelisted fields are copied back to the actual row.
    edited:=jsonb_populate_record(prior,p_entry);
    IF edited.amount IS NULL OR edited.amount::text IN ('NaN','Infinity','-Infinity') OR edited.date IS NULL OR edited.account_id IS NULL THEN
      RAISE EXCEPTION 'Invalid expense' USING ERRCODE='22023'; END IF;
    IF (p_entry ?| ARRAY['category_id','subcategory_id','account_id']) AND (
        (edited.category_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_categories WHERE id=edited.category_id AND account_id=b.id AND user_id=b.user_id))
        OR (edited.subcategory_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.user_categories WHERE id=edited.subcategory_id AND account_id=b.id AND parent_id=edited.category_id))) THEN
      RAISE EXCEPTION 'Invalid category for Wallet' USING ERRCODE='22023'; END IF;
    IF p_entry ? 'trip_id' AND edited.trip_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.trips t WHERE t.id=edited.trip_id AND
      (t.user_id=actor OR (t.scope='household' AND EXISTS(SELECT 1 FROM public.household_links h WHERE h.active AND
      actor IN(h.owner_user_id,h.partner_user_id) AND t.user_id IN(h.owner_user_id,h.partner_user_id))))) THEN
      RAISE EXCEPTION 'Invalid trip' USING ERRCODE='42501'; END IF;
    UPDATE public.transactions SET date=edited.date,amount=edited.amount,description=edited.description,
      account_id=target,category_id=edited.category_id,subcategory_id=edited.subcategory_id,trip_id=edited.trip_id,
      lbp_change_received=edited.lbp_change_received WHERE id=p_id RETURNING * INTO edited;
    IF NOT prior.is_draft THEN
      new_effect:=CASE WHEN b.type='expense' AND NOT coalesce(prior.is_debt_return,false) THEN -edited.amount ELSE edited.amount END;
      IF target<>prior.account_id THEN
        PERFORM public.wallet_apply_delta(a.id,-old_effect,'transaction_moved',actor,p_id,NULL,NULL,prior.date);
        PERFORM public.wallet_apply_delta(b.id,new_effect,'transaction_moved',actor,p_id,NULL,NULL,edited.date);
      ELSIF new_effect<>old_effect THEN
        PERFORM public.wallet_apply_delta(a.id,new_effect-old_effect,'transaction_updated',actor,p_id,NULL,NULL,edited.date);
      END IF;
    END IF;
  ELSIF (p_action='delete' AND prior.deleted_at IS NULL) OR (p_action='restore' AND prior.deleted_at IS NOT NULL) THEN
    factor:=CASE WHEN p_action='delete' THEN -1 ELSE 1 END;
    stamp:=CASE WHEN p_action='delete' THEN clock_timestamp() ELSE NULL END;
    -- Prior versions hid child rows without reversing their cash. Only reapply
    -- a child leg on restore if this command actually reversed it on delete.
    IF p_action='restore' THEN
      SELECT ARRAY(SELECT jsonb_array_elements_text(d.before_row->'reversed_children')::uuid)
        INTO child_ids FROM public.wallet_expense_operations d WHERE d.kind='delete' AND d.transaction_id=p_id
        AND (d.after_row->>'deleted_at')::timestamptz=prior.deleted_at AND d.before_row->>'deleted_at' IS NULL LIMIT 1;
    END IF;
    UPDATE public.transactions SET deleted_at=stamp WHERE id=p_id RETURNING * INTO edited;
    FOR child IN UPDATE public.transactions SET deleted_at=stamp WHERE parent_transaction_id=p_id AND
      ((p_action='delete' AND deleted_at IS NULL) OR (p_action='restore' AND deleted_at=prior.deleted_at)) RETURNING * LOOP
      IF NOT child.is_draft AND (p_action='delete' OR child.id=ANY(child_ids)) THEN
        SELECT * INTO STRICT b FROM public.accounts WHERE id=child.account_id;
        PERFORM public.wallet_apply_delta(b.id,factor*child.amount*(CASE WHEN b.type='expense' AND NOT coalesce(child.is_debt_return,false) THEN -1 ELSE 1 END),
          CASE WHEN factor=-1 THEN 'transaction_deleted' ELSE 'transaction_restored' END,actor,child.id,NULL,
          NULL,child.date);
        IF factor=-1 THEN child_ids:=array_append(child_ids,child.id); END IF;
      END IF;
    END LOOP;
    IF NOT prior.is_draft THEN
      PERFORM public.wallet_apply_delta(a.id,factor*old_effect,CASE WHEN factor=-1 THEN 'transaction_deleted' ELSE 'transaction_restored' END,actor,p_id,NULL,NULL,prior.date);
      IF prior.split_completed_at IS NOT NULL AND prior.collaborator_account_id IS NOT NULL AND prior.collaborator_amount IS NOT NULL THEN
        IF NOT EXISTS(SELECT 1 FROM public.household_links h WHERE h.active AND actor IN(h.owner_user_id,h.partner_user_id)
            AND prior.collaborator_id IN(h.owner_user_id,h.partner_user_id)) THEN
          RAISE EXCEPTION 'Split partner changed' USING ERRCODE='42501'; END IF;
        SELECT * INTO STRICT b FROM public.accounts WHERE id=prior.collaborator_account_id AND user_id=prior.collaborator_id;
        PERFORM public.wallet_apply_delta(b.id,factor*prior.collaborator_amount*(CASE WHEN b.type='expense' THEN -1 ELSE 1 END),
          CASE WHEN factor=-1 THEN 'split_deleted' ELSE 'transaction_restored' END,actor,p_id,NULL,NULL,prior.date);
      END IF;
    END IF;
  END IF;
  INSERT INTO public.wallet_expense_operations VALUES(p_operation_id,actor,p_id,p_action,p_entry,
    to_jsonb(prior)||jsonb_build_object('reversed_children',coalesce(child_ids,'{}')),to_jsonb(edited),NULL);
  RETURN to_jsonb(edited);
END $$;
REVOKE ALL ON FUNCTION public.wallet_change_transaction(uuid,text,jsonb,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wallet_change_transaction(uuid,text,jsonb,uuid) TO authenticated;
COMMIT;
