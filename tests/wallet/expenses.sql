BEGIN;
-- A synthetic household, with separate transactions for statement order.
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
INSERT INTO auth.users VALUES(auth.uid());
INSERT INTO public.accounts(id,user_id,name,type,currency) VALUES
  ('20000000-0000-4000-8000-000000000001',auth.uid(),'Wallet','expense','USD');
INSERT INTO public.user_categories(id,user_id,account_id,name) VALUES
  ('30000000-0000-4000-8000-000000000001',auth.uid(),'20000000-0000-4000-8000-000000000001','Food');
CREATE TEMP TABLE inputs AS SELECT
  '20000000-0000-4000-8000-000000000001'::uuid wallet, gen_random_uuid() purchase, gen_random_uuid() draft,
  gen_random_uuid() check_id, gen_random_uuid() confirm, gen_random_uuid() deletion,
  jsonb_build_object('account_id','20000000-0000-4000-8000-000000000001','category_id','30000000-0000-4000-8000-000000000001',
    'description','Coffee','amount',12,'date',current_date) entry;
COMMIT;
BEGIN;
INSERT INTO public.account_balances(account_id,user_id,balance) SELECT wallet,auth.uid(),100 FROM inputs;
SELECT public.wallet_save_observation(wallet,jsonb_build_object('check_id',check_id,'mode','match',
  'seen_posted',100,'seen_expected',100,'seen_revision','1','observed_at',clock_timestamp()-interval '1 minute','local_date',current_date)) FROM inputs;
COMMIT;
BEGIN;
SELECT public.wallet_create_draft(draft,entry||'{"wallet_cash_status":"paid"}') FROM inputs;
COMMIT;
BEGIN;
SELECT public.wallet_confirm_draft(draft,confirm,entry) FROM inputs;
COMMIT;
BEGIN;
DO $$ DECLARE i inputs; s jsonb; BEGIN SELECT * INTO i FROM inputs;
  PERFORM public.wallet_confirm_draft(i.draft,i.confirm,i.entry);
  s:=public.wallet_count_state(i.wallet);
  ASSERT (s->>'posted_balance')::numeric=88 AND (s->>'expected_cash')::numeric=88;
  ASSERT (SELECT delta=0 FROM public.wallet_statement_entries WHERE source_id=i.draft AND change_type='draft_confirmed');
  PERFORM public.wallet_confirm_draft(i.draft,i.confirm,'{}',true);
  PERFORM public.wallet_confirm_draft(i.draft,i.confirm,'{}',true);
  s:=public.wallet_count_state(i.wallet);
  ASSERT (s->>'posted_balance')::numeric=100 AND (s->>'expected_cash')::numeric=88;
END $$;
COMMIT;
BEGIN;
SELECT public.wallet_post_expense(purchase,entry||'{"amount":6}') FROM inputs;
COMMIT;
BEGIN;
DO $$ DECLARE i inputs; s jsonb; BEGIN SELECT * INTO i FROM inputs;
  PERFORM public.wallet_post_expense(i.purchase,i.entry||'{"amount":6}');
  BEGIN PERFORM public.wallet_post_expense(i.purchase,i.entry); ASSERT false; EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM public.wallet_change_transaction(i.purchase,'edit','{"amount":8}');
  ASSERT (public.wallet_count_state(i.wallet)->>'expected_cash')::numeric=80;
  PERFORM public.wallet_change_transaction(i.purchase,'delete','{}',i.deletion);
  PERFORM public.wallet_change_transaction(i.purchase,'delete','{}',i.deletion);
  ASSERT (public.wallet_count_state(i.wallet)->>'expected_cash')::numeric=88;
  PERFORM public.wallet_change_transaction(i.purchase,'restore','{}');
  PERFORM public.wallet_change_transaction(i.purchase,'delete','{}',i.deletion);
  ASSERT (public.wallet_count_state(i.wallet)->>'expected_cash')::numeric=80;
  PERFORM public.wallet_change_transaction(i.draft,'delete','{"draft_only":true}');
  ASSERT (public.wallet_count_state(i.wallet)->>'expected_cash')::numeric=92;
  PERFORM public.wallet_change_transaction(i.draft,'restore','{"draft_only":true}');
  ASSERT (public.wallet_count_state(i.wallet)->>'expected_cash')::numeric=80;
  s:=public.wallet_read_statement(i.wallet,(public.wallet_observation_state(i.wallet)->'last_count'->>'recorded_at')::timestamptz);
  ASSERT 100+(SELECT sum((r->>'delta')::numeric) FROM jsonb_array_elements(s) r)=80;
  ASSERT NOT has_table_privilege('authenticated','public.wallet_statement_entries','select');
  PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  BEGIN PERFORM public.wallet_change_transaction(i.purchase,'delete','{}'); ASSERT false; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.wallet_read_statement(i.wallet,clock_timestamp()); ASSERT false; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;

COMMIT;

-- A private chat capture leaves no description on the generic audit trail.
DO $$ DECLARE i inputs; tid uuid:=gen_random_uuid(); BEGIN SELECT * INTO i FROM inputs;
  PERFORM public.wallet_post_expense(tid,i.entry||'{"is_private":true,"wallet_private_source":true}');
  ASSERT EXISTS(SELECT 1 FROM public.account_balance_history WHERE transaction_id=tid AND reason IS NULL AND private_source_owner=auth.uid());
END $$;

DO $$ DECLARE i inputs; partner uuid:=gen_random_uuid(); account uuid:=gen_random_uuid(); category uuid:=gen_random_uuid();
  ticket uuid:=gen_random_uuid(); BEGIN SELECT * INTO i FROM inputs;
  INSERT INTO auth.users VALUES(partner);
  INSERT INTO public.accounts(id,user_id,name,type,is_public) VALUES(account,partner,'Shared cash','expense',true);
  INSERT INTO public.user_categories(id,user_id,account_id,name) VALUES(category,partner,account,'Food');
  INSERT INTO public.household_links(code,owner_user_id,partner_user_id) VALUES(ticket::text,auth.uid(),partner);
  PERFORM public.wallet_post_expense(ticket,i.entry||jsonb_build_object('account_id',account,'category_id',category));
  UPDATE public.household_links SET active=false WHERE code=ticket::text;
  BEGIN PERFORM public.wallet_change_transaction(ticket,'delete','{}'); ASSERT false;
    EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  ASSERT (SELECT balance=-12 FROM public.account_balances WHERE account_id=account);
END $$;
