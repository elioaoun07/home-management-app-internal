-- Runs AFTER the real owner-run upgrade on an isolated database with an existing correction.
CREATE OR REPLACE FUNCTION pg_temp.observation_request(w uuid,op uuid,mode text,amount numeric DEFAULT NULL) RETURNS jsonb
LANGUAGE sql AS $$
 SELECT jsonb_strip_nulls(jsonb_build_object('check_id',op,'mode',mode,'counted',amount,'local_date',current_date,
   'seen_posted',s->'posted_balance','seen_expected',s->'expected_cash','seen_revision',s->>'wallet_revision'))
 FROM (SELECT public.wallet_observation_state(w) s) q
$$;

CREATE FUNCTION pg_temp.reject_observation_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('fixture.fail_observation_receipt',true)='yes' AND NEW.change_type='cash_observed' THEN
   RAISE EXCEPTION 'injected receipt failure' USING ERRCODE='P1234';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER fixture_observation_history BEFORE INSERT ON public.account_balance_history
 FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_observation_history();

DO $$
DECLARE i legacy_wallet_fixture; acknowledgement uuid:=gen_random_uuid(); physical uuid:=gen_random_uuid(); expense uuid:=gen_random_uuid();
 s jsonb; req jsonb; result jsonb;
BEGIN
 SELECT * INTO STRICT i FROM legacy_wallet_fixture;
 PERFORM set_config('request.jwt.claim.sub',i.actor::text,true);
 s:=public.wallet_observation_state(i.wallet,i.check_id);
 ASSERT s->'count'->>'kind'='legacy' AND (s#>>'{active_observation,remaining}')::numeric=-20;
 ASSERT (s->>'expected_cash')::numeric=100 AND jsonb_array_length(s->'links')=1;
 ASSERT (SELECT i.audit=to_jsonb(h) FROM public.account_balance_history h WHERE h.id=i.check_id);
 ASSERT public.wallet_save_observation(i.wallet,i.request)=i.receipt||'{"replay":true}'::jsonb;
 ASSERT public.wallet_save_count(i.wallet,i.request)=i.receipt||'{"replay":true}'::jsonb;
 BEGIN PERFORM public.wallet_save_count(i.wallet,pg_temp.observation_request(i.wallet,gen_random_uuid(),'correct',40));
   RAISE EXCEPTION 'stale app created a cash correction'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT (SELECT balance=100 FROM public.account_balances WHERE account_id=i.wallet);
 -- The previous app already applied a correction and a partial explanation. A fresh physical
 -- observation switches the ordinary entry flow immediately, even inside that older period.
 PERFORM public.wallet_save_observation(i.wallet,pg_temp.observation_request(i.wallet,physical,'observe',93));
 req:=jsonb_build_object('account_id',i.wallet,'amount',4,'description','Forgotten lunch','category_id',i.category,'date',current_date-1);
 ASSERT (public.wallet_observation_state(i.wallet)->>'uses_observations')::boolean;
 ASSERT public.wallet_review_form_entry(expense,req,'UTC')->>'code'='ready';
 ASSERT (public.wallet_record_form_entry(expense,req,false,'{}','UTC',true)->>'id')::uuid=expense;
 ASSERT (public.wallet_observation_state(i.wallet)#>>'{active_observation,remaining}')::numeric=-3;
 ASSERT (SELECT i.audit=to_jsonb(h) FROM public.account_balance_history h WHERE h.id=i.check_id);
 ASSERT (SELECT undone_at IS NULL FROM public.wallet_count_explanations WHERE id=i.explanation_id);
 PERFORM public.wallet_undo_post(expense);
 PERFORM public.wallet_save_observation(i.wallet,jsonb_build_object('check_id',physical),true);
 ASSERT (public.wallet_observation_state(i.wallet)#>>'{active_observation,remaining}')::numeric=-20;
 req:=pg_temp.observation_request(i.wallet,acknowledgement,'match');
 result:=public.wallet_save_observation(i.wallet,req);
 ASSERT (result->>'delta')::numeric=0 AND (result->>'counted')::numeric=100;
 ASSERT public.wallet_observation_state(i.wallet)->'active_observation'='null';
 s:=public.wallet_observation_state(i.wallet,i.check_id);
 ASSERT (s#>>'{count,remaining}')::numeric=-20 AND (s#>>'{count,closed}')::boolean;
 ASSERT (s->>'expected_cash')::numeric=100 AND (s->>'posted_balance')::numeric=100;
 ASSERT public.wallet_review_form_entry(gen_random_uuid(),jsonb_build_object('account_id',i.wallet,'amount',8,'date',current_date-1),'UTC')->>'code'='ready';
 BEGIN PERFORM public.wallet_save_observation(i.wallet,jsonb_build_object('check_id',i.check_id),true);
   RAISE EXCEPTION 'stale app reversed an acknowledged count'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 BEGIN PERFORM public.wallet_explain_count(i.wallet,i.check_id,jsonb_build_object('operation_id',i.explanation_id),true);
   RAISE EXCEPTION 'stale app reopened an acknowledged link'; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT (SELECT i.audit=to_jsonb(h) FROM public.account_balance_history h WHERE h.id=i.check_id);
 PERFORM public.wallet_save_observation(i.wallet,jsonb_build_object('check_id',acknowledgement),true);
 ASSERT (public.wallet_observation_state(i.wallet)#>>'{active_observation,remaining}')::numeric=-20;
 PERFORM public.wallet_explain_count(i.wallet,i.check_id,jsonb_build_object('operation_id',i.explanation_id),true);
 PERFORM public.wallet_save_observation(i.wallet,jsonb_build_object('check_id',i.check_id),true);
 ASSERT (SELECT balance=130 FROM public.account_balances WHERE account_id=i.wallet);
 ASSERT (public.wallet_save_observation(i.wallet,jsonb_build_object('check_id',i.check_id),true)->>'replay')::boolean;
END $$;

DO $$
DECLARE a uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); empty_wallet uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid();
 first_id uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); matched uuid:=gen_random_uuid(); purchase uuid:=gen_random_uuid();
 unknown uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); edit_id uuid:=gen_random_uuid(); scheduled uuid:=gen_random_uuid();
 s jsonb; req jsonb; stale jsonb; e jsonb; paid jsonb; rec jsonb; historic jsonb; statement jsonb; checkpoint timestamptz:=clock_timestamp()-interval '8 days';
BEGIN
 INSERT INTO auth.users VALUES(a);
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 INSERT INTO public.accounts(id,user_id,name,type) VALUES(w,a,'Pocket money','expense'),(empty_wallet,a,'Never opened','expense');
 INSERT INTO public.user_categories(id,user_id,account_id,name) VALUES(cat,a,w,'Snacks');
 INSERT INTO public.account_balances(account_id,user_id,balance,balance_set_at) VALUES(w,a,130,checkpoint);
 req:=pg_temp.observation_request(empty_wallet,unknown,'observe',80);
 PERFORM set_config('fixture.fail_observation_receipt','yes',true);
 BEGIN PERFORM public.wallet_save_observation(empty_wallet,req);ASSERT false;EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL; END;
 ASSERT NOT EXISTS(SELECT FROM public.wallet_observations WHERE id=unknown);
 ASSERT (public.wallet_observation_state(empty_wallet)->>'wallet_revision')='0';
 PERFORM set_config('fixture.fail_observation_receipt','no',true);
 rec:=public.wallet_save_observation(empty_wallet,req);
 ASSERT (rec->>'delta')::numeric=0;
 ASSERT NOT EXISTS(SELECT FROM public.account_balances WHERE account_id=empty_wallet);
 s:=public.wallet_observation_state(empty_wallet);
 ASSERT NOT (s->>'initialized')::boolean AND (s->>'expected_cash')::numeric=0 AND (s#>>'{active_observation,remaining}')::numeric=80;
 PERFORM public.wallet_save_observation(empty_wallet,jsonb_build_object('check_id',unknown),true);
 ASSERT NOT EXISTS(SELECT FROM public.account_balances WHERE account_id=empty_wallet);
 ASSERT public.wallet_observation_state(empty_wallet)->'last_count'='null';
 PERFORM public.wallet_save_observation(empty_wallet,pg_temp.observation_request(empty_wallet,gen_random_uuid(),'observe',0));
 ASSERT (public.wallet_observation_state(empty_wallet)#>>'{active_observation,remaining}')::numeric=0;
 ASSERT NOT EXISTS(SELECT FROM public.account_balances WHERE account_id=empty_wallet);
 req:=pg_temp.observation_request(w,first_id,'observe',100);
 stale:=pg_temp.observation_request(w,gen_random_uuid(),'observe',90);
 rec:=public.wallet_save_observation(w,req);
 ASSERT (public.wallet_save_observation(w,req)->>'replay')::boolean;
 BEGIN PERFORM public.wallet_save_observation(w,req||'{"counted":120}'); ASSERT false; EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 ASSERT public.wallet_save_observation(w,stale)->>'code'='changed';
 ASSERT (SELECT count(*)=1 FROM public.wallet_observations WHERE account_id=w);
 ASSERT (SELECT balance=130 AND balance_set_at=checkpoint FROM public.account_balances WHERE account_id=w);
 s:=public.wallet_observation_state(w);
 ASSERT (s->>'expected_cash')::numeric=130 AND (s#>>'{active_observation,remaining}')::numeric=-30;
 ASSERT (s#>>'{active_observation,original_gap}')::numeric=-30 AND jsonb_array_length(s->'open_differences')=1;
 BEGIN PERFORM public.wallet_explain_count(w,first_id,jsonb_build_object('kind','new_expense','before_count',true,'operation_id',gen_random_uuid()));
   ASSERT false; EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
 e:=jsonb_build_object('account_id',w,'category_id',cat,'amount',20,'description','Late groceries','date',current_date-3);
 ASSERT public.wallet_review_form_entry(purchase,e,'UTC')->>'code'='ready';
 PERFORM public.wallet_record_form_entry(purchase,e,false,'{}','UTC',true);
 PERFORM public.wallet_record_form_entry(purchase,e,false,'{}','UTC',true);
 s:=public.wallet_observation_state(w);
 ASSERT (s->>'posted_balance')::numeric=110 AND (s#>>'{active_observation,remaining}')::numeric=-10;
 ASSERT (SELECT count(*)=1 FROM public.transactions WHERE id=purchase);
 -- The true purchase can be edited/undone through its normal path. No synthetic counter-entry.
 PERFORM public.wallet_change_transaction(purchase,'edit','{"amount":17}',edit_id);
 ASSERT (public.wallet_observation_state(w)#>>'{active_observation,remaining}')::numeric=-13;
 PERFORM public.wallet_change_transaction(purchase,'edit','{"amount":20}',gen_random_uuid());
 paid:=e||jsonb_build_object('amount',10,'wallet_cash_status','paid');
 PERFORM public.wallet_record_form_entry(draft,paid,true,'{}','UTC',true);
 PERFORM public.wallet_record_form_entry(draft,paid,true,'{}','UTC',true);
 s:=public.wallet_observation_state(w);
 ASSERT (s->>'expected_cash')::numeric=100 AND (s#>>'{active_observation,remaining}')::numeric=0;
 ASSERT (s#>>'{active_observation,id}')::uuid=first_id;
 PERFORM public.wallet_record_form_entry(scheduled,paid||jsonb_build_object('scheduled_date',current_date+2),true,'{}','UTC',true);
 ASSERT (public.wallet_observation_state(w)->>'expected_cash')::numeric=100;
 PERFORM public.wallet_confirm_draft(draft,gen_random_uuid(),paid);
 ASSERT (public.wallet_observation_state(w)->>'expected_cash')::numeric=100;
 PERFORM public.wallet_change_transaction(draft,'delete','{}',gen_random_uuid());
 ASSERT (public.wallet_observation_state(w)->>'expected_cash')::numeric=110;
 -- Recount while work is in progress. Original gap and transaction receipt survive.
 req:=pg_temp.observation_request(w,second_id,'observe',102);
 PERFORM public.wallet_save_observation(w,req);
 s:=public.wallet_observation_state(w);
 ASSERT (s#>>'{active_observation,id}')::uuid=second_id AND (s#>>'{active_observation,root_id}')::uuid=first_id;
 ASSERT (s#>>'{active_observation,original_gap}')::numeric=-30 AND (s#>>'{active_observation,remaining}')::numeric=-8;
 ASSERT (s#>>'{active_observation,root_recorded_at}')::timestamptz=(rec->>'balance_set_at')::timestamptz;
 ASSERT (s#>>'{active_observation,root_opening_cash}')::numeric=130;
 ASSERT (public.wallet_observation_state(w,first_id)#>>'{count,counted}')::numeric=100;
 BEGIN PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',first_id),true);ASSERT false;EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',second_id),true);
 ASSERT (public.wallet_save_observation(w,jsonb_build_object('check_id',second_id),true)->>'replay')::boolean;
 ASSERT (public.wallet_observation_state(w)#>>'{active_observation,remaining}')::numeric=-10;
 req:=pg_temp.observation_request(w,matched,'match')||jsonb_build_object('observation_id',first_id);
 ASSERT public.wallet_save_observation(w,req||jsonb_build_object('observation_id',gen_random_uuid()))->>'code'='changed';
 PERFORM public.wallet_save_observation(w,req);
 ASSERT (public.wallet_save_observation(w,req)->>'replay')::boolean;
 s:=public.wallet_observation_state(w,matched);
 ASSERT s->'active_observation'='null' AND (s#>>'{last_count,counted}')::numeric=100;
 ASSERT (s#>>'{count,remaining}')::numeric=-10 AND (s#>>'{count,original_gap}')::numeric=-30 AND (s#>>'{count,closed}')::boolean;
 ASSERT s#>>'{last_count,counted_at}'=rec->>'observed_at';
 ASSERT (SELECT balance=110 AND balance_set_at=checkpoint FROM public.account_balances WHERE account_id=w);
 historic:=public.wallet_observation_state(w,first_id)->'count';
 PERFORM public.wallet_post_expense(gen_random_uuid(),e||'{"amount":5}');
 ASSERT public.wallet_observation_state(w,first_id)->'count'=historic;
 ASSERT (public.wallet_observation_state(w,matched)#>>'{count,remaining}')::numeric=-10;
 statement:=public.wallet_read_statement(w,(rec->>'balance_set_at')::timestamptz);
 ASSERT EXISTS(SELECT FROM jsonb_array_elements(statement) row WHERE row->>'source_id'=first_id::text AND (row->>'opening')::boolean);
 ASSERT NOT EXISTS(SELECT FROM public.account_balance_history WHERE account_id=w AND change_type LIKE 'cash_%' AND (change_amount<>0 OR previous_balance<>new_balance));
 ASSERT NOT EXISTS(SELECT FROM public.account_balance_history WHERE account_id=w AND change_type='correction');
 PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',matched),true);
 ASSERT (public.wallet_observation_state(w)#>>'{active_observation,remaining}')::numeric=-5;
 ASSERT NOT has_table_privilege('authenticated','public.wallet_observations','select');
 PERFORM set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
 BEGIN PERFORM public.wallet_observation_state(w);ASSERT false;EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
 BEGIN PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',first_id),true);ASSERT false;EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL; END;
END $$;

-- Undo follows the actor who recorded the latest live receipt, including a partner
-- counting a visible shared Wallet. Ownership grants no inverse for another person's work.
DO $$
DECLARE owner_id uuid:=gen_random_uuid(); partner uuid:=gen_random_uuid(); w uuid:=gen_random_uuid();
 first_id uuid:=gen_random_uuid(); match_id uuid:=gen_random_uuid();
BEGIN
 INSERT INTO auth.users VALUES(owner_id),(partner);
 INSERT INTO public.household_links(code,owner_user_id,partner_user_id) VALUES(w::text,owner_id,partner);
 INSERT INTO public.accounts(id,user_id,name,type,is_public) VALUES(w,owner_id,'Shared cash','expense',true);
 PERFORM set_config('request.jwt.claim.sub',partner::text,true);
 EXECUTE 'SET LOCAL ROLE authenticated';
 PERFORM public.wallet_save_observation(w,pg_temp.observation_request(w,first_id,'observe',40));
 ASSERT public.wallet_observation_state(w,first_id)#>'{count,can_undo}'='true'::jsonb;
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
 ASSERT public.wallet_observation_state(w,first_id)#>'{count,can_undo}'='false'::jsonb;
 BEGIN PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',first_id),true);ASSERT false;EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 PERFORM public.wallet_save_observation(w,pg_temp.observation_request(w,match_id,'match'));
 ASSERT public.wallet_observation_state(w,match_id)#>'{count,can_undo}'='true'::jsonb;
 PERFORM set_config('request.jwt.claim.sub',partner::text,true);
 ASSERT public.wallet_observation_state(w,match_id)#>'{count,can_undo}'='false'::jsonb;
 ASSERT public.wallet_observation_state(w,first_id)#>'{count,can_undo}'='false'::jsonb;
 BEGIN PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',first_id),true);ASSERT false;EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;
 PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
 PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',match_id),true);
 ASSERT public.wallet_observation_state(w,match_id)#>'{count,can_undo}'='false'::jsonb;
 PERFORM set_config('request.jwt.claim.sub',partner::text,true);
 ASSERT public.wallet_observation_state(w,first_id)#>'{count,can_undo}'='true'::jsonb;
 PERFORM public.wallet_save_observation(w,jsonb_build_object('check_id',first_id),true);
 ASSERT public.wallet_observation_state(w,first_id)#>'{count,can_undo}'='false'::jsonb;
 EXECUTE 'RESET ROLE';
END $$;
