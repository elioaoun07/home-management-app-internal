-- Disposable PostgreSQL fixture only. Uses the real count and expense functions.
CREATE OR REPLACE FUNCTION pg_temp.wallet_fixture_fail_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF current_setting('wallet_fixture.fail_audit',true)='yes' THEN RAISE EXCEPTION 'injected fixture failure' USING ERRCODE='P1234'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wallet_fixture_fail_audit BEFORE INSERT ON public.account_balance_history
FOR EACH ROW EXECUTE FUNCTION pg_temp.wallet_fixture_fail_audit();
DO $$
DECLARE
 actor uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid(); partner uuid:=gen_random_uuid();
 wallet uuid:=gen_random_uuid(); fresh uuid:=gen_random_uuid(); savings uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid();
 first_id uuid:=gen_random_uuid(); diff_id uuid:=gen_random_uuid(); purchase uuid:=gen_random_uuid(); request_id uuid:=gen_random_uuid();
 draft uuid:=gen_random_uuid(); tr uuid:=gen_random_uuid();
 cmd jsonb; receipt jsonb; s jsonb; r jsonb; d date:=date '2026-12-09'; old_stamp timestamptz;
BEGIN
 INSERT INTO auth.users(id) VALUES(actor),(outsider),(partner);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 INSERT INTO public.accounts(id,user_id,name,type) VALUES(wallet,actor,'Wallet','expense'),(fresh,actor,'Unused','expense'),(savings,partner,'Partner','expense');
 INSERT INTO public.user_categories(id,user_id,account_id,name) VALUES(cat,actor,wallet,'Travel');
 s:=public.wallet_count_state(fresh);
 ASSERT s->'last_count'='null' AND NOT (s->>'initialized')::boolean;
 cmd:=jsonb_build_object('check_id',first_id,'mode','correct','counted',100,'seen_posted',0,'seen_expected',0,'seen_revision',s->>'wallet_revision','local_date',d);
 PERFORM set_config('wallet_fixture.fail_audit','yes',true);
 BEGIN PERFORM public.wallet_save_count(fresh,cmd); RAISE EXCEPTION 'Audit failure committed';
 EXCEPTION WHEN SQLSTATE 'P1234' THEN NULL; END;
 PERFORM set_config('wallet_fixture.fail_audit','no',true);
 ASSERT NOT EXISTS(SELECT FROM public.wallet_cash_counts WHERE id=first_id);
 ASSERT NOT EXISTS(SELECT FROM public.account_balances WHERE account_id=fresh);
 r:=public.wallet_save_count(fresh,cmd);
 ASSERT (r->>'delta')::numeric=100;
 r:=public.wallet_save_count(fresh,cmd);
 ASSERT (r->>'replay')::boolean;
 PERFORM public.wallet_save_count(fresh,jsonb_build_object('check_id',first_id),true);
 ASSERT NOT EXISTS(SELECT FROM public.account_balances WHERE account_id=fresh);
 ASSERT public.wallet_count_state(fresh)->'last_count'='null';
 ASSERT (public.wallet_save_count(fresh,jsonb_build_object('check_id',first_id),true)->>'replay')::boolean;
 BEGIN PERFORM public.wallet_save_count(fresh,cmd);RAISE EXCEPTION 'Reversed check replayed';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL; END;

 first_id:=gen_random_uuid();
 INSERT INTO public.account_balances(account_id,user_id,balance,balance_set_at) VALUES(wallet,actor,100,NULL);
 s:=public.wallet_count_state(wallet);
 ASSERT s->'last_count'='null';
 cmd:=jsonb_build_object('check_id',first_id,'mode','match','seen_posted',100,'seen_expected',100,'seen_revision',s->>'wallet_revision','local_date',d);
 receipt:=public.wallet_save_count(wallet,cmd);old_stamp:=(receipt->>'balance_set_at')::timestamptz;
 INSERT INTO public.transactions(id,user_id,account_id,date,amount,description,is_draft,wallet_cash_status) VALUES(draft,actor,wallet,d,12,'Coffee',true,'paid');
 INSERT INTO public.transactions(user_id,account_id,date,amount,description,is_draft,scheduled_date) VALUES(actor,wallet,d+1,8,'Planned',true,d+1);
 s:=public.wallet_count_state(wallet);
 ASSERT (s->>'posted_balance')::numeric=100 AND (s->>'expected_cash')::numeric=88;
 cmd:=jsonb_build_object('check_id',diff_id,'mode','correct','counted',78,'seen_posted',100,'seen_expected',88,'seen_revision',s->>'wallet_revision','local_date',d);
 -- A same-value draft revision still rejects a stale check.
 UPDATE public.transactions SET description='Coffee receipt' WHERE id=draft;
 ASSERT public.wallet_save_count(wallet,cmd)->>'code'='changed';
 cmd:=cmd||jsonb_build_object('seen_revision',public.wallet_count_state(wallet)->>'wallet_revision');
 receipt:=public.wallet_save_count(wallet,cmd);
 ASSERT (receipt->>'delta')::numeric=-10;
 cmd:=jsonb_build_object('account_id',wallet,'amount',3,'date',d,'description','Late bus','category_id',cat);
 r:=public.wallet_review_form_entry(purchase,cmd,'UTC');
 ASSERT r->>'code'='count_overlap' AND (r->>'can_explain')::boolean;
 ASSERT NOT EXISTS(SELECT FROM public.transactions WHERE id=purchase);
 ASSERT public.wallet_review_form_entry(purchase,cmd||jsonb_build_object('date',d+2),'UTC')->>'code'='ready';
 ASSERT NOT EXISTS(SELECT FROM public.transactions WHERE id=purchase);
 r:=public.wallet_record_form_entry(purchase,cmd,false,'{}','UTC',true);
 ASSERT r->>'code'='count_overlap' AND (r->'counts'->0->>'id')::uuid=diff_id;
 ASSERT NOT EXISTS(SELECT FROM public.transactions WHERE id=purchase);
 r:=public.wallet_record_form_entry(purchase,cmd||'{"wallet_cash_status":"paid"}',true,'{}','UTC',true);
 ASSERT r->>'code'='count_overlap';
 -- A separate purchase requires a deliberate choice; a replay finds its same receipt.
 r:=public.wallet_record_form_entry(purchase,cmd,false,ARRAY[diff_id],'UTC',true);
 ASSERT (r->>'id')::uuid=purchase;
 r:=public.wallet_record_form_entry(purchase,cmd,false,ARRAY[diff_id],'UTC',true);
 ASSERT (r->>'id')::uuid=purchase AND (public.wallet_count_state(wallet)->>'expected_cash')::numeric=75;
 ASSERT public.wallet_review_form_entry(purchase,cmd,'UTC')->>'code'='recorded';
 PERFORM public.wallet_undo_post(purchase);
 ASSERT (public.wallet_review_form_entry(purchase,cmd,'UTC')->>'deleted')::boolean;
 purchase:=gen_random_uuid();
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.wallet_count_state(wallet,diff_id)->'candidates') c WHERE c->>'source_id'=draft::text);

 cmd:=jsonb_build_object('operation_id',request_id,'kind','new_expense','amount',6,'date',d,'description','Taxi','category_id',cat,'before_count',true);
 r:=public.wallet_explain_count(wallet,diff_id,cmd);
 ASSERT (r->>'remaining')::numeric=-4 AND (r->>'wallet_delta')::numeric=0;
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=78;
 ASSERT (public.wallet_explain_count(wallet,diff_id,cmd)->>'replay')::boolean;
 ASSERT public.wallet_review_form_entry(request_id,jsonb_build_object('account_id',wallet,'date',d,'amount',6),'UTC')->>'code'='recorded';
 BEGIN PERFORM public.wallet_record_form_entry(request_id,jsonb_build_object('account_id',wallet,'amount',6,'date',d,'category_id',cat),
  false,ARRAY[diff_id],'UTC',true);RAISE EXCEPTION 'Normal replay duplicated explained purchase';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 ASSERT (SELECT count(*)=1 FROM public.transactions WHERE id=request_id);
 BEGIN PERFORM public.wallet_explain_count(wallet,diff_id,cmd||'{"amount":5}'); RAISE EXCEPTION 'changed replay accepted';
 EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 BEGIN UPDATE public.transactions SET amount=9 WHERE id=request_id;RAISE EXCEPTION 'edited linked cash';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=78;
 ASSERT (public.wallet_count_state(wallet,diff_id)->'count'->>'remaining')::numeric=-10;
 ASSERT (SELECT deleted_at IS NOT NULL FROM public.transactions WHERE id=request_id);

 -- Splitting the linked purchase creates one request. Undo cancels an unclaimed request.
 INSERT INTO public.household_links(code,owner_user_id,partner_user_id,active) VALUES('count-fixture',actor,partner,true);
 request_id:=gen_random_uuid();
 cmd:=cmd||jsonb_build_object('operation_id',request_id,'split_requested',true,'is_private',false,'total_bill_amount',12);
 PERFORM public.wallet_explain_count(wallet,diff_id,cmd);
 ASSERT (SELECT count(*)=1 FROM public.notifications WHERE transaction_id=request_id AND user_id=partner);
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);
 ASSERT NOT EXISTS(SELECT FROM public.notifications WHERE transaction_id=request_id);
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=78;

 PERFORM public.wallet_post_expense(purchase,jsonb_build_object('account_id',wallet,'amount',6,'date',d,'category_id',cat,'description','Forgotten taxi'));
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=72;
 request_id:=gen_random_uuid();
 cmd:=jsonb_build_object('operation_id',request_id,'kind','existing_expense','source_id',purchase,'before_count',true);
 r:=public.wallet_explain_count(wallet,diff_id,cmd);
 ASSERT (r->>'wallet_delta')::numeric=6 AND (public.wallet_count_state(wallet)->>'expected_cash')::numeric=78;
 ASSERT (public.wallet_count_state(wallet,diff_id)->'count'->>'remaining')::numeric=-4;
 ASSERT public.wallet_expense_links(purchase)->'counts'->0->>'id'=diff_id::text;
 ASSERT (public.wallet_expense_links(purchase)->'counts'->0->>'covered')::numeric=6;
 PERFORM set_config('request.jwt.claim.sub',partner::text,true);
 ASSERT public.wallet_expense_links(purchase)='{"counts":[],"handoffs":[]}'::jsonb;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=72 AND (SELECT deleted_at IS NULL FROM public.transactions WHERE id=purchase);
 ASSERT public.wallet_expense_links(purchase)->'counts'='[]'::jsonb;

 -- A second distinct receipt with the same amount is a second purchase until explicitly linked.
 request_id:=gen_random_uuid();
 cmd:=jsonb_build_object('operation_id',request_id,'kind','new_expense','amount',12,'date',d,'description','Two fares','before_count',true,'lbp_change_received',4);
 BEGIN PERFORM public.wallet_explain_count(wallet,diff_id,cmd);RAISE EXCEPTION 'Oversize silently accepted';EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;END;
 r:=public.wallet_explain_count(wallet,diff_id,cmd||'{"allow_partial":true}');
 ASSERT (r->>'wallet_delta')::numeric=-2 AND (r->>'remaining')::numeric=0;
 ASSERT (SELECT wallet_cash_status='paid' AND is_draft AND lbp_change_received=4 FROM public.transactions WHERE id=request_id);
 ASSERT (public.wallet_expense_links(request_id)->'counts'->0->>'covered')::numeric=10;
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=70;
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);
 ASSERT (public.wallet_count_state(wallet)->>'expected_cash')::numeric=72;

 -- A missed transfer can consume only this Wallet's interval; preserve the other leg.
 INSERT INTO public.transfers(id,user_id,from_account_id,to_account_id,date,amount) VALUES(tr,actor,wallet,savings,d,5);
 PERFORM public.wallet_apply_delta(wallet,-5,'transfer_out',actor,NULL,tr);
 PERFORM public.wallet_apply_delta(savings,5,'transfer_in',actor,NULL,tr);
 request_id:=gen_random_uuid();
 r:=public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id,'kind','transfer','source_id',tr,'before_count',true));
 ASSERT (r->>'remaining')::numeric=-5 AND (public.wallet_count_state(wallet)->>'expected_cash')::numeric=72;
 ASSERT (SELECT balance=5 FROM public.account_balances WHERE account_id=savings);
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);

 PERFORM public.wallet_save_count(wallet,jsonb_build_object('check_id',diff_id),true);
 ASSERT (SELECT balance_set_at=old_stamp FROM public.account_balances WHERE account_id=wallet);
 ASSERT (public.wallet_count_state(wallet)->'last_count'->>'id')::uuid=first_id;
 -- A posted refund explains a surplus; Undo preserves the original refund receipt.
 s:=public.wallet_count_state(wallet);diff_id:=gen_random_uuid();purchase:=gen_random_uuid();request_id:=gen_random_uuid();
 PERFORM public.wallet_save_count(wallet,jsonb_build_object('check_id',diff_id,'mode','correct','counted',(s->>'expected_cash')::numeric+4,
   'seen_posted',s->'posted_balance','seen_expected',s->'expected_cash','seen_revision',s->'wallet_revision','local_date',d));
 PERFORM public.wallet_post_expense(purchase,jsonb_build_object('account_id',wallet,'amount',-4,'date',d,'category_id',cat,'description','Refund'));
 cmd:=jsonb_build_object('operation_id',request_id,'kind','existing_expense','source_id',purchase,'before_count',true);
 r:=public.wallet_explain_count(wallet,diff_id,cmd);
 ASSERT (r->>'remaining')::numeric=0 AND (r->>'wallet_delta')::numeric=-4;
 PERFORM public.wallet_explain_count(wallet,diff_id,jsonb_build_object('operation_id',request_id),true);
 ASSERT (SELECT deleted_at IS NULL FROM public.transactions WHERE id=purchase);
 PERFORM set_config('request.jwt.claim.sub',outsider::text,true);
 BEGIN PERFORM public.wallet_count_state(wallet);RAISE EXCEPTION 'Read private wallet';EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL;END;
 BEGIN PERFORM public.wallet_explain_count(wallet,diff_id,cmd);RAISE EXCEPTION 'Linked outsider';EXCEPTION WHEN SQLSTATE 'PT404' THEN NULL;END;
END $$;
DROP TRIGGER wallet_fixture_fail_audit ON public.account_balance_history;
