-- Synthetic PostgreSQL fixture for BUD-98 transfer requests. No remote connections or application data.
-- a asks b for money; b approves (optionally from another account), declines, or undoes.
DO $$
DECLARE
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); stranger uuid:=gen_random_uuid();
  wa uuid:=gen_random_uuid(); sa uuid:=gen_random_uuid(); wb uuid:=gen_random_uuid(); bank uuid:=gen_random_uuid();
  lbp uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid();
  op1 uuid:=gen_random_uuid(); op2 uuid:=gen_random_uuid(); op3 uuid:=gen_random_uuid(); op4 uuid:=gen_random_uuid();
  ask jsonb; result jsonb; again jsonb; answered text;
BEGIN
  ASSERT has_function_privilege('authenticated','public.wallet_transfer_request(uuid,text,jsonb)','execute');
  ASSERT NOT has_table_privilege('authenticated','public.transfer_requests','insert');
  ASSERT NOT has_table_privilege('authenticated','public.transfer_requests','update');
  INSERT INTO auth.users VALUES(a),(b),(stranger);
  INSERT INTO public.accounts(id,user_id,name,type,currency) VALUES
    (wa,a,'Wallet','expense','USD'),(sa,a,'Savings','saving','USD'),
    (wb,b,'Wallet','expense','USD'),(bank,b,'Bank','income','USD'),(lbp,b,'Cash LBP','expense','LBP');
  INSERT INTO public.household_links(code,owner_user_id,partner_user_id) VALUES(r1::text,a,b);
  INSERT INTO public.account_balances(account_id,user_id,balance) VALUES(wa,a,20),(wb,b,100),(bank,b,500);

  -- Asking moves nothing; a retry returns the same request.
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  ask:=jsonb_build_object('from_account_id',wb,'to_account_id',wa,'amount',50,'description','Groceries');
  result:=public.wallet_transfer_request(r1,'create',ask);
  ASSERT result->'request'->>'status'='pending' AND (result->'request'->>'payer_user_id')::uuid=b;
  ASSERT result->'request'->>'currency'='USD' AND result->'transfer'='null'::jsonb;
  ASSERT public.wallet_transfer_request(r1,'create',ask)->'request'=result->'request';
  ASSERT (SELECT count(*) FROM public.transfer_requests)=1;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=20;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=100;
  ASSERT NOT EXISTS(SELECT 1 FROM public.transfers);
  BEGIN PERFORM public.wallet_transfer_request(r1,'create',ask||'{"amount":60}');
    ASSERT false,'Reused id accepted other content'; EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(gen_random_uuid(),'create',ask||jsonb_build_object('from_account_id',sa));
    ASSERT false,'Requested from own account'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(gen_random_uuid(),'create',ask||jsonb_build_object('to_account_id',bank));
    ASSERT false,'Requested into partner account'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(gen_random_uuid(),'create',ask||jsonb_build_object('from_account_id',lbp));
    ASSERT false,'Mixed currencies'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(gen_random_uuid(),'create',ask||'{"amount":0}');
    ASSERT false,'Zero amount'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op1));
    ASSERT false,'Requester approved own request'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;

  PERFORM set_config('request.jwt.claim.sub',stranger::text,true);
  BEGIN PERFORM public.wallet_transfer_request(gen_random_uuid(),'create',ask);
    ASSERT false,'No partner'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(r1,'decline','{}');
    ASSERT false,'Stranger answered'; EXCEPTION WHEN no_data_found THEN NULL; END;

  -- b approves from Bank instead of the requested Wallet: Bank 500→450, a's Wallet 20→70.
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  BEGIN PERFORM public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op1,'to_account_id',bank));
    ASSERT false,'Paid into payer account'; EXCEPTION WHEN no_data_found THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op1,'from_account_id',lbp));
    ASSERT false,'Approved in another currency'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  result:=public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op1,'from_account_id',bank));
  ASSERT result->'request'->>'status'='approved' AND (result->'request'->>'transfer_id')::uuid=op1;
  ASSERT (result->'request'->>'from_account_id')::uuid=wb, 'The request keeps what was asked';
  ASSERT (result->'transfer'->>'from_account_id')::uuid=bank AND (result->'transfer'->>'to_account_id')::uuid=wa;
  ASSERT (SELECT user_id=b AND recipient_user_id=a AND transfer_type='household' AND amount=50 AND description='Groceries'
    FROM public.transfers WHERE id=op1);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=bank)=450;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=70;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=100;
  ASSERT (SELECT count(*) FROM public.account_balance_history WHERE transfer_id=op1)=2;
  -- Double tap: the same approval replays; a second approval is refused.
  again:=public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op1,'from_account_id',bank));
  ASSERT again->'transfer'=result->'transfer';
  BEGIN PERFORM public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op2));
    ASSERT false,'Approved twice'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT (SELECT count(*) FROM public.transfers)=1;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=70;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  BEGIN PERFORM public.wallet_transfer_request(r1,'cancel','{}');
    ASSERT false,'Cancelled after approval'; EXCEPTION WHEN serialization_failure THEN NULL; END;

  -- Undo of the approval reverses the transfer and reopens the request.
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  answered:=result->'request'->>'answered_at';
  BEGIN PERFORM public.wallet_transfer_request(r1,'reopen',jsonb_build_object('operation_id',op3,'expected_answered_at','2000-01-01T00:00:00Z'));
    ASSERT false,'Stale undo'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  result:=public.wallet_transfer_request(r1,'reopen',jsonb_build_object('operation_id',op3,'expected_answered_at',answered));
  ASSERT result->'request'->>'status'='pending' AND result->'request'->'transfer_id'='null'::jsonb;
  ASSERT (SELECT deleted_at IS NOT NULL FROM public.transfers WHERE id=op1);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=bank)=500;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=20;
  PERFORM public.wallet_transfer_request(r1,'reopen',jsonb_build_object('operation_id',op3,'expected_answered_at',answered));
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=20;

  -- Approved again with the requested accounts: Wallet 100→50, a's Wallet 20→70.
  result:=public.wallet_transfer_request(r1,'approve',jsonb_build_object('operation_id',op4,'date','2026-12-09'));
  ASSERT (SELECT date='2026-12-09' AND from_account_id=wb FROM public.transfers WHERE id=op4);
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=50;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=70;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=bank)=500;
  -- A stale Undo of the first approval cannot reverse the second.
  BEGIN PERFORM public.wallet_transfer_request(r1,'reopen',jsonb_build_object('operation_id',gen_random_uuid(),'expected_answered_at',answered));
    ASSERT false,'Stale undo reversed a later approval'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=70;

  -- Decline / cancel move nothing, and each Undo belongs to whoever answered.
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  PERFORM public.wallet_transfer_request(r2,'create',ask);
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  result:=public.wallet_transfer_request(r2,'decline','{}');
  ASSERT result->'request'->>'status'='declined';
  ASSERT public.wallet_transfer_request(r2,'decline','{}')->'request'=result->'request';
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  BEGIN PERFORM public.wallet_transfer_request(r2,'reopen',jsonb_build_object('expected_answered_at',result->'request'->>'answered_at'));
    ASSERT false,'Requester undid a decline'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  PERFORM public.wallet_transfer_request(r2,'reopen',jsonb_build_object('expected_answered_at',result->'request'->>'answered_at'));
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  result:=public.wallet_transfer_request(r2,'cancel','{}');
  ASSERT result->'request'->>'status'='cancelled';
  PERFORM set_config('request.jwt.claim.sub',b::text,true);
  BEGIN PERFORM public.wallet_transfer_request(r2,'approve',jsonb_build_object('operation_id',gen_random_uuid()));
    ASSERT false,'Approved a cancelled request'; EXCEPTION WHEN serialization_failure THEN NULL; END;
  BEGIN PERFORM public.wallet_transfer_request(r2,'reopen',jsonb_build_object('expected_answered_at',result->'request'->>'answered_at'));
    ASSERT false,'Payer undid a cancel'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  PERFORM set_config('request.jwt.claim.sub',a::text,true);
  ASSERT public.wallet_transfer_request(r2,'reopen',jsonb_build_object('expected_answered_at',result->'request'->>'answered_at'))
    ->'request'->>'status'='pending';
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wb)=50;
  ASSERT (SELECT balance FROM public.account_balances WHERE account_id=wa)=70;
  ASSERT (SELECT count(*) FROM public.transfers WHERE deleted_at IS NULL)=1;
END $$;
