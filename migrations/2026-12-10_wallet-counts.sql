-- Owner-run SQL Editor migration. Requires 2026-12-10_wallet-expenses.sql and
-- the migration supplying wallet_apply_delta. No historical balances are rewritten.
BEGIN;

CREATE TABLE IF NOT EXISTS public.wallet_cash_revisions (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.wallet_cash_counts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  local_date date NOT NULL,
  previous_date date,
  previous_set_at timestamptz,
  previous_row boolean NOT NULL,
  opening boolean NOT NULL,
  revision bigint NOT NULL,
  posted numeric NOT NULL,
  expected numeric NOT NULL,
  counted numeric NOT NULL,
  included_transactions uuid[] NOT NULL,
  included_transfers uuid[] NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE INDEX IF NOT EXISTS wallet_cash_counts_account_at ON public.wallet_cash_counts(account_id, at DESC);
CREATE TABLE IF NOT EXISTS public.wallet_count_explanations (
  id uuid PRIMARY KEY,
  check_id uuid NOT NULL REFERENCES public.wallet_cash_counts(id),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  source_type text NOT NULL CHECK (source_type IN ('expense','transfer')),
  source_id uuid NOT NULL,
  source_date date NOT NULL,
  covered numeric NOT NULL CHECK (covered <> 0),
  wallet_delta numeric NOT NULL,
  created_source boolean NOT NULL,
  created_draft boolean NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_count_explanations_active_source
  ON public.wallet_count_explanations(account_id,source_type,source_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_count_explanations_count ON public.wallet_count_explanations(check_id);
ALTER TABLE public.wallet_cash_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_cash_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_count_explanations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_cash_revisions,public.wallet_cash_counts,public.wallet_count_explanations FROM public,anon,authenticated;

-- Every change that can affect cash invalidates the viewed version, including
-- replacing two equal-value drafts. The account lock also serializes count commands.
CREATE OR REPLACE FUNCTION public.wallet_bump_cash_revision() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
DECLARE account_key uuid; touched uuid[];
BEGIN
  IF TG_OP <> 'INSERT' THEN touched := ARRAY[OLD.account_id]; END IF;
  IF TG_OP <> 'DELETE' THEN touched := array_append(touched,NEW.account_id); END IF;
  FOR account_key IN SELECT DISTINCT x FROM unnest(touched) x WHERE x IS NOT NULL ORDER BY x LOOP
    PERFORM id FROM public.accounts WHERE id=account_key FOR UPDATE;
    IF FOUND THEN
      INSERT INTO public.wallet_cash_revisions(account_id,version) VALUES(account_key,1)
      ON CONFLICT(account_id) DO UPDATE SET version=wallet_cash_revisions.version+1;
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER wallet_cash_transactions_revision AFTER INSERT OR UPDATE OR DELETE ON public.transactions
FOR EACH ROW EXECUTE FUNCTION public.wallet_bump_cash_revision();
CREATE OR REPLACE TRIGGER wallet_cash_balance_revision AFTER INSERT OR UPDATE OR DELETE ON public.account_balances
FOR EACH ROW EXECUTE FUNCTION public.wallet_bump_cash_revision();

-- Shared account visibility follows accountAccess.ts. Only the account owner
-- can attach a private spending source to a count.
CREATE OR REPLACE FUNCTION public.wallet_count_access(p_account uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM public.accounts a WHERE a.id=p_account AND a.visible AND
 (a.user_id=auth.uid() OR (a.is_public AND EXISTS(SELECT 1 FROM public.household_links h WHERE h.active AND
 ((h.owner_user_id=auth.uid() AND h.partner_user_id=a.user_id) OR (h.partner_user_id=auth.uid() AND h.owner_user_id=a.user_id))))))
$$;
CREATE OR REPLACE FUNCTION public.wallet_count_summary(p_count public.wallet_cash_counts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 SELECT jsonb_build_object('id',p_count.id,'at',coalesce(p_count.result->>'observed_at',p_count.at::text),'recorded_at',p_count.at,
   'date',p_count.local_date,'previous_date',p_count.previous_date,'expected',p_count.expected,
   'counted',p_count.counted,'opening',p_count.opening,'undone',p_count.undone_at IS NOT NULL,
   'difference',p_count.counted-p_count.expected,'remaining',CASE WHEN p_count.opening OR p_count.undone_at IS NOT NULL THEN 0
    ELSE p_count.counted-p_count.expected-coalesce((SELECT sum(e.covered) FROM public.wallet_count_explanations e
       WHERE e.check_id=p_count.id AND e.undone_at IS NULL),0) END)
$$;
CREATE OR REPLACE FUNCTION public.wallet_count_candidates(p_count public.wallet_cash_counts)
RETURNS TABLE(kind text,source_id uuid,date date,description text,amount numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
 WITH sources AS (
   SELECT 'existing_expense'::text kind,'expense'::text source_type,t.id,t.date,t.description,
     CASE WHEN t.is_debt_return THEN t.amount ELSE -t.amount END AS amount
   FROM public.transactions t
   WHERE t.account_id=p_count.account_id AND t.user_id=auth.uid() AND t.deleted_at IS NULL AND t.amount<>0 AND
     (NOT t.is_draft OR (t.amount>0 AND t.scheduled_date IS NULL AND NOT t.is_debt_return AND t.wallet_cash_status IS DISTINCT FROM 'review'))
     AND NOT (t.id=ANY(p_count.included_transactions))
   UNION ALL
   SELECT 'transfer','transfer',tr.id,tr.date,coalesce(nullif(tr.description,''),'Transfer'),
     CASE WHEN tr.from_account_id=p_count.account_id THEN -(tr.amount-CASE WHEN tr.transfer_type='household' THEN coalesce(tr.returned_amount,0) ELSE 0 END)
     ELSE coalesce(tr.to_amount,tr.amount-CASE WHEN tr.transfer_type='household' THEN coalesce(tr.returned_amount,0) ELSE 0 END) END
   FROM public.transfers tr WHERE p_count.account_id IN (tr.from_account_id,tr.to_account_id)
     AND auth.uid() IN (tr.user_id,tr.recipient_user_id) AND tr.deleted_at IS NULL AND NOT (tr.id=ANY(p_count.included_transfers))
 )
 SELECT s.kind,s.id,s.date,s.description,s.amount FROM sources s
 WHERE s.date BETWEEN coalesce(p_count.previous_date,p_count.local_date) AND p_count.local_date
 AND sign(s.amount)=sign(p_count.counted-p_count.expected)
 AND NOT EXISTS(SELECT 1 FROM public.wallet_count_explanations e WHERE e.account_id=p_count.account_id AND
   e.source_id=s.id AND e.source_type=s.source_type AND e.undone_at IS NULL)
$$;
CREATE OR REPLACE FUNCTION public.wallet_count_state(p_account_id uuid,p_check_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.accounts; c public.wallet_cash_counts; latest jsonb; opens jsonb;
 v bigint; posted numeric; paid numeric; had boolean; link_list jsonb:='[]'; choices jsonb:='[]';
BEGIN
 IF NOT public.wallet_count_access(p_account_id) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='PT404'; END IF;
 SELECT * INTO STRICT a FROM public.accounts WHERE id=p_account_id;
 SELECT version INTO v FROM public.wallet_cash_revisions WHERE account_id=a.id;
 SELECT balance INTO posted FROM public.account_balances WHERE account_id=a.id;
 had:=FOUND;
 SELECT coalesce(sum(amount),0) INTO paid FROM public.transactions WHERE account_id=a.id AND a.type='expense'
  AND deleted_at IS NULL AND is_draft AND scheduled_date IS NULL AND NOT is_debt_return
  AND amount>0 AND wallet_cash_status IS DISTINCT FROM 'review';
 SELECT public.wallet_count_summary(w) INTO latest FROM public.wallet_cash_counts w WHERE account_id=a.id AND undone_at IS NULL ORDER BY at DESC,id DESC LIMIT 1;
 SELECT coalesce(jsonb_agg(s ORDER BY at DESC),'[]') INTO opens FROM (
  SELECT public.wallet_count_summary(w) s,w.at FROM public.wallet_cash_counts w WHERE w.account_id=a.id AND NOT opening AND undone_at IS NULL AND counted<>expected) q
  WHERE (s->>'remaining')::numeric<>0;
 IF p_check_id IS NOT NULL THEN
  SELECT * INTO c FROM public.wallet_cash_counts WHERE id=p_check_id AND account_id=a.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Count unavailable' USING ERRCODE='PT404'; END IF;
  IF a.user_id=auth.uid() THEN
   SELECT coalesce(jsonb_agg(jsonb_build_object('operation_id',e.id,'kind',e.request->>'kind','source_id',e.source_id,'date',e.source_date,
     'description',coalesce(nullif(t.description,''),nullif(tr.description,''),CASE WHEN e.source_type='transfer' THEN 'Transfer' ELSE 'Purchase' END),
     'covered',e.covered,'wallet_delta',e.wallet_delta,'undone',e.undone_at IS NOT NULL) ORDER BY e.source_date,e.id),'[]')
    INTO link_list FROM public.wallet_count_explanations e
    LEFT JOIN public.transactions t ON e.source_type='expense' AND e.source_id=t.id AND t.user_id=auth.uid()
    LEFT JOIN public.transfers tr ON e.source_type='transfer' AND e.source_id=tr.id AND auth.uid() IN (tr.user_id,tr.recipient_user_id)
    WHERE e.check_id=c.id;
   IF NOT c.opening AND c.undone_at IS NULL AND (public.wallet_count_summary(c)->>'remaining')::numeric<>0 THEN
    SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.date DESC,t.source_id),'[]') INTO choices FROM public.wallet_count_candidates(c) t;
   END IF;
  END IF;
 END IF;
 RETURN jsonb_build_object('wallet_revision',coalesce(v,0)::text,'initialized',had,'posted_balance',coalesce(posted,0),
  'expected_cash',round(coalesce(posted,0)-paid,2),'paid_draft_total',round(paid,2),'last_count',latest,'open_differences',opens,
  'count',CASE WHEN c.id IS NOT NULL THEN public.wallet_count_summary(c) END,'links',link_list,'candidates',choices);
END $$;

CREATE OR REPLACE FUNCTION public.wallet_save_count(p_account_id uuid,p_request jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.accounts; c public.wallet_cash_counts; prev public.wallet_cash_counts; b public.account_balances;
 state jsonb; receipt jsonb; op uuid:=(p_request->>'check_id')::uuid; d date; observed timestamptz;
 actual numeric; expected numeric; posted numeric; delta numeric; stamp timestamptz;
 existing_row boolean; known_tx uuid[]:='{}'; known_tr uuid[]:='{}';
BEGIN
 IF NOT public.wallet_count_access(p_account_id) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='PT404'; END IF;
 SELECT * INTO STRICT a FROM public.accounts WHERE id=p_account_id FOR UPDATE;
 SELECT * INTO c FROM public.wallet_cash_counts WHERE id=op;
 IF c.id IS NOT NULL AND (c.account_id<>a.id OR c.actor_id<>auth.uid()) THEN RAISE EXCEPTION 'Check ID unavailable' USING ERRCODE='PT409'; END IF;
 IF p_undo THEN
  IF c.id IS NULL THEN RAISE EXCEPTION 'Count unavailable' USING ERRCODE='PT404'; END IF;
  IF c.undone_at IS NOT NULL THEN RETURN jsonb_build_object('undone',true,'replay',true); END IF;
  IF EXISTS(SELECT 1 FROM public.wallet_cash_counts x WHERE x.account_id=a.id AND x.undone_at IS NULL AND x.at>c.at)
    OR EXISTS(SELECT 1 FROM public.wallet_count_explanations e WHERE e.check_id=c.id AND e.undone_at IS NULL)
    THEN RAISE EXCEPTION 'Undo newer counts or explanations first' USING ERRCODE='PT409'; END IF;
  SELECT * INTO STRICT b FROM public.account_balances WHERE account_id=a.id FOR UPDATE;
  IF b.balance_set_at<>c.at THEN RAISE EXCEPTION 'A newer balance check exists' USING ERRCODE='PT409'; END IF;
  delta:=c.counted-c.expected;
  IF NOT c.previous_row AND b.balance=delta AND NOT EXISTS(SELECT 1 FROM public.account_balance_history
      WHERE account_id=a.id AND created_at>c.at AND id<>c.id) THEN
   DELETE FROM public.account_balances WHERE account_id=a.id;
  ELSE
   UPDATE public.account_balances SET balance=balance-delta,balance_set_at=c.previous_set_at,updated_at=clock_timestamp() WHERE account_id=a.id;
  END IF;
  INSERT INTO public.account_balance_history(account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,effective_date)
    VALUES(a.id,auth.uid(),b.balance,b.balance-delta,-delta,'correction','Cash count undone',c.local_date);
  UPDATE public.wallet_cash_counts SET undone_at=clock_timestamp() WHERE id=c.id;
  RETURN jsonb_build_object('undone',true,'delta',-delta);
 END IF;
 IF c.id IS NOT NULL THEN
  IF c.request<>p_request OR c.undone_at IS NOT NULL THEN RAISE EXCEPTION 'Check changed or already undone' USING ERRCODE='PT409'; END IF;
  RETURN c.result||'{"replay":true}'::jsonb;
 END IF;
 state:=public.wallet_count_state(a.id);
 posted:=(state->>'posted_balance')::numeric;expected:=(state->>'expected_cash')::numeric;
 IF p_request->>'seen_revision' IS DISTINCT FROM state->>'wallet_revision'
    OR (p_request->>'seen_posted')::numeric IS DISTINCT FROM round(posted,2)
    OR (p_request->>'seen_expected')::numeric IS DISTINCT FROM expected THEN
  RETURN state||jsonb_build_object('code','changed','error','Wallet changed');
 END IF;
 IF op IS NULL OR p_request->>'mode' IS NULL OR p_request->>'mode' NOT IN ('match','correct') THEN RAISE EXCEPTION 'Invalid check' USING ERRCODE='PT400'; END IF;
 d:=(p_request->>'local_date')::date;
 actual:=CASE WHEN p_request->>'mode'='match' THEN expected ELSE (p_request->>'counted')::numeric END;
 IF d IS NULL OR actual IS NULL OR abs(actual)>1e12 OR actual<>round(actual,2) THEN RAISE EXCEPTION 'Invalid cash count' USING ERRCODE='PT400'; END IF;
 SELECT * INTO prev FROM public.wallet_cash_counts WHERE account_id=a.id AND undone_at IS NULL ORDER BY at DESC,id DESC LIMIT 1;
 stamp:=greatest(clock_timestamp(),prev.at+interval '1 microsecond'); observed:=coalesce((p_request->>'observed_at')::timestamptz,stamp);
 IF observed>stamp+interval '2 minutes' OR d<prev.local_date OR observed<prev.at THEN RAISE EXCEPTION 'Count predates the last check or is in the future' USING ERRCODE='PT409'; END IF;
 SELECT * INTO b FROM public.account_balances WHERE account_id=a.id FOR UPDATE;existing_row:=FOUND;
 delta:=actual-expected;
 IF prev.id IS NOT NULL THEN
  SELECT coalesce(array_agg(id),'{}') INTO known_tx FROM public.transactions WHERE account_id=a.id AND deleted_at IS NULL
   AND (NOT is_draft OR (a.type='expense' AND scheduled_date IS NULL AND NOT is_debt_return AND amount>0 AND wallet_cash_status IS DISTINCT FROM 'review'));
  -- Keep membership even if a previously included receipt is later backdated
  -- into this interval. The effective date alone cannot establish eligibility.
  SELECT coalesce(array_agg(id),'{}') INTO known_tr FROM public.transfers WHERE a.id IN (from_account_id,to_account_id) AND deleted_at IS NULL;
 END IF;
 INSERT INTO public.account_balances(account_id,user_id,balance,balance_set_at,updated_at)
 VALUES(a.id,a.user_id,posted+delta,stamp,stamp) ON CONFLICT(account_id) DO UPDATE SET balance=excluded.balance,balance_set_at=stamp,updated_at=stamp;
 INSERT INTO public.account_balance_history(id,account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,
  is_reconciliation,expected_balance,discrepancy_amount,discrepancy_explanation,effective_date,created_at)
 VALUES(op,a.id,auth.uid(),posted,posted+delta,delta,CASE WHEN prev.id IS NULL THEN 'initial_set' ELSE 'manual_set' END,
   CASE WHEN delta=0 THEN 'Matches' ELSE 'Correction' END,true,expected,delta,nullif(p_request->>'note',''),d,stamp);
 receipt:=jsonb_build_object('check_id',op,'mode',p_request->>'mode','delta',delta,'previous_posted',posted,'posted_balance',posted+delta,
    'expected_before',expected,'counted',actual,'balance_set_at',stamp,'previous_balance_set_at',b.balance_set_at,'observed_at',observed);
 INSERT INTO public.wallet_cash_counts(id,account_id,actor_id,at,local_date,previous_date,previous_set_at,previous_row,opening,revision,
   posted,expected,counted,included_transactions,included_transfers,request,result)
 VALUES(op,a.id,auth.uid(),stamp,d,prev.local_date,b.balance_set_at,existing_row,prev.id IS NULL,(state->>'wallet_revision')::bigint,
   posted,expected,actual,known_tx,known_tr,p_request,receipt);
 RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION public.wallet_explain_count(p_account_id uuid,p_check_id uuid,p_request jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.accounts; c public.wallet_cash_counts; e public.wallet_count_explanations; tx public.transactions;
 op uuid:=(p_request->>'operation_id')::uuid; kind text:=p_request->>'kind'; src uuid; src_type text; d date;
 leg numeric; remaining numeric; covered numeric; net numeric; category uuid; description text; receipt jsonb; new_draft boolean:=false;
BEGIN
 SELECT * INTO a FROM public.accounts WHERE id=p_account_id AND user_id=auth.uid() AND visible FOR UPDATE;
 IF a.id IS NULL OR a.type<>'expense' THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='PT404'; END IF;
 SELECT * INTO c FROM public.wallet_cash_counts WHERE id=p_check_id AND account_id=a.id FOR UPDATE;
 IF c.id IS NULL THEN RAISE EXCEPTION 'Count unavailable' USING ERRCODE='PT404'; END IF;
 SELECT * INTO e FROM public.wallet_count_explanations WHERE id=op;
 IF e.id IS NOT NULL AND (e.check_id<>c.id OR e.actor_id<>auth.uid()) THEN RAISE EXCEPTION 'Operation unavailable' USING ERRCODE='PT409'; END IF;
 IF p_undo THEN
  IF e.id IS NULL THEN RAISE EXCEPTION 'Explanation unavailable' USING ERRCODE='PT404'; END IF;
  IF e.undone_at IS NOT NULL THEN RETURN jsonb_build_object('undone',true,'replay',true); END IF;
  IF e.wallet_delta<>0 AND EXISTS(SELECT 1 FROM public.wallet_cash_counts w WHERE w.account_id=a.id AND w.undone_at IS NULL AND w.at>c.at) THEN
    RAISE EXCEPTION 'Review the later cash count first' USING ERRCODE='PT409'; END IF;
  UPDATE public.wallet_count_explanations SET undone_at=clock_timestamp() WHERE id=e.id;
  IF e.created_source THEN
   IF e.created_draft THEN
    UPDATE public.transactions t SET deleted_at=clock_timestamp() WHERE id=e.source_id AND is_draft AND deleted_at IS NULL
      AND amount=(e.request->>'amount')::numeric AND account_id=a.id AND date=e.source_date AND wallet_cash_status='paid'
      AND t.description=e.request->>'description' AND category_id IS NULL AND subcategory_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Undo later changes to this purchase first' USING ERRCODE='PT409'; END IF;
   ELSE
    PERFORM public.wallet_undo_post(e.source_id);
   END IF;
  END IF;
  PERFORM public.wallet_apply_delta(a.id,e.covered,'correction',auth.uid(),NULL,NULL,'Cash explanation undone',c.local_date);
  RETURN jsonb_build_object('undone',true,'operation_id',op);
 END IF;
 IF e.id IS NOT NULL THEN
  IF e.request<>p_request OR e.undone_at IS NOT NULL THEN RAISE EXCEPTION 'Explanation changed or already undone' USING ERRCODE='PT409'; END IF;
  RETURN e.result||'{"replay":true}'::jsonb;
 END IF;
 IF op IS NULL OR kind IS NULL OR kind NOT IN ('existing_expense','new_expense','transfer') OR (p_request->>'before_count') IS DISTINCT FROM 'true'
   THEN RAISE EXCEPTION 'Confirm when the money moved' USING ERRCODE='PT400'; END IF;
 remaining:=(public.wallet_count_summary(c)->>'remaining')::numeric;
 IF remaining=0 THEN RAISE EXCEPTION 'No remaining difference' USING ERRCODE='PT409'; END IF;
 IF kind='new_expense' THEN
  leg:=-(p_request->>'amount')::numeric;d:=(p_request->>'date')::date;category:=(p_request->>'category_id')::uuid;
  description:=trim(p_request->>'description');
  IF leg IS NULL OR leg>=0 OR abs(leg)>1e12 OR leg<>round(leg,2) OR d IS NULL OR d NOT BETWEEN c.previous_date AND c.local_date OR
    nullif(description,'') IS NULL OR length(description)>500 THEN RAISE EXCEPTION 'Purchase is outside this count interval or invalid' USING ERRCODE='PT400'; END IF;
  src:=op;src_type:='expense';new_draft:=category IS NULL;
 ELSE
  src:=(p_request->>'source_id')::uuid;src_type:=CASE WHEN kind='transfer' THEN 'transfer' ELSE 'expense' END;
  SELECT t.amount,t.date INTO leg,d FROM public.wallet_count_candidates(c) t WHERE t.source_id=src AND t.kind=p_request->>'kind';
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt is ineligible or already linked' USING ERRCODE='PT409'; END IF;
 END IF;
 IF sign(leg)<>sign(remaining) THEN RAISE EXCEPTION 'Wrong cash direction' USING ERRCODE='PT409'; END IF;
 IF abs(leg)>abs(remaining) AND p_request->>'allow_partial' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'Confirm the amount above the remaining difference' USING ERRCODE='PT409'; END IF;
 covered:=sign(leg)*least(abs(remaining),abs(leg));net:=CASE WHEN kind='new_expense' THEN leg ELSE 0 END-covered;
 IF net<>0 AND EXISTS(SELECT 1 FROM public.wallet_cash_counts w WHERE w.account_id=a.id AND w.undone_at IS NULL AND w.at>c.at) THEN
    RAISE EXCEPTION 'Review the later cash count first' USING ERRCODE='PT409'; END IF;
 IF kind='new_expense' THEN
  IF new_draft THEN
   IF EXISTS(SELECT 1 FROM public.transactions WHERE id=src) THEN RAISE EXCEPTION 'Operation ID already used' USING ERRCODE='PT409'; END IF;
   IF coalesce((p_request->>'split_requested')::boolean,false) THEN RAISE EXCEPTION 'Choose a category for a split purchase' USING ERRCODE='PT400'; END IF;
   PERFORM public.wallet_create_draft(src,jsonb_build_object('account_id',a.id,'date',d,'amount',-leg,'description',description,
      'trip_id',p_request->'trip_id','lbp_change_received',p_request->'lbp_change_received',
      'wallet_cash_status','paid','is_private',coalesce((p_request->>'is_private')::boolean,true)));
  ELSE
   IF EXISTS(SELECT 1 FROM public.transactions WHERE id=src) THEN RAISE EXCEPTION 'Operation ID already used' USING ERRCODE='PT409'; END IF;
   PERFORM public.wallet_post_expense(src,jsonb_build_object('account_id',a.id,'date',d,'amount',-leg,'category_id',category,'description',description,
     'is_private',coalesce((p_request->>'is_private')::boolean,true),'subcategory_id',p_request->'subcategory_id','trip_id',p_request->'trip_id',
     'lbp_change_received',p_request->'lbp_change_received','split_requested',p_request->'split_requested','total_bill_amount',p_request->'total_bill_amount'));
  END IF;
 END IF;
 PERFORM public.wallet_apply_delta(a.id,-covered,'correction',auth.uid(),NULL,NULL,'Cash difference explained',c.local_date);
 receipt:=jsonb_build_object('operation_id',op,'check_id',c.id,'source_id',src,'covered',covered,'remaining',remaining-covered,'wallet_delta',net);
 INSERT INTO public.wallet_count_explanations(id,check_id,account_id,actor_id,source_type,source_id,source_date,
   covered,wallet_delta,created_source,created_draft,request,result)
 VALUES(op,c.id,a.id,auth.uid(),src_type,src,d,covered,net,kind='new_expense',new_draft,p_request,receipt);
 RETURN receipt;
END $$;

-- Undo a link before editing its cash leg. Descriptions/categories remain editable;
-- paid draft promotion within the same Wallet keeps the same expected-cash effect.
CREATE OR REPLACE FUNCTION public.wallet_guard_explained_source() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE k text:=CASE WHEN TG_TABLE_NAME='transfers' THEN 'transfer' ELSE 'expense' END;
 before_row jsonb:=to_jsonb(OLD); after_row jsonb;
BEGIN
 IF k='expense' THEN
   PERFORM id FROM public.accounts WHERE id=OLD.account_id FOR UPDATE;
 ELSE
   PERFORM id FROM public.accounts WHERE id IN (OLD.from_account_id,OLD.to_account_id) ORDER BY id FOR UPDATE;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM public.wallet_count_explanations e WHERE e.source_type=k AND e.source_id=OLD.id AND e.undone_at IS NULL) THEN
    IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
 END IF;
 IF TG_OP='UPDATE' THEN
  after_row:=to_jsonb(NEW);
  IF NOT EXISTS (SELECT 1 FROM unnest(ARRAY['amount','date','account_id','from_account_id','to_account_id','returned_amount','to_amount',
     'deleted_at','scheduled_date','is_debt_return','transfer_type','wallet_cash_status']) field WHERE before_row->field IS DISTINCT FROM after_row->field)
    AND (NOT coalesce((after_row->>'is_draft')::boolean,false) OR (after_row->>'wallet_cash_status' IS DISTINCT FROM 'review'
       AND after_row->>'scheduled_date' IS NULL AND NOT coalesce((after_row->>'is_debt_return')::boolean,false))) THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'Undo the cash-count explanation before changing this receipt' USING ERRCODE='PT409';
END $$;
CREATE OR REPLACE TRIGGER wallet_guard_explained_purchase BEFORE UPDATE OR DELETE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_explained_source();
CREATE OR REPLACE TRIGGER wallet_guard_explained_transfer BEFORE UPDATE OR DELETE ON public.transfers FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_explained_source();

REVOKE ALL ON FUNCTION public.wallet_count_access(uuid), public.wallet_count_summary(public.wallet_cash_counts), public.wallet_count_candidates(public.wallet_cash_counts),
 public.wallet_bump_cash_revision(),public.wallet_guard_explained_source(),public.wallet_count_state(uuid,uuid),
 public.wallet_save_count(uuid,jsonb,boolean), public.wallet_explain_count(uuid,uuid,jsonb,boolean) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_count_state(uuid,uuid), public.wallet_save_count(uuid,jsonb,boolean),
 public.wallet_explain_count(uuid,uuid,jsonb,boolean) TO authenticated;

-- Interactive creation: when the date can explain a previously recorded shortage,
-- return choices without touching money. Ordinary current-day entries post normally.
CREATE OR REPLACE FUNCTION public.wallet_record_form_entry(p_id uuid,p_entry jsonb,p_draft boolean,
 p_accepted uuid[] DEFAULT '{}',p_timezone text DEFAULT 'UTC',p_review_today boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.accounts; d date:=(p_entry->>'date')::date; options jsonb; stored public.transactions; preview boolean:=p_entry->>'__review_only'='true';
BEGIN
 IF NOT public.wallet_count_access((p_entry->>'account_id')::uuid) OR auth.uid() IS NULL THEN
   RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.accounts WHERE id=(p_entry->>'account_id')::uuid FOR UPDATE;
 IF preview THEN
   SELECT * INTO stored FROM public.transactions WHERE id=p_id;
   IF FOUND THEN
     IF stored.user_id<>auth.uid() THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='42501'; END IF;
     RETURN jsonb_build_object('code','recorded','transaction_id',stored.id,'deleted',stored.deleted_at IS NOT NULL,
       'amount',stored.amount,'date',stored.date,'description',stored.description,'account_id',stored.account_id,
       'currency',(SELECT currency FROM public.accounts WHERE id=stored.account_id));
   END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM public.wallet_expense_operations WHERE id=p_id) AND a.type='expense'
    AND (p_entry->>'amount')::numeric>0 AND p_entry->>'scheduled_date' IS NULL
    AND (NOT p_draft OR p_entry->>'wallet_cash_status'='paid')
    AND (p_review_today OR d < (clock_timestamp() AT TIME ZONE p_timezone)::date) THEN
   SELECT coalesce(jsonb_agg(item ORDER BY at DESC),'[]') INTO options FROM (
     SELECT public.wallet_count_summary(c) item,c.at FROM public.wallet_cash_counts c
     WHERE c.account_id=a.id AND c.undone_at IS NULL AND NOT c.opening AND c.counted<c.expected
     AND d BETWEEN c.previous_date AND c.local_date AND NOT (c.id=ANY(coalesce(p_accepted,'{}')))
   ) q WHERE (item->>'remaining')::numeric<0;
   IF jsonb_array_length(options)>0 THEN
     RETURN jsonb_build_object('code','count_overlap','error','This purchase may explain a cash count','counts',options,'can_explain',a.user_id=auth.uid());
   END IF;
 END IF;
 IF preview THEN RETURN jsonb_build_object('code','ready'); END IF;
 IF p_draft THEN RETURN public.wallet_create_draft(p_id,p_entry); END IF;
 RETURN public.wallet_post_expense(p_id,p_entry);
END $$;
REVOKE ALL ON FUNCTION public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean) FROM public,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean) TO authenticated;
-- A separate read endpoint fails closed on installations without review support.
CREATE OR REPLACE FUNCTION public.wallet_review_form_entry(p_id uuid,p_entry jsonb,p_timezone text DEFAULT 'UTC') RETURNS jsonb
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT public.wallet_record_form_entry(p_id,p_entry||'{"__review_only":true}'::jsonb,false,'{}',p_timezone,true)
$$;
REVOKE ALL ON FUNCTION public.wallet_review_form_entry(uuid,jsonb,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wallet_review_form_entry(uuid,jsonb,text) TO authenticated;

-- Backlinks from the payer's own expense, including the exact covered portion of a count.
CREATE INDEX IF NOT EXISTS wallet_transfer_purchases_source ON public.wallet_transfer_purchases(transaction_id) WHERE reversed_at IS NULL;
CREATE OR REPLACE FUNCTION public.wallet_expense_links(p_transaction uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH expense AS (
    SELECT id,account_id FROM public.transactions
    WHERE id=p_transaction AND user_id=auth.uid() AND deleted_at IS NULL
  )
  SELECT jsonb_build_object(
    'counts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'account_id',a.id,'currency',a.currency,
      'date',c.local_date,'covered',abs(e.covered)) ORDER BY c.at DESC)
      FROM expense t JOIN public.wallet_count_explanations e ON e.source_type='expense' AND e.source_id=t.id AND e.account_id=t.account_id
      JOIN public.wallet_cash_counts c ON c.id=e.check_id AND c.account_id=e.account_id
      JOIN public.accounts a ON a.id=c.account_id AND a.user_id=auth.uid()
      WHERE e.undone_at IS NULL AND c.undone_at IS NULL AND e.actor_id=auth.uid()),'[]'::jsonb),
    'handoffs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'date',h.date) ORDER BY h.date DESC,h.id)
      FROM expense t JOIN public.wallet_transfer_purchases l ON l.transaction_id=t.id AND l.actor_id=auth.uid()
      JOIN public.transfers h ON h.id=l.transfer_id AND h.deleted_at IS NULL AND auth.uid() IN(h.user_id,h.recipient_user_id)
      JOIN public.household_links p ON p.id=h.household_link_id AND p.active
        AND h.user_id IN(p.owner_user_id,p.partner_user_id) AND h.recipient_user_id IN(p.owner_user_id,p.partner_user_id)
      WHERE l.reversed_at IS NULL),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.wallet_expense_links(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_expense_links(uuid) TO authenticated;
COMMIT;

