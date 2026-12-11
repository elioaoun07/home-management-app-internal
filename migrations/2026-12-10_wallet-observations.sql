-- BUD-97. Run after wallet-counts, wallet-statement and wallet-chat.
-- An observation records physical cash. Only money commands change the ledger.
-- This is an additive upgrade. Historical corrections and their receipts stay in place.
BEGIN;

CREATE TABLE IF NOT EXISTS public.wallet_observations (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  root_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('observation','match')),
  recorded_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  local_date date NOT NULL,
  posted numeric NOT NULL,
  expected numeric NOT NULL,
  counted numeric NOT NULL,
  prior_legacy_gaps jsonb NOT NULL DEFAULT '{}',
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_observations_time ON public.wallet_observations(account_id,recorded_at);
CREATE INDEX IF NOT EXISTS wallet_observations_active ON public.wallet_observations(account_id,recorded_at DESC) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_observations_root ON public.wallet_observations(root_id,recorded_at) WHERE undone_at IS NULL;
ALTER TABLE public.wallet_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_observations FROM PUBLIC,anon,authenticated;

-- Preserve the complete installed change_type policy, including any extra values
-- introduced by other features. These audit markers have a zero monetary delta.
DO $$
DECLARE c record;
BEGIN
 FOR c IN SELECT conname,pg_get_expr(conbin,conrelid) AS predicate FROM pg_constraint
   WHERE conrelid='public.account_balance_history'::regclass AND contype='c'
     AND pg_get_expr(conbin,conrelid) LIKE '%change_type%'
     AND pg_get_expr(conbin,conrelid) NOT LIKE '%cash_observation_undone%' LOOP
   EXECUTE format('ALTER TABLE public.account_balance_history DROP CONSTRAINT %I, ADD CONSTRAINT %I CHECK ((%s) OR change_type IN (''cash_observed'',''cash_matched'',''cash_observation_undone''))',c.conname,c.conname,c.predicate);
 END LOOP;
END $$;

-- An old client can replay a previously committed receipt or explicitly undo it.
-- A new balancing correction must never commit, even if an older client calls its old RPC.
CREATE OR REPLACE FUNCTION public.wallet_guard_legacy_count() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN RAISE EXCEPTION 'Refresh Wallet to record a cash observation' USING ERRCODE='PT409'; END IF;
 IF OLD.undone_at IS NULL AND NEW.undone_at IS NOT NULL AND EXISTS(
   SELECT FROM public.wallet_observations w WHERE w.account_id=OLD.account_id AND w.undone_at IS NULL AND w.recorded_at>OLD.at
 ) THEN RAISE EXCEPTION 'Undo newer Wallet observations first' USING ERRCODE='PT409'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wallet_guard_legacy_count BEFORE INSERT OR UPDATE ON public.wallet_cash_counts
FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_legacy_count();

CREATE OR REPLACE FUNCTION public.wallet_guard_closed_explanation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=NEW.account_id AND w.kind='match'
   AND w.undone_at IS NULL AND w.prior_legacy_gaps ? NEW.check_id::text) THEN
   RAISE EXCEPTION 'Undo the acknowledgement first' USING ERRCODE='PT409';
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wallet_guard_closed_explanation BEFORE INSERT OR UPDATE ON public.wallet_count_explanations
FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_closed_explanation();

-- Older form clients only need the remaining *actionable* legacy amount. The
-- observation receipt keeps the amount that was actually outstanding at Matches.
CREATE OR REPLACE FUNCTION public.wallet_count_summary(p_count public.wallet_cash_counts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p_count.id,'at',coalesce(p_count.result->>'observed_at',p_count.at::text),'recorded_at',p_count.at,
   'date',p_count.local_date,'previous_date',p_count.previous_date,'expected',p_count.expected,'counted',p_count.counted,
   'opening',p_count.opening,'undone',p_count.undone_at IS NOT NULL,'difference',p_count.counted-p_count.expected,
   'remaining',CASE WHEN p_count.opening OR p_count.undone_at IS NOT NULL OR EXISTS(
     SELECT FROM public.wallet_observations w WHERE w.account_id=p_count.account_id AND w.kind='match'
       AND w.undone_at IS NULL AND w.prior_legacy_gaps ? p_count.id::text) THEN 0
     ELSE p_count.counted-p_count.expected-coalesce((SELECT sum(e.covered) FROM public.wallet_count_explanations e
       WHERE e.check_id=p_count.id AND e.undone_at IS NULL),0) END)
$$;

CREATE OR REPLACE FUNCTION public.wallet_observation_summary(p_row public.wallet_observations,p_live_expected numeric)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p_row.id,'root_id',p_row.root_id,'kind',p_row.kind,
   'root_recorded_at',coalesce(root.recorded_at,legacy.at,p_row.recorded_at),'root_opening_cash',coalesce(root.expected,legacy.counted,p_row.expected),
   'at',p_row.observed_at,'counted_at',p_row.observed_at,'recorded_at',p_row.recorded_at,'date',p_row.local_date,'expected',p_row.expected,'counted',p_row.counted,
   'initial_expected',coalesce(root.expected,legacy.expected,p_row.expected),'initial_counted',coalesce(root.counted,legacy.counted,p_row.counted),
   'difference',coalesce(root.counted-root.expected,legacy.counted-legacy.expected,p_row.counted-p_row.expected),
   'original_gap',coalesce(root.counted-root.expected,legacy.counted-legacy.expected,p_row.counted-p_row.expected),
   'current_expected',snap.expected,'remaining',CASE WHEN p_row.result->>'legacy_acknowledgement'='true'
      THEN (p_row.prior_legacy_gaps->>legacy.id::text)::numeric ELSE p_row.counted-snap.expected END,
   'closed',closed.recorded_at IS NOT NULL,'closed_at',closed.recorded_at,'superseded',coalesce(later.kind='observation',false),
   'opening',false,'undone',p_row.undone_at IS NOT NULL)
 FROM (VALUES(1)) seed(i)
 LEFT JOIN public.wallet_observations root ON root.id=p_row.root_id AND root.account_id=p_row.account_id
 LEFT JOIN public.wallet_cash_counts legacy ON legacy.id=p_row.root_id AND legacy.account_id=p_row.account_id
 LEFT JOIN LATERAL (SELECT w.recorded_at FROM public.wallet_observations w WHERE w.root_id=p_row.root_id AND w.account_id=p_row.account_id
   AND w.kind='match' AND w.undone_at IS NULL AND w.recorded_at>=p_row.recorded_at ORDER BY w.recorded_at LIMIT 1) closed ON true
 LEFT JOIN LATERAL (SELECT w.kind,w.expected FROM public.wallet_observations w WHERE w.root_id=p_row.root_id AND w.account_id=p_row.account_id
   AND w.undone_at IS NULL AND w.recorded_at>p_row.recorded_at ORDER BY w.recorded_at LIMIT 1) later ON true
 CROSS JOIN LATERAL (SELECT CASE WHEN p_row.kind='match' OR p_row.undone_at IS NOT NULL THEN p_row.expected
   ELSE coalesce(later.expected,p_live_expected) END AS expected) snap
$$;

CREATE OR REPLACE FUNCTION public.wallet_observation_state(p_account_id uuid,p_check_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE base jsonb; legacy jsonb; selected jsonb; latest jsonb; active jsonb; closed_by public.wallet_observations;
 last_row public.wallet_observations; r public.wallet_observations; live numeric; currency_code text;
BEGIN
 -- The legacy read supplies the canonical posted / paid-draft calculation and authorization.
 base:=public.wallet_count_state(p_account_id);
 live:=(base->>'expected_cash')::numeric;
 SELECT currency INTO currency_code FROM public.accounts WHERE id=p_account_id;
 FOR legacy IN SELECT j FROM jsonb_array_elements(jsonb_build_array(base->'last_count',base->'open_differences'->0)) j LOOP
   IF legacy->>'id' IS NOT NULL THEN
     legacy:=legacy||jsonb_build_object('kind','legacy','root_id',legacy->'id','initial_counted',legacy->'counted',
       'initial_expected',legacy->'expected','current_expected',live,'original_gap',legacy->'difference','currency',currency_code,
       'counted_at',legacy->'at','root_recorded_at',legacy->'recorded_at','root_opening_cash',legacy->'counted',
       'closed',(legacy->>'remaining')::numeric=0,'closed_at',NULL);
     IF latest IS NULL THEN latest:=legacy; END IF;
     IF (legacy->>'remaining')::numeric<>0 AND active IS NULL THEN active:=legacy; END IF;
   END IF;
 END LOOP;
 SELECT * INTO last_row FROM public.wallet_observations WHERE account_id=p_account_id AND undone_at IS NULL ORDER BY recorded_at DESC LIMIT 1;
 IF FOUND THEN
   latest:=public.wallet_observation_summary(last_row,live)||jsonb_build_object('currency',currency_code);
   active:=CASE WHEN last_row.kind='observation' THEN latest END;
 END IF;
 IF p_check_id IS NOT NULL THEN
   SELECT * INTO r FROM public.wallet_observations WHERE account_id=p_account_id AND id=p_check_id;
   IF FOUND THEN
     selected:=public.wallet_observation_summary(r,live)||jsonb_build_object('currency',currency_code,
       'can_undo',coalesce(r.id=last_row.id AND r.actor_id=auth.uid() AND r.undone_at IS NULL,false));
   ELSE
     base:=public.wallet_count_state(p_account_id,p_check_id);
     legacy:=base->'count';
     SELECT * INTO closed_by FROM public.wallet_observations WHERE account_id=p_account_id AND kind='match' AND undone_at IS NULL
       AND prior_legacy_gaps ? p_check_id::text ORDER BY recorded_at LIMIT 1;
     selected:=legacy||jsonb_build_object('kind','legacy','root_id',p_check_id,'initial_counted',legacy->'counted',
        'initial_expected',legacy->'expected','original_gap',legacy->'difference','counted_at',legacy->'at','currency',currency_code,'current_expected',coalesce(closed_by.expected,live),
        'root_recorded_at',legacy->'recorded_at','root_opening_cash',legacy->'counted',
        'closed',closed_by.id IS NOT NULL OR (legacy->>'remaining')::numeric=0,'closed_at',closed_by.recorded_at,
        'remaining',coalesce(closed_by.prior_legacy_gaps->p_check_id::text,legacy->'remaining'));
   END IF;
 END IF;
 RETURN base||jsonb_build_object('observation_version',1,'uses_observations',last_row.id IS NOT NULL,'active_observation',active,'last_count',latest,'count',selected,
   'open_differences',CASE WHEN active IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(active) END);
END $$;

CREATE OR REPLACE FUNCTION public.wallet_save_observation(p_account_id uuid,p_request jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op uuid:=(p_request->>'check_id')::uuid; actor uuid:=auth.uid(); old public.wallet_cash_counts; r public.wallet_observations;
 s jsonb; active jsonb; last_count jsonb; receipt jsonb; prior_gaps jsonb:='{}'; root uuid; d date; action text:=p_request->>'mode';
 posted numeric; expected numeric; counted numeric; stamp timestamptz; observed timestamptz; last_stamp timestamptz;
BEGIN
 IF NOT public.wallet_count_access(p_account_id) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='PT404'; END IF;
 PERFORM id FROM public.accounts WHERE id=p_account_id FOR UPDATE;
 IF op IS NULL THEN RAISE EXCEPTION 'Missing count ID' USING ERRCODE='PT400'; END IF;
 SELECT * INTO r FROM public.wallet_observations WHERE id=op;
 IF r.id IS NOT NULL AND (r.account_id<>p_account_id OR r.actor_id<>actor) THEN RAISE EXCEPTION 'Count ID unavailable' USING ERRCODE='PT409'; END IF;
 IF r.id IS NULL THEN
   SELECT * INTO old FROM public.wallet_cash_counts WHERE id=op;
   IF FOUND THEN
     IF old.account_id<>p_account_id OR old.actor_id<>actor THEN RAISE EXCEPTION 'Count ID unavailable' USING ERRCODE='PT409'; END IF;
     -- The existing command authenticates the owner, checks the stored payload,
     -- and reverses exactly the original amount only on an explicitly requested Undo.
     RETURN public.wallet_save_count(p_account_id,p_request,p_undo);
   END IF;
 END IF;
 IF p_undo THEN
   IF r.id IS NULL THEN RAISE EXCEPTION 'Count unavailable' USING ERRCODE='PT404'; END IF;
   IF r.undone_at IS NOT NULL THEN RETURN jsonb_build_object('check_id',op,'undone',true,'delta',0,'replay',true); END IF;
   IF EXISTS(SELECT FROM public.wallet_observations n WHERE n.account_id=p_account_id AND n.undone_at IS NULL AND n.recorded_at>r.recorded_at)
     THEN RAISE EXCEPTION 'Undo newer observations first' USING ERRCODE='PT409'; END IF;
   UPDATE public.wallet_observations SET undone_at=clock_timestamp() WHERE id=op;
   SELECT coalesce((SELECT balance FROM public.account_balances WHERE account_id=p_account_id),0) INTO posted;
   INSERT INTO public.account_balance_history(account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,effective_date)
     VALUES(p_account_id,actor,posted,posted,0,'cash_observation_undone','Cash observation undone',r.local_date);
   receipt:=jsonb_build_object('check_id',op,'undone',true,'delta',0);
 ELSIF r.id IS NOT NULL THEN
   IF r.request<>p_request OR r.undone_at IS NOT NULL THEN RAISE EXCEPTION 'Count changed or already undone' USING ERRCODE='PT409'; END IF;
   RETURN r.result||jsonb_build_object('replay',true);
 ELSE
   IF action IS NULL OR action NOT IN ('observe','count','correct','match') THEN RAISE EXCEPTION 'Invalid count action' USING ERRCODE='PT400'; END IF;
   s:=public.wallet_observation_state(p_account_id);
   posted:=(s->>'posted_balance')::numeric; expected:=(s->>'expected_cash')::numeric;
   active:=s->'active_observation'; last_count:=s->'last_count';
   IF p_request->>'seen_revision' IS DISTINCT FROM s->>'wallet_revision'
     OR (p_request->>'seen_posted')::numeric IS DISTINCT FROM round(posted,2)
     OR (p_request->>'seen_expected')::numeric IS DISTINCT FROM expected
     OR (p_request->>'observation_id' IS NOT NULL AND (active->>'id' IS NULL OR
       p_request->>'observation_id' NOT IN (active->>'id',active->>'root_id'))) THEN
     RETURN s||jsonb_build_object('code','changed','error','Wallet changed');
   END IF;
   d:=(p_request->>'local_date')::date;
   SELECT max(w.recorded_at) INTO last_stamp FROM public.wallet_observations w WHERE w.account_id=p_account_id;
   stamp:=greatest(clock_timestamp(),last_stamp+interval '1 microsecond',(last_count->>'recorded_at')::timestamptz+interval '1 microsecond');
   observed:=coalesce((p_request->>'observed_at')::timestamptz,stamp);
   IF observed>stamp+interval '2 minutes' OR d<(last_count->>'date')::date OR observed<(last_count->>'at')::timestamptz THEN
     RAISE EXCEPTION 'Count predates the last check or is in the future' USING ERRCODE='PT409'; END IF;
   counted:=CASE WHEN action='match' THEN coalesce((active->>'counted')::numeric,expected) ELSE (p_request->>'counted')::numeric END;
   IF d IS NULL OR counted IS NULL OR counted::text IN ('NaN','Infinity','-Infinity') OR abs(counted)>1e12 OR counted<>round(counted,2)
     THEN RAISE EXCEPTION 'Invalid cash count' USING ERRCODE='PT400'; END IF;
   root:=coalesce((active->>'root_id')::uuid,op);
   IF action='match' THEN
     IF active->>'id' IS NOT NULL THEN observed:=(active->>'at')::timestamptz; END IF;
     SELECT coalesce(jsonb_object_agg(g->>'id',g->'remaining'),'{}') INTO prior_gaps
       FROM jsonb_array_elements(public.wallet_count_state(p_account_id)->'open_differences') g;
   END IF;
   receipt:=jsonb_build_object('check_id',op,'mode',action,'delta',0,'previous_posted',posted,'posted_balance',posted,
     'expected_before',expected,'counted',counted,'balance_set_at',stamp,'previous_balance_set_at',last_count->'recorded_at',
     'observed_at',observed,'root_id',root,'legacy_acknowledgement',coalesce(action='match' AND active->>'kind'='legacy',false));
   INSERT INTO public.wallet_observations(id,account_id,actor_id,root_id,kind,recorded_at,observed_at,local_date,
     posted,expected,counted,prior_legacy_gaps,request,result)
   VALUES(op,p_account_id,actor,root,CASE WHEN action='match' THEN 'match' ELSE 'observation' END,stamp,observed,d,
     posted,expected,counted,prior_gaps,p_request,receipt);
   INSERT INTO public.account_balance_history(id,account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,
     is_reconciliation,expected_balance,discrepancy_amount,discrepancy_explanation,effective_date,created_at)
   VALUES(op,p_account_id,actor,posted,posted,0,CASE WHEN action='match' THEN 'cash_matched' ELSE 'cash_observed' END,
     CASE WHEN action='match' THEN 'Matches' ELSE 'Cash counted' END,true,expected,counted-expected,nullif(p_request->>'note',''),d,stamp);
 END IF;
 -- Protect same-value counts on two phones. Cash triggers bump the same version
 -- for actual purchases, paid drafts, transfers and other monetary changes.
 INSERT INTO public.wallet_cash_revisions(account_id,version) VALUES(p_account_id,1)
   ON CONFLICT(account_id) DO UPDATE SET version=public.wallet_cash_revisions.version+1;
 RETURN receipt;
END $$;

CREATE OR REPLACE FUNCTION public.wallet_read_statement(p_account uuid,p_since timestamptz,p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE anchor bigint; rows jsonb;
BEGIN
 IF NOT public.wallet_count_access(p_account) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
 SELECT e.seq INTO anchor FROM public.wallet_statement_entries e JOIN (
   SELECT id FROM public.wallet_observations WHERE account_id=p_account AND recorded_at=p_since
   UNION ALL SELECT id FROM public.wallet_cash_counts WHERE account_id=p_account AND at=p_since
 ) c ON c.id=e.source_id WHERE e.account_id=p_account AND e.source_kind='audit';
 IF anchor IS NULL THEN RETURN NULL; END IF;
 SELECT jsonb_agg(to_jsonb(r) ORDER BY r.seq DESC) INTO rows FROM (
   SELECT e.seq,e.effective_date,e.recorded_at,e.delta,e.change_type,e.source_kind,e.seq=anchor AS opening,
     CASE WHEN e.source_kind='audit' OR (e.source_kind='transaction' AND t.id IS NOT NULL AND (t.user_id=auth.uid() OR (NOT t.is_private AND public.wallet_count_access(t.account_id))))
       OR (e.source_kind='transfer' AND auth.uid() IN(tr.user_id,tr.recipient_user_id)) THEN e.source_id END AS source_id
     FROM public.wallet_statement_entries e
     LEFT JOIN public.transactions t ON e.source_kind='transaction' AND e.source_id=t.id
     LEFT JOIN public.transfers tr ON e.source_kind='transfer' AND e.source_id=tr.id
     WHERE (t.user_id=auth.uid() OR NOT coalesce(t.wallet_private_source,false))
       AND e.account_id=p_account AND e.seq>=anchor AND (p_before IS NULL OR e.seq<p_before) ORDER BY e.seq DESC LIMIT 101
 ) r;
 RETURN coalesce(rows,'[]'::jsonb);
END $$;
-- A physical observation takes over the current workflow. Legacy receipts remain accessible
-- with their original numbers and explicit Undo. From this point real captures use their
-- ordinary posting, dedupe, privacy and payer checks, including backdated entries.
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
    AND NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL)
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

create or replace function public.hub_wallet_command(p_thread uuid,p_message uuid,p_operation uuid,p_version int,p_action text,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  t public.hub_chat_threads; m public.hub_messages; r public.hub_wallet_receipts;
  a public.accounts; tx public.transactions; target uuid; actor uuid:=auth.uid(); amount_value numeric;
  currency_value text; effective date; data jsonb; prior_version int; draft_id uuid; new_status text; previous jsonb;
begin
  -- Serialize capture with a change to the thread's audience.
  perform 1 from public.hub_chat_threads where id=p_thread for update;
  t:=public.hub_wallet_thread(p_thread);
  -- A private Send may create its message and money effect in this same transaction.
  if p_action in ('send_post','send_draft') then
    if not coalesce(t.is_private,false) or t.created_by<>actor or length(trim(p_entry->>'description')) not between 1 and 10000 then
      raise exception 'Private Wallet unavailable' using errcode='42501'; end if;
    insert into public.hub_messages(id,thread_id,household_id,sender_user_id,content,message_type)
      values(p_message,p_thread,t.household_id,actor,p_entry->>'description','text')
      on conflict(id) do nothing;
  end if;
  select * into m from public.hub_messages where id=p_message and thread_id=p_thread and deleted_at is null
    and not(actor=any(coalesce(hidden_for,'{}'::uuid[]))) for update;
  if not found then raise exception 'Message unavailable' using errcode='42501'; end if;
  select * into r from public.hub_wallet_receipts where message_id=p_message for update;
  if r.operation_id=p_operation and r.operation_actor=actor and r.operation_input->>0=p_action and r.operation_input->1=p_entry then
    return public.hub_wallet_view(p_thread,array[p_message]); end if;
  if p_version<>coalesce(r.version,0) or r.operation_id=p_operation then raise exception 'Receipt changed' using errcode='40001'; end if;
  if m.transaction_id is not null or exists(select 1 from public.hub_message_actions where message_id=m.id and action_type='transaction') then
    raise exception 'Message already converted' using errcode='23505'; end if;
  prior_version:=coalesce(r.version,0);
  previous:=case when prior_version>0 then to_jsonb(r)-'operation_input' end;
  -- Retag and Undo may alter reservations in two Wallets. Cash counts take
  -- the same account lock; acquire both in UUID order before altering either.
  if prior_version>0 then
    perform account.id from public.accounts account where account.id in (
      r.account_id, (r.operation_input->2->>'account_id')::uuid,
      (select b.account_id from public.hub_wallet_bindings b where b.thread_id=t.id and
        b.user_id=coalesce((p_entry->>'payer_id')::uuid,actor))
    ) order by account.id for update;
  end if;
  if p_action in ('assign','send_post','send_draft','convert_post','convert_draft') then
    if r.message_id is not null and (p_action<>'assign' or r.status not in('draft','review')) then
      raise exception 'Message already claimed' using errcode='23505'; end if;
    if p_action='assign' and t.is_private then raise exception 'Shared thread required' using errcode='42501'; end if;
    if p_action='assign' and m.content is distinct from p_entry->>'verified_text' then raise exception 'Message changed' using errcode='40001'; end if;
    if p_action like 'send_%' and (m.sender_user_id<>actor or m.content is distinct from p_entry->>'description' or prior_version<>0)
      then raise exception 'Source changed' using errcode='40001'; end if;
    target:=case when p_action='assign' then (p_entry->>'payer_id')::uuid else actor end;
    if not exists(select 1 from public.household_links where id=t.household_id and active and target in(owner_user_id,partner_user_id)) then
      raise exception 'Invalid payer' using errcode='42501'; end if;
    amount_value:=(p_entry->>'amount')::numeric; currency_value:=p_entry->>'currency'; effective:=(p_entry->>'date')::date;
    if amount_value is null or amount_value<=0 or currency_value is null or effective is null then raise exception 'Invalid expense'; end if;
    if p_action like 'convert_%' then
      select * into a from public.accounts where id=(p_entry->>'account_id')::uuid and user_id=actor and visible for update;
    else
      select account.* into a from public.hub_wallet_bindings b join public.accounts account on account.id=b.account_id
        where b.thread_id=p_thread and b.user_id=target and account.user_id=target and account.type='expense' and account.visible
          and account.currency=b.currency and b.private_mode=coalesce(t.is_private,false) for update of account;
    end if;
    if p_action<>'assign' and (a.id is null or a.currency<>currency_value or a.id is distinct from (p_entry->>'account_id')::uuid)
      then raise exception 'Wallet changed' using errcode='40001'; end if;
    if r.transaction_id is not null then
      update public.transactions set deleted_at=now() where id=r.transaction_id and is_draft and deleted_at is null;
      if not found then raise exception 'Draft already resolved' using errcode='40001'; end if;
    end if;
    r.transaction_id:=null; new_status:='review';
    if a.id is not null and a.currency=currency_value then
      data:=p_entry || jsonb_build_object('account_id',a.id,'is_private',coalesce(t.is_private,false),'wallet_private_source',coalesce(t.is_private,false));
      if p_action like 'send_%' and NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL) and exists(select 1 from public.account_balances where account_id=a.id and
          balance_set_at is distinct from (p_entry->>'seen_check')::timestamptz) then
        raise exception 'Cash check changed. Review expense.' using errcode='40001';
      end if;
      if p_action in('send_post','convert_post') then
        perform public.wallet_post_expense(p_message,data); r.transaction_id:=p_message; new_status:='posted';
      elsif p_action<>'assign' or not exists(select 1 from public.transactions where user_id=target and account_id=a.id
        and amount=amount_value and not is_draft and deleted_at is null and date between effective-3 and effective+3) then
        if p_action='assign' and NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL) and exists(select 1 from public.wallet_cash_counts c where c.account_id=a.id and c.undone_at is null and
          (c.local_date>effective or (c.local_date=effective and c.at>=m.created_at))) then
          new_status:='review';
        else
          draft_id:=gen_random_uuid();
          if p_action<>'assign' and (
            (p_entry->>'category_id' is not null and not exists(select 1 from public.user_categories c
              where c.id=(p_entry->>'category_id')::uuid and c.user_id=target and c.account_id=a.id))
            or (p_entry->>'subcategory_id' is not null and not exists(select 1 from public.user_categories c
              where c.id=(p_entry->>'subcategory_id')::uuid and c.user_id=target and c.account_id=a.id
                and c.parent_id=(p_entry->>'category_id')::uuid))) then
            raise exception 'Invalid category' using errcode='22023';
          end if;
          insert into public.transactions(id,user_id,account_id,amount,date,description,is_private,wallet_private_source,is_draft,category_id,subcategory_id,scheduled_date,wallet_cash_status)
          values(draft_id,target,a.id,amount_value,effective,coalesce(p_entry->>'description',m.content,''),coalesce(t.is_private,false),coalesce(t.is_private,false),true,
            case when p_action<>'assign' then (p_entry->>'category_id')::uuid end,
            case when p_action<>'assign' then (p_entry->>'subcategory_id')::uuid end,(p_entry->>'scheduled_date')::date,
            case when a.type='expense' and p_entry->>'scheduled_date' is null then 'paid' else 'review' end);
          r.transaction_id:=draft_id; new_status:='draft';
        end if;
      end if;
    end if;
    insert into public.hub_wallet_receipts values(p_message,p_thread,target,a.id,r.transaction_id,amount_value,currency_value,effective,
      new_status,prior_version+1,p_operation,actor,jsonb_build_array(p_action,p_entry,previous))
      on conflict(message_id) do update set payer_id=excluded.payer_id,account_id=excluded.account_id,transaction_id=excluded.transaction_id,
        amount=excluded.amount,currency=excluded.currency,effective_date=excluded.effective_date,status=excluded.status,version=excluded.version,
        operation_id=excluded.operation_id,operation_actor=excluded.operation_actor,operation_input=excluded.operation_input;
    if p_action like 'send_%' then update public.hub_chat_threads set last_message_at=m.created_at where id=t.id and last_message_at<m.created_at; end if;
  else
    if r.payer_id is distinct from actor and not(p_action='undo' and r.operation_actor=actor and r.operation_input->>0='assign')
      then raise exception 'Payer only' using errcode='42501'; end if;
    perform 1 from public.accounts where id=r.account_id and user_id=actor for update;
    if p_action='undo' and r.operation_input->>0 in ('assign','dismiss') and r.operation_input->2->>'message_id' is not null then
      if r.status='draft' then
        update public.transactions set deleted_at=now() where id=r.transaction_id and is_draft and deleted_at is null;
        if not found then raise exception 'Reservation changed' using errcode='40001'; end if;
      end if;
      r:=jsonb_populate_record(null::public.hub_wallet_receipts,r.operation_input->2);
      if r.status='draft' then
        if not exists(select 1 from public.hub_wallet_bindings b join public.accounts a on a.id=b.account_id where
          b.thread_id=t.id and b.user_id=r.payer_id and b.account_id=r.account_id and b.private_mode=coalesce(t.is_private,false)
          and a.visible and a.user_id=r.payer_id and a.currency=r.currency) then raise exception 'Prior Wallet changed' using errcode='40001'; end if;
        update public.transactions set deleted_at=null where id=r.transaction_id and is_draft and deleted_at is not null;
        if not found then raise exception 'Reservation changed' using errcode='40001'; end if;
      end if;
      update public.hub_wallet_receipts set status=r.status,transaction_id=r.transaction_id,payer_id=r.payer_id,account_id=r.account_id,
        amount=r.amount,currency=r.currency,effective_date=r.effective_date,version=prior_version+1,
        operation_id=p_operation,operation_actor=actor,operation_input=jsonb_build_array(p_action,p_entry) where message_id=p_message;
      return public.hub_wallet_view(p_thread,array[p_message]);
    end if;
    if p_action='undo' and r.status in('posted','linked','draft','review') then
      if r.status='posted' then
        if exists(select 1 from public.wallet_expense_operations where id=r.operation_id and kind='confirm') then
          perform public.wallet_confirm_draft(r.transaction_id,r.operation_id,'{}',true);
          update public.hub_wallet_receipts set status='draft',version=prior_version+1,operation_id=p_operation,
            operation_actor=actor,operation_input=jsonb_build_array(p_action,p_entry) where message_id=p_message;
          return public.hub_wallet_view(p_thread,array[p_message]);
        else perform public.wallet_undo_post(r.transaction_id); end if;
      elsif r.status='draft' then
        update public.transactions set deleted_at=now() where id=r.transaction_id and is_draft and deleted_at is null;
        if not found then raise exception 'Draft already resolved' using errcode='40001'; end if;
      end if;
      new_status:=case when r.status='linked' then 'review' else 'undone' end; r.transaction_id:=null;
    elsif r.status in ('draft','review') and p_action in('dismiss','link','post') then
      if r.account_id is null and p_action in ('link','post') then
        select bound.id into r.account_id from public.hub_wallet_bindings b join public.accounts bound on bound.id=b.account_id
        where b.thread_id=t.id and b.user_id=actor and bound.user_id=actor and bound.visible and bound.type='expense'
          and bound.currency=r.currency and bound.currency=b.currency and b.private_mode=coalesce(t.is_private,false) for update of bound;
        if r.account_id is null then raise exception 'Configure Wallet' using errcode='40001'; end if;
      end if;
      if p_action='post' then
        if r.account_id is null then raise exception 'Configure Wallet'; end if;
        data:=p_entry || jsonb_build_object('account_id',r.account_id,'amount',r.amount,'date',r.effective_date,
          'description',m.content,'is_private',coalesce(t.is_private,false),'wallet_private_source',coalesce(t.is_private,false));
        if r.status='draft' then perform public.wallet_confirm_draft(r.transaction_id,p_operation,data,false);
        else r.transaction_id:=gen_random_uuid(); perform public.wallet_post_expense(r.transaction_id,data); end if;
        new_status:='posted';
      else
        if r.transaction_id is not null then
          update public.transactions set deleted_at=now() where id=r.transaction_id and is_draft and deleted_at is null;
          if not found then raise exception 'Draft already resolved' using errcode='40001'; end if;
        end if;
        r.transaction_id:=null; new_status:='dismissed';
        if p_action='link' then
          select * into tx from public.transactions where id=(p_entry->>'transaction_id')::uuid and user_id=actor and account_id=r.account_id
            and amount=r.amount and not is_draft and not is_debt_return and deleted_at is null
            and exists(select 1 from public.accounts where id=r.account_id and currency=r.currency and visible) for update;
          if not found or exists(select 1 from public.hub_message_actions where transaction_id=tx.id and action_type='transaction')
            then raise exception 'No eligible purchase' using errcode='40001'; end if;
          r.transaction_id:=tx.id; new_status:='linked';
        end if;
      end if;
    else raise exception 'Receipt changed' using errcode='40001'; end if;
    update public.hub_wallet_receipts set account_id=r.account_id,transaction_id=r.transaction_id,status=new_status,version=prior_version+1,
      operation_id=p_operation,operation_actor=actor,operation_input=jsonb_build_array(p_action,p_entry,previous) where message_id=p_message;
  end if;
  return public.hub_wallet_view(p_thread,array[p_message]);
end $$;

REVOKE ALL ON FUNCTION public.wallet_guard_legacy_count(), public.wallet_guard_closed_explanation(), public.wallet_observation_summary(public.wallet_observations,numeric),
 public.wallet_count_summary(public.wallet_cash_counts),public.hub_wallet_command(uuid,uuid,uuid,int,text,jsonb),
 public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean),
 public.wallet_observation_state(uuid,uuid),public.wallet_save_observation(uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean),
 public.wallet_observation_state(uuid,uuid),public.wallet_save_observation(uuid,jsonb,boolean) TO authenticated;
COMMIT;
