-- Owner-run migration. Apply 2026-11-03_balance-history-change-types.sql first.
-- Read-only preflight (verify the audit types, balance uniqueness and any existing triggers):
-- SELECT conrelid::regclass, pg_get_constraintdef(oid) FROM pg_constraint
-- WHERE conrelid IN ('public.account_balances'::regclass, 'public.account_balance_history'::regclass);
-- SELECT tgrelid::regclass, pg_get_triggerdef(oid) FROM pg_trigger WHERE NOT tgisinternal
-- AND tgrelid IN ('public.transfers'::regclass, 'public.account_balances'::regclass);
-- A trigger already posting transfer legs must be reconciled before installing.
BEGIN;

-- A missing balance row has no prior cash count.
ALTER TABLE public.account_balances ALTER COLUMN balance_set_at DROP NOT NULL;
ALTER TABLE public.transfers ADD COLUMN IF NOT EXISTS return_of uuid REFERENCES public.transfers(id);
ALTER TABLE public.transfers ADD COLUMN IF NOT EXISTS last_operation_id uuid;
CREATE INDEX IF NOT EXISTS transfers_returns_idx ON public.transfers(return_of) WHERE return_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wallet_transfer_operations (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  transfer_id uuid NOT NULL,
  action text NOT NULL,
  request jsonb NOT NULL,
  previous_receipt jsonb,
  receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.wallet_transfer_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_transfer_operations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wallet_apply_delta(
  p_account_id uuid, p_delta numeric, p_change_type text, p_actor_id uuid,
  p_transaction_id uuid DEFAULT NULL, p_transfer_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL, p_effective_date date DEFAULT CURRENT_DATE
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_owner uuid;
  balance_after numeric;
BEGIN
  SELECT user_id INTO STRICT account_owner FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF p_delta IS NULL OR p_delta::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Invalid balance movement' USING ERRCODE = '22023';
  END IF;
  IF p_delta = 0 THEN
    SELECT balance INTO balance_after FROM public.account_balances WHERE account_id = p_account_id;
    RETURN jsonb_build_object('previous_balance', coalesce(balance_after,0), 'new_balance', coalesce(balance_after,0));
  END IF;
  INSERT INTO public.account_balances(account_id, user_id, balance, balance_set_at)
    VALUES (p_account_id, account_owner, p_delta, NULL)
  ON CONFLICT (account_id) DO UPDATE SET balance = public.account_balances.balance + excluded.balance,
    updated_at = clock_timestamp()
  RETURNING balance INTO balance_after;
  INSERT INTO public.account_balance_history(account_id, user_id, previous_balance, new_balance,
    change_amount, change_type, transaction_id, transfer_id, reason, effective_date)
  VALUES (p_account_id, coalesce(p_actor_id,account_owner), balance_after - p_delta, balance_after,
    p_delta, p_change_type, p_transaction_id, p_transfer_id, p_reason, coalesce(p_effective_date,current_date));
  RETURN jsonb_build_object('previous_balance',balance_after-p_delta,'new_balance',balance_after);
END $$;
REVOKE ALL ON FUNCTION public.wallet_apply_delta(uuid,numeric,text,uuid,uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_apply_delta(uuid,numeric,text,uuid,uuid,uuid,text,date) TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_write_transfer(
  p_operation_id uuid, p_transfer_id uuid, p_action text, p_body jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  existing_op public.wallet_transfer_operations%ROWTYPE;
  target_op public.wallet_transfer_operations%ROWTYPE;
  prior public.transfers%ROWTYPE;
  item public.transfers%ROWTYPE;
  original public.transfers%ROWTYPE;
  source_account public.accounts%ROWTYPE;
  destination public.accounts%ROWTYPE;
  pair public.household_links%ROWTYPE;
  partner uuid;
  old_out numeric := 0;
  old_in numeric := 0;
  new_out numeric := 0;
  new_in numeric := 0;
  returned_total numeric;
  result jsonb;
  operation text := p_action;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR p_transfer_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create','edit','delete','undo','restore')
     OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>8192 OR length(p_body->>'description')>500 THEN
    RAISE EXCEPTION 'Invalid transfer operation' USING ERRCODE='22023';
  END IF;
  -- Stable across POST replays even before the transfer row exists.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 37));
  SELECT * INTO existing_op FROM public.wallet_transfer_operations WHERE id=p_operation_id;
  IF FOUND THEN
    IF existing_op.actor_id <> actor OR existing_op.transfer_id <> p_transfer_id OR
       existing_op.action <> p_action OR existing_op.request <> p_body THEN
      RAISE EXCEPTION 'Transfer operation already used' USING ERRCODE='23505';
    END IF;
    IF p_action='create' AND EXISTS (SELECT 1 FROM public.transfers WHERE id=p_transfer_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Transfer already reversed' USING ERRCODE='23505';
    END IF;
    RETURN existing_op.receipt;
  END IF;

  IF p_action='create' THEN
    item.id := p_transfer_id;
    item.user_id := actor;
    item.from_account_id := (p_body->>'from_account_id')::uuid;
    item.to_account_id := (p_body->>'to_account_id')::uuid;
    item.amount := (p_body->>'amount')::numeric;
    item.description := coalesce(p_body->>'description','');
    item.date := coalesce((p_body->>'date')::date,current_date);
    item.transfer_type := coalesce(p_body->>'transfer_type','self');
    item.to_amount := (p_body->>'to_amount')::numeric;
    item.returned_amount := coalesce((p_body->>'returned_amount')::numeric,0);
    item.fee_amount := coalesce((p_body->>'fee_amount')::numeric,0);
    item.return_of := (p_body->>'return_of')::uuid;
  ELSE
    SELECT * INTO prior FROM public.transfers WHERE id=p_transfer_id AND user_id=actor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found' USING ERRCODE='P0002'; END IF;
    item := prior;
  END IF;

  IF item.from_account_id = item.to_account_id THEN RAISE EXCEPTION 'Choose different accounts' USING ERRCODE='22023'; END IF;
  PERFORM id FROM public.accounts WHERE id IN (item.from_account_id,item.to_account_id) ORDER BY id FOR UPDATE;
  SELECT * INTO STRICT source_account FROM public.accounts WHERE id=item.from_account_id;
  SELECT * INTO STRICT destination FROM public.accounts WHERE id=item.to_account_id;
  IF p_action <> 'create' THEN
    SELECT * INTO STRICT prior FROM public.transfers WHERE id=p_transfer_id AND user_id=actor FOR UPDATE;
    item := prior;
    IF p_action='delete' AND prior.deleted_at IS NOT NULL THEN
      RETURN jsonb_build_object('alreadyDeleted',true,'id',prior.id);
    END IF;
    IF p_body ? 'expected_updated_at' AND (p_body->>'expected_updated_at')::timestamptz IS DISTINCT FROM item.updated_at THEN
      RAISE EXCEPTION 'Transfer changed; reopen its receipt' USING ERRCODE='40001';
    END IF;
    IF p_action='undo' THEN
      SELECT * INTO target_op FROM public.wallet_transfer_operations
      WHERE id=(p_body->>'reverses_operation')::uuid AND transfer_id=p_transfer_id AND actor_id=actor;
      IF NOT FOUND OR target_op.id IS DISTINCT FROM item.last_operation_id OR target_op.action='undo' THEN
        RAISE EXCEPTION 'Transfer changed; reopen its receipt' USING ERRCODE='40001';
      END IF;
      IF target_op.action='create' THEN operation := 'delete';
      ELSE
        item := jsonb_populate_record(NULL::public.transfers,target_op.previous_receipt);
        operation := 'restore';
      END IF;
    ELSIF p_action='restore' THEN
      IF prior.deleted_at IS NULL OR prior.deleted_at IS DISTINCT FROM (p_body->>'expected_deleted_at')::timestamptz THEN
        RAISE EXCEPTION 'Transfer is no longer in this deletion' USING ERRCODE='40001';
      END IF;
      -- An older delete wrote two independent legs. Restore only the inverse
      -- the history actually proves, including each account's native units.
      IF prior.last_operation_id IS NULL AND NOT (
        EXISTS(SELECT 1 FROM public.account_balance_history h WHERE h.transfer_id=prior.id AND h.account_id=prior.from_account_id
          AND h.change_type='transfer_deleted' AND h.created_at>=prior.deleted_at
          AND h.change_amount=prior.amount-CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END)
        AND EXISTS(SELECT 1 FROM public.account_balance_history h WHERE h.transfer_id=prior.id AND h.account_id=prior.to_account_id
          AND h.change_type='transfer_deleted' AND h.created_at>=prior.deleted_at
          AND h.change_amount=-coalesce(prior.to_amount,prior.amount-CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END))
      ) THEN RAISE EXCEPTION 'Original reversal requires review' USING ERRCODE='40001'; END IF;
      item.deleted_at:=NULL;
    ELSIF p_action='edit' THEN
      IF prior.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Transfer not found' USING ERRCODE='P0002'; END IF;
      item.amount := coalesce((p_body->>'amount')::numeric,prior.amount);
      item.date := coalesce((p_body->>'date')::date,prior.date);
      item.description := coalesce(p_body->>'description',prior.description);
      item.fee_amount := coalesce((p_body->>'fee_amount')::numeric,prior.fee_amount,0);
      item.returned_amount := coalesce((p_body->>'returned_amount')::numeric,prior.returned_amount,0);
      IF p_body ? 'to_amount' THEN item.to_amount := (p_body->>'to_amount')::numeric;
      ELSIF p_body ? 'amount' AND prior.to_amount IS NOT NULL THEN
        item.to_amount := round(item.amount*prior.exchange_rate,2);
      END IF;
    END IF;
    IF prior.deleted_at IS NULL THEN
      old_out := prior.amount - CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END;
      old_in := coalesce(prior.to_amount,old_out);
    END IF;
  END IF;

  IF source_account.user_id <> actor OR destination.user_id <> actor OR item.transfer_type='household' THEN
    SELECT * INTO pair FROM public.household_links WHERE active AND actor IN (owner_user_id,partner_user_id)
      ORDER BY created_at DESC LIMIT 1 FOR SHARE;
    partner := CASE WHEN pair.owner_user_id=actor THEN pair.partner_user_id ELSE pair.owner_user_id END;
  END IF;
  IF NOT source_account.visible OR NOT destination.visible OR
     (source_account.user_id <> actor AND (source_account.user_id IS DISTINCT FROM partner OR NOT source_account.is_public)) OR
     (destination.user_id <> actor AND (destination.user_id IS DISTINCT FROM partner OR
       (item.transfer_type <> 'household' AND NOT destination.is_public))) THEN
    RAISE EXCEPTION 'Account not available' USING ERRCODE='P0002';
  END IF;
  IF item.transfer_type='household' THEN
    IF destination.user_id IS DISTINCT FROM partner OR partner IS NULL OR
       (p_body ? 'recipient_user_id' AND (p_body->>'recipient_user_id')::uuid IS DISTINCT FROM partner) THEN
      RAISE EXCEPTION 'Destination must belong to your partner' USING ERRCODE='22023';
    END IF;
    item.recipient_user_id := partner;
    item.household_link_id := pair.id;
  END IF;
  IF operation IN ('create','edit') THEN
    IF item.amount IS NULL OR item.amount<=0 OR item.amount::text IN ('Infinity','NaN') OR
      item.to_amount::text IN ('Infinity','NaN') OR item.transfer_type NOT IN ('self','household') OR
      item.to_amount<=0 OR item.fee_amount<0 OR item.returned_amount<0 OR item.fee_amount+item.returned_amount>item.amount THEN
      RAISE EXCEPTION 'Invalid transfer amounts' USING ERRCODE='22023';
    END IF;
    IF (item.transfer_type='household' AND (source_account.currency<>destination.currency OR item.to_amount IS NOT NULL)) OR
       (source_account.currency<>destination.currency AND item.to_amount IS NULL) OR
       (source_account.currency=destination.currency AND item.to_amount IS NOT NULL AND item.to_amount<>item.amount) THEN
      RAISE EXCEPTION 'Unsupported transfer currencies' USING ERRCODE='22023';
    END IF;
    IF (operation='create' AND (item.returned_amount<>0 OR item.fee_amount<>0)) OR
       (operation='edit' AND item.returned_amount IS DISTINCT FROM coalesce(prior.returned_amount,0)) OR
       (operation='edit' AND item.fee_amount IS DISTINCT FROM coalesce(prior.fee_amount,0)) THEN
      RAISE EXCEPTION 'Record returned cash or a fee separately' USING ERRCODE='22023';
    END IF;
    IF item.to_amount IS NOT NULL THEN item.exchange_rate := item.to_amount/item.amount; END IF;
  END IF;

  IF operation='delete' THEN item.deleted_at := coalesce(item.deleted_at,clock_timestamp()); END IF;
  IF item.return_of IS NOT NULL AND item.deleted_at IS NULL THEN
    SELECT * INTO original FROM public.transfers WHERE id=item.return_of AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND OR original.transfer_type<>'household' OR original.recipient_user_id<>actor OR original.return_of IS NOT NULL OR
      original.from_account_id<>item.to_account_id OR original.to_account_id<>item.from_account_id OR item.transfer_type<>'household' THEN
      RAISE EXCEPTION 'Return does not match this handoff' USING ERRCODE='22023';
    END IF;
    SELECT coalesce(sum(amount),0) INTO returned_total FROM public.transfers
      WHERE return_of=original.id AND deleted_at IS NULL AND id<>item.id;
    IF item.amount+returned_total>original.amount-coalesce(original.returned_amount,0) THEN
      RAISE EXCEPTION 'Amount exceeds outstanding handoff' USING ERRCODE='22023';
    END IF;
  ELSIF item.return_of IS NULL AND operation<>'create' THEN
    SELECT coalesce(sum(amount),0) INTO returned_total FROM public.transfers WHERE return_of=item.id AND deleted_at IS NULL;
    IF returned_total>0 AND (item.deleted_at IS NOT NULL OR item.amount-coalesce(item.returned_amount,0)<returned_total) THEN
      RAISE EXCEPTION 'Reverse the linked return first' USING ERRCODE='40001';
    END IF;
  END IF;
  item.updated_at := clock_timestamp();
  item.last_operation_id := p_operation_id;
  IF p_action='create' THEN
    INSERT INTO public.transfers(id,user_id,from_account_id,to_account_id,amount,to_amount,exchange_rate,description,date,
      transfer_type,recipient_user_id,household_link_id,fee_amount,returned_amount,return_of,updated_at,last_operation_id)
      VALUES(item.id,actor,item.from_account_id,item.to_account_id,item.amount,item.to_amount,item.exchange_rate,item.description,item.date,
        item.transfer_type,item.recipient_user_id,item.household_link_id,item.fee_amount,item.returned_amount,item.return_of,item.updated_at,p_operation_id)
      RETURNING * INTO item;
  ELSE
    UPDATE public.transfers SET amount=item.amount,to_amount=item.to_amount,exchange_rate=item.exchange_rate,
      description=item.description,date=item.date,fee_amount=item.fee_amount,returned_amount=item.returned_amount,
      deleted_at=item.deleted_at,updated_at=item.updated_at,last_operation_id=p_operation_id
      WHERE id=item.id RETURNING * INTO item;
  END IF;
  IF item.deleted_at IS NULL THEN
    new_out := item.amount - CASE WHEN item.transfer_type='household' THEN coalesce(item.returned_amount,0) ELSE 0 END;
    new_in := coalesce(item.to_amount,new_out);
  END IF;
  PERFORM public.wallet_apply_delta(item.from_account_id,old_out-new_out,
    CASE operation WHEN 'create' THEN 'transfer_out' WHEN 'delete' THEN 'transfer_deleted' ELSE 'transfer_updated' END,
    actor,NULL,item.id,NULL,item.date);
  PERFORM public.wallet_apply_delta(item.to_account_id,new_in-old_in,
    CASE operation WHEN 'create' THEN 'transfer_in' WHEN 'delete' THEN 'transfer_deleted' ELSE 'transfer_updated' END,
    actor,NULL,item.id,NULL,item.date);
  result := to_jsonb(item) || jsonb_build_object(
    'from_account',jsonb_build_object('id',source_account.id,'user_id',source_account.user_id,'name',source_account.name,'type',source_account.type,'currency',source_account.currency),
    'to_account',jsonb_build_object('id',destination.id,'user_id',destination.user_id,'name',destination.name,'type',destination.type,'currency',destination.currency));
  INSERT INTO public.wallet_transfer_operations(id,actor_id,transfer_id,action,request,previous_receipt,receipt)
    VALUES(p_operation_id,actor,item.id,p_action,p_body,CASE WHEN p_action<>'create' THEN to_jsonb(prior) END,result);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.wallet_write_transfer(uuid,uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wallet_write_transfer(uuid,uuid,text,jsonb) TO authenticated;

-- Receipts belong to the payer. Their private purchases never travel on a partner's transfer response.
CREATE TABLE IF NOT EXISTS public.wallet_transfer_purchases (
  id uuid PRIMARY KEY,
  transfer_id uuid NOT NULL REFERENCES public.transfers(id),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id),
  actor_id uuid NOT NULL,
  request jsonb NOT NULL,
  created_purchase boolean NOT NULL,
  reversed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_transfer_purchase_active
  ON public.wallet_transfer_purchases(transfer_id,transaction_id) WHERE reversed_at IS NULL;
ALTER TABLE public.wallet_transfer_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_transfer_purchases FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.wallet_handoff_purchases(p_transfer_id uuid,p_before date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handoff public.transfers; wallet uuid; actor uuid := auth.uid(); candidates jsonb; linked jsonb;
BEGIN
  SELECT * INTO handoff FROM public.transfers WHERE id=p_transfer_id AND deleted_at IS NULL
    AND transfer_type='household' AND actor IN (recipient_user_id,user_id);
  IF handoff.id IS NULL THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='P0002'; END IF;
  wallet := CASE WHEN handoff.recipient_user_id=actor THEN handoff.to_account_id ELSE handoff.from_account_id END;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.date DESC,t.id),'[]') INTO candidates FROM
    (SELECT id,date,amount,description FROM public.transactions WHERE user_id=actor AND account_id=wallet AND deleted_at IS NULL
       AND NOT is_draft AND NOT is_debt_return AND amount>0 AND date<=coalesce(p_before,current_date)
       AND NOT EXISTS(SELECT 1 FROM public.wallet_transfer_purchases l WHERE l.transfer_id=p_transfer_id AND l.transaction_id=transactions.id AND l.reversed_at IS NULL)
       ORDER BY date DESC,id LIMIT 100) t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('link_id',l.id,'id',t.id,'date',t.date,'amount',t.amount,
    'description',t.description,'created_purchase',l.created_purchase) ORDER BY t.date DESC,t.id),'[]') INTO linked
    FROM public.wallet_transfer_purchases l JOIN public.transactions t ON t.id=l.transaction_id
    WHERE l.transfer_id=p_transfer_id AND l.actor_id=actor AND l.reversed_at IS NULL AND t.deleted_at IS NULL;
  RETURN jsonb_build_object('candidates',candidates,'linked',linked,
    'seen_at',(SELECT acknowledged_at FROM public.transfer_acknowledgements
      WHERE transfer_id=handoff.id AND user_id=handoff.recipient_user_id),
    'categories',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name),'[]')
      FROM public.user_categories c WHERE c.user_id=actor AND c.account_id=wallet AND c.visible AND c.parent_id IS NULL),
    'returns',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'date',r.date,'amount',r.amount) ORDER BY r.date),'[]')
      FROM public.transfers r WHERE r.return_of=handoff.id AND r.deleted_at IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.wallet_handoff_purchase(p_transfer_id uuid,p_id uuid,p_entry jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handoff public.transfers; wallet public.accounts; actor uuid := auth.uid(); op public.wallet_transfer_purchases;
  purchase uuid; new_expense boolean := p_entry ? 'amount'; entry jsonb; pair uuid;
BEGIN
  IF actor IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,17));
  SELECT * INTO handoff FROM public.transfers WHERE id=p_transfer_id AND transfer_type='household'
    AND actor IN (recipient_user_id,user_id) AND (deleted_at IS NULL OR p_undo);
  IF handoff.id IS NULL THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='P0002'; END IF;
  pair := CASE WHEN actor=handoff.user_id THEN handoff.recipient_user_id ELSE handoff.user_id END;
  IF NOT EXISTS(SELECT 1 FROM public.household_links WHERE id=handoff.household_link_id AND active
       AND actor IN (owner_user_id,partner_user_id) AND pair IN (owner_user_id,partner_user_id)) THEN
    RAISE EXCEPTION 'Household changed' USING ERRCODE='42501';
  END IF;
  SELECT * INTO wallet FROM public.accounts WHERE id=CASE WHEN handoff.recipient_user_id=actor THEN handoff.to_account_id ELSE handoff.from_account_id END
    AND user_id=actor AND visible AND type='expense' FOR UPDATE;
  IF wallet.id IS NULL THEN RAISE EXCEPTION 'Payer Wallet unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO op FROM public.wallet_transfer_purchases WHERE id=p_id FOR UPDATE;
  IF op.id IS NOT NULL THEN
    IF op.actor_id<>actor OR op.transfer_id<>p_transfer_id OR (NOT p_undo AND (op.request<>p_entry OR op.reversed_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'Purchase link changed' USING ERRCODE='23505';
    END IF;
    IF p_undo AND op.reversed_at IS NULL THEN
      IF op.created_purchase THEN PERFORM public.wallet_undo_post(op.transaction_id); END IF;
      UPDATE public.wallet_transfer_purchases SET reversed_at=clock_timestamp() WHERE id=p_id;
    END IF;
    RETURN jsonb_build_object('id',p_id,'transaction_id',op.transaction_id);
  END IF;
  IF p_undo THEN RAISE EXCEPTION 'Purchase link unavailable' USING ERRCODE='P0002'; END IF;
  IF new_expense THEN
    IF p_entry ? 'transaction_id' OR coalesce((p_entry->>'amount')::numeric,0)<=0 THEN
      RAISE EXCEPTION 'Invalid purchase' USING ERRCODE='22023';
    END IF;
    entry := jsonb_build_object('account_id',wallet.id,'category_id',p_entry->>'category_id','date',p_entry->>'date',
      'amount',p_entry->'amount','description',coalesce(p_entry->>'description',''),'is_private',true);
    -- The expense runbook supplies the canonical poster and exact inverse.
    PERFORM public.wallet_post_expense(p_id,entry);
    purchase := p_id;
  ELSE
    SELECT id INTO purchase FROM public.transactions WHERE id=(p_entry->>'transaction_id')::uuid
      AND user_id=actor AND account_id=wallet.id AND deleted_at IS NULL AND NOT is_draft AND NOT is_debt_return AND amount>0 FOR SHARE;
    IF purchase IS NULL THEN RAISE EXCEPTION 'Purchase unavailable' USING ERRCODE='P0002'; END IF;
  END IF;
  INSERT INTO public.wallet_transfer_purchases VALUES(p_id,p_transfer_id,purchase,actor,p_entry,new_expense,NULL);
  RETURN jsonb_build_object('id',p_id,'transaction_id',purchase);
END $$;
REVOKE ALL ON FUNCTION public.wallet_handoff_purchase(uuid,uuid,jsonb,boolean),public.wallet_handoff_purchases(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wallet_handoff_purchase(uuid,uuid,jsonb,boolean),public.wallet_handoff_purchases(uuid,date) TO authenticated;
COMMIT;
