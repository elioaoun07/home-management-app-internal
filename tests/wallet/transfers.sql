-- Synthetic PostgreSQL fixture. No remote connections or application data.
CREATE FUNCTION pg_temp.reject_receipt_leg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id::text=current_setting('test.fail_account',true) THEN RAISE EXCEPTION 'Injected receipt failure'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wallet_test_history_failure BEFORE INSERT ON public.account_balance_history
  FOR EACH ROW EXECUTE FUNCTION pg_temp.reject_receipt_leg();
DO $$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
  wa uuid:=gen_random_uuid(); wb uuid:=gen_random_uuid(); other_currency uuid:=gen_random_uuid();
  category uuid:=gen_random_uuid(); handoff uuid:=gen_random_uuid(); change_id uuid:=gen_random_uuid();
  purchase uuid:=gen_random_uuid(); link_id uuid:=gen_random_uuid(); edit_id uuid:=gen_random_uuid(); reversal_id uuid:=gen_random_uuid();
  cmd jsonb; return_cmd jsonb; expense jsonb; receipt jsonb;
BEGIN
  ASSERT NOT has_function_privilege('authenticated','public.wallet_apply_delta(uuid,numeric,text,uuid,uuid,uuid,text,date)','execute');
  ASSERT NOT has_table_privilege('authenticated','public.wallet_transfer_operations','select');
  INSERT INTO auth.users VALUES(a),(b),(stranger);
  INSERT INTO public.accounts(id,user_id,name,type,currency) VALUES(wa,a,'Wallet','expense','USD'),
    (wb,b,'Wallet','expense','USD'),(other_currency,b,'Cash LBP','expense','LBP');
  INSERT INTO public.household_links(code,owner_user_id,partner_user_id) VALUES(handoff::text,a,b);
  INSERT INTO public.user_categories(id,account_id,user_id,name) VALUES(category,wb,b,'Groceries');
  INSERT INTO public.account_balances(account_id,user_id,balance) VALUES(wa,a,100),(wb,b,20);
  cmd:=jsonb_build_object('amount',50,'from_account_id',wa,'to_account_id',wb,'transfer_type','household','date',current_date);
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  PERFORM public.wallet_save_observation(wa,jsonb_build_object('mode','observe','check_id',gen_random_uuid(),
    'counted',50,'local_date',current_date,'seen_expected',100,'seen_posted',100,'seen_revision',public.wallet_observation_state(wa)->>'wallet_revision'));
  PERFORM set_config('test.fail_account',wb::text,true);
  BEGIN
    PERFORM public.wallet_write_transfer(handoff,handoff,'create',cmd);
    RAISE EXCEPTION 'Expected injected failure' USING ERRCODE='23514';
  EXCEPTION WHEN raise_exception THEN ASSERT SQLERRM='Injected receipt failure'; END;
  ASSERT NOT EXISTS(SELECT 1 FROM public.transfers WHERE id=handoff);
  ASSERT NOT EXISTS(SELECT 1 FROM public.account_balance_history WHERE transfer_id=handoff);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=100;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  PERFORM set_config('test.fail_account','',true);
  BEGIN PERFORM public.wallet_write_transfer(handoff,handoff,'create',cmd||jsonb_build_object('to_account_id',other_currency));
    ASSERT false,'Unsupported household FX'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  receipt:=public.wallet_write_transfer(handoff,handoff,'create',cmd);
  ASSERT receipt=public.wallet_write_transfer(handoff,handoff,'create',cmd);
  ASSERT (SELECT count(*) FROM public.account_balance_history WHERE transfer_id=handoff)=2;
  BEGIN PERFORM public.wallet_write_transfer(handoff,handoff,'create',cmd||'{"description":"different"}');
    ASSERT false,'Reused id accepted changed request'; EXCEPTION WHEN unique_violation THEN NULL; END;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=50;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=70;
  ASSERT (public.wallet_observation_state(wa)#>>'{active_observation,remaining}')::numeric=0;
  PERFORM set_config('request.jwt.claim.sub',stranger::text,true);
  BEGIN PERFORM public.wallet_write_transfer(gen_random_uuid(),handoff,'delete','{}');
    ASSERT false,'Unrelated user can delete'; EXCEPTION WHEN no_data_found THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  expense:=jsonb_build_object('amount',40,'category_id',category,'description','Private groceries','date',current_date);
  PERFORM public.wallet_handoff_purchase(handoff,purchase,expense,false);
  PERFORM public.wallet_handoff_purchase(handoff,purchase,expense,false);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=30;
  return_cmd:=jsonb_build_object('amount',10,'from_account_id',wb,'to_account_id',wa,'transfer_type','household','return_of',handoff);
  PERFORM public.wallet_write_transfer(change_id,change_id,'create',return_cmd);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=60;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  ASSERT (public.wallet_observation_state(wa)#>>'{active_observation,remaining}')::numeric=-10;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  ASSERT (SELECT sum(amount) FROM public.transactions WHERE user_id=b AND deleted_at IS NULL)=40;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  ASSERT public.wallet_handoff_purchases(handoff)->'linked'='[]'::jsonb;
  ASSERT public.wallet_handoff_purchases(handoff)->'candidates'='[]'::jsonb;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  PERFORM public.wallet_handoff_purchase(handoff,purchase,'{}',true);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=60;
  -- An existing receipt may be linked/unlinked repeatedly without changing its balance or spending.
  purchase:=gen_random_uuid();
  PERFORM public.wallet_post_expense(purchase,expense||jsonb_build_object('account_id',wb,'is_private',true));
  PERFORM public.wallet_handoff_purchase(handoff,link_id,jsonb_build_object('transaction_id',purchase),false);
  ASSERT public.wallet_expense_links(purchase)->'handoffs'->0->>'id'=handoff::text;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  ASSERT public.wallet_expense_links(purchase)='{"counts":[],"handoffs":[]}'::jsonb;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  PERFORM public.wallet_handoff_purchase(handoff,link_id,'{}',true);
  ASSERT public.wallet_expense_links(purchase)->'handoffs'='[]'::jsonb;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  ASSERT (SELECT sum(amount) FROM public.transactions WHERE user_id=b AND deleted_at IS NULL)=40;
  PERFORM public.wallet_write_transfer(edit_id,change_id,'edit','{"amount":8}');
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=22;
  PERFORM public.wallet_write_transfer(reversal_id,change_id,'undo',jsonb_build_object('reverses_operation',edit_id));
  PERFORM public.wallet_write_transfer(reversal_id,change_id,'undo',jsonb_build_object('reverses_operation',edit_id));
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  edit_id:=gen_random_uuid();
  PERFORM public.wallet_write_transfer(edit_id,change_id,'delete','{}');
  PERFORM public.wallet_write_transfer(gen_random_uuid(),change_id,'undo',jsonb_build_object('reverses_operation',edit_id));
  ASSERT (SELECT deleted_at IS NULL FROM public.transfers WHERE id=change_id);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  PERFORM public.wallet_write_transfer(gen_random_uuid(),change_id,'delete','{}');
  cmd := (SELECT jsonb_build_object('expected_deleted_at',deleted_at) FROM public.transfers WHERE id=change_id);
  PERFORM public.wallet_write_transfer(gen_random_uuid(),change_id,'restore',cmd);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=20;
  BEGIN PERFORM public.wallet_write_transfer(gen_random_uuid(),change_id,'restore',cmd);
    ASSERT false,'Stale bin restore'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  -- Independent legacy delete evidence in both currencies is required.
  reversal_id:=gen_random_uuid();
  INSERT INTO public.transfers(id,user_id,from_account_id,to_account_id,amount,to_amount,exchange_rate,deleted_at)
    VALUES(reversal_id,b,wb,other_currency,10,895000,89500,clock_timestamp()-interval '1 minute');
  cmd := (SELECT jsonb_build_object('expected_deleted_at',deleted_at) FROM public.transfers WHERE id=reversal_id);
  BEGIN PERFORM public.wallet_write_transfer(gen_random_uuid(),reversal_id,'restore',cmd);
    ASSERT false,'Unproven deletion'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  INSERT INTO public.account_balance_history(account_id,user_id,transfer_id,new_balance,change_amount,change_type)
    VALUES(wb,b,reversal_id,20,10,'transfer_deleted'),(other_currency,b,reversal_id,0,-895000,'transfer_deleted');
  PERFORM public.wallet_write_transfer(gen_random_uuid(),reversal_id,'restore',cmd);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=10;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=other_currency)=895000;
END $$;
DROP TRIGGER wallet_test_history_failure ON public.account_balance_history;
