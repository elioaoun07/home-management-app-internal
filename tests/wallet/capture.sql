-- Synthetic two-phone fixture. Roll back every row, so this can run after other suites.
begin;
-- Simulate an existing permissive household policy; the private-source policy
-- must still prevent a partner reading per-purchase details and identifiers.
alter table public.transactions enable row level security;
grant select on public.transactions to authenticated;
create policy wallet_fixture_household_read on public.transactions for select to authenticated using (true);
alter table public.hub_chat_threads enable row level security;
alter table public.hub_messages enable row level security;
grant select on public.hub_chat_threads,public.hub_messages to authenticated;
create policy wallet_fixture_household_read on public.hub_chat_threads for select to authenticated using (true);
create policy wallet_fixture_household_read on public.hub_messages for select to authenticated using (true);
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); outsider uuid:=gen_random_uuid();
  wa uuid:=gen_random_uuid(); wb uuid:=gen_random_uuid(); ca uuid:=gen_random_uuid(); cb uuid:=gen_random_uuid();
  hh uuid:=gen_random_uuid(); private_chat uuid:=gen_random_uuid(); shared_chat uuid:=gen_random_uuid();
  msg uuid:=gen_random_uuid(); shared_msg uuid:=gen_random_uuid(); second_msg uuid:=gen_random_uuid();
  prior_tx uuid:=gen_random_uuid(); draft uuid:=gen_random_uuid(); op uuid:=gen_random_uuid(); req jsonb; v jsonb; cash numeric;
begin
  insert into auth.users values(a),(b),(outsider);
  insert into public.accounts(id,user_id,name,type) values(wa,a,'My Wallet','expense'),(wb,b,'Her Wallet','expense');
  insert into public.account_balances(account_id,user_id,balance,balance_set_at) values(wa,a,100,'2026-12-01T00:00:00Z'),(wb,b,70,'2026-12-01T00:00:00Z');
  insert into public.user_categories(id,user_id,name,account_id) values(ca,a,'Coffee',wa),(cb,b,'Groceries',wb);
  insert into public.household_links(id,code,owner_user_id,owner_email,partner_user_id,partner_email)
    values(hh,hh::text,a,'a@example.test',b,'b@example.test');
  insert into public.hub_chat_threads(id,household_id,created_by,title,purpose,is_private)
    values(private_chat,hh,a,'Mine','budget',true),(shared_chat,hh,a,'Budget','budget',false);
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.hub_wallet_settings(private_chat,wa);
  -- A count newer than the purchase/message date does not turn a private capture into a cash correction.
  perform public.wallet_save_observation(wa,jsonb_build_object('check_id',gen_random_uuid(),'mode','observe','counted',85,
    'seen_posted',100,'seen_expected',100,'seen_revision',public.wallet_observation_state(wa)->>'wallet_revision','local_date','2026-12-09'));
  req:=jsonb_build_object('account_id',wa,'amount',7,'wallet_cash_status','paid','description','Private draft','is_private',true);
  v:=public.wallet_create_draft(draft,req);
  if v->>'wallet_cash_status'<>'paid' or v is distinct from public.wallet_create_draft(draft,req) then raise exception 'draft retry'; end if;
  begin perform public.wallet_create_draft(draft,req||'{"amount":8}'); raise exception 'Changed replay'; exception when unique_violation then null; end;
  begin perform public.wallet_create_draft(gen_random_uuid(),req||jsonb_build_object('account_id',wb)); raise exception 'Private partner draft'; exception when insufficient_privilege then null; end;
  v:=public.wallet_create_draft(gen_random_uuid(),req||'{"scheduled_date":"2026-12-08"}');
  if v->>'wallet_cash_status'<>'review' then raise exception 'scheduled reserved cash'; end if;
  update public.transactions set deleted_at=now() where user_id=a and is_draft;
  req:=jsonb_build_object('account_id',wa,'category_id',ca,'amount',12,'currency','USD','description','coffee $12',
    'date','2026-12-07','seen_check','2026-12-01T00:00:00Z');
  perform public.hub_wallet_command(private_chat,msg,op,0,'send_post',req);
  perform public.hub_wallet_command(private_chat,msg,op,0,'send_post',req);
  if public.hub_wallet_replay(private_chat,msg,op,'send_post',req)#>>'{receipts,0,status}' is distinct from 'posted' then raise exception 'Lost response failed to recover'; end if;
  begin perform public.hub_wallet_replay(private_chat,msg,op,'send_post',req||'{"amount":9}'); raise exception 'Changed replay accepted'; exception when serialization_failure then null; end;
  select balance into cash from public.account_balances where account_id=wa;
  if cash<>88 or not(select is_private from public.transactions where id=msg) then raise exception 'private post/replay'; end if;
  if public.hub_wallet_source(msg)->>'message_id' is distinct from msg::text then raise exception 'owner source link'; end if;
  begin update public.hub_chat_threads set is_private=false where id=private_chat; raise exception 'Private audience changed'; exception when unique_violation then null; end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  if public.hub_wallet_source(msg) is not null then raise exception 'private source disclosed'; end if;
  execute 'set local role authenticated';
  if exists(select 1 from public.transactions where id=msg) then raise exception 'private capture appeared as masked'; end if;
  if exists(select 1 from public.hub_messages where id=msg) or exists(select 1 from public.hub_chat_threads where id=private_chat) then raise exception 'Private raw chat disclosed'; end if;
  execute 'reset role';
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.hub_wallet_command(private_chat,msg,gen_random_uuid(),1,'undo','{}');
  if (select balance from public.account_balances where account_id=wa)<>100 then raise exception 'private inverse'; end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  begin perform public.hub_wallet_view(private_chat,array[msg]); raise exception 'Private read allowed'; exception when insufficient_privilege then null; end;
  perform public.hub_wallet_settings(shared_chat,wb);
  -- The payer can receive an ordinary paid draft despite a newer physical observation.
  perform public.wallet_save_observation(wb,jsonb_build_object('check_id',gen_random_uuid(),'mode','observe','counted',50,
    'seen_posted',70,'seen_expected',70,'seen_revision',public.wallet_observation_state(wb)->>'wallet_revision','local_date','2026-12-09'));
  insert into public.hub_messages(id,thread_id,household_id,sender_user_id,content) values(shared_msg,shared_chat,hh,a,'$20 groceries'),(second_msg,shared_chat,hh,a,'$20 groceries');
  perform set_config('request.jwt.claim.sub',a::text,true); op:=gen_random_uuid();
  req:=jsonb_build_object('payer_id',b,'amount',20,'currency','USD','date','2026-12-07','verified_text','$20 groceries');
  v:=public.hub_wallet_command(shared_chat,shared_msg,op,0,'assign',req);
  if v#>>'{receipts,0,status}'<>'draft' or v#>>'{receipts,0,transaction_id}' is not null then raise exception 'sender status privacy'; end if;
  if (select sum(amount) from public.transactions where user_id=b and is_draft and deleted_at is null)<>20 then raise exception 'reserve once'; end if;
  perform public.hub_wallet_command(shared_chat,shared_msg,op,0,'assign',req);
  begin perform public.hub_wallet_command(shared_chat,shared_msg,gen_random_uuid(),0,'assign',req); raise exception 'Retag race'; exception when serialization_failure then null; end;
  begin perform public.hub_wallet_command(shared_chat,shared_msg,gen_random_uuid(),1,'post',jsonb_build_object('category_id',cb)); raise exception 'Sender posted'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.hub_wallet_command(shared_chat,shared_msg,gen_random_uuid(),1,'post',jsonb_build_object('category_id',cb));
  if (select balance from public.account_balances where account_id=wb)<>50 then raise exception 'payer debit'; end if;
  v:=public.hub_wallet_command(shared_chat,shared_msg,gen_random_uuid(),2,'undo','{}');
  if v#>>'{receipts,0,status}'<>'draft' or (select balance from public.account_balances where account_id=wb)<>70 then raise exception 'undo post must restore reservation'; end if;
  perform public.hub_wallet_command(shared_chat,shared_msg,gen_random_uuid(),3,'post',jsonb_build_object('category_id',cb));
  perform public.wallet_post_expense(prior_tx,jsonb_build_object('amount',20,'account_id',wb,'category_id',cb,'date','2026-12-07'));
  perform set_config('request.jwt.claim.sub',a::text,true);
  v:=public.hub_wallet_command(shared_chat,second_msg,gen_random_uuid(),0,'assign',req);
  if v#>>'{receipts,0,status}'<>'review' then raise exception 'existing purchase double reserved'; end if;
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.hub_wallet_command(shared_chat,second_msg,gen_random_uuid(),1,'link',jsonb_build_object('transaction_id',prior_tx));
  if public.hub_wallet_source(prior_tx)->>'message_id' is distinct from second_msg::text then raise exception 'linked receipt source'; end if;
  update public.hub_messages set hidden_for=array[b] where id=second_msg;
  if public.hub_wallet_source(prior_tx) is not null then raise exception 'hidden source exposed'; end if;
  update public.hub_messages set hidden_for='{}' where id=second_msg;
  perform public.hub_wallet_command(shared_chat,second_msg,gen_random_uuid(),2,'undo','{}');
  if public.hub_wallet_source(prior_tx) is not null then raise exception 'link remained after Undo'; end if;
  if (select balance from public.account_balances where account_id=wb)<>30 or (select deleted_at from public.transactions where id=prior_tx) is not null then raise exception 'link inverse destroyed original'; end if;
  perform set_config('request.jwt.claim.sub',outsider::text,true);
  execute 'set local role authenticated';
  if exists(select 1 from public.hub_messages where id=shared_msg) then raise exception 'Unrelated direct message read'; end if;
  execute 'reset role';
  begin perform public.hub_wallet_view(shared_chat,array[shared_msg]); raise exception 'Unrelated read allowed'; exception when insufficient_privilege then null; end;
  if has_function_privilege('authenticated','public.hub_wallet_authorized_command(uuid,uuid,uuid,uuid,int,text,jsonb)','execute') then raise exception 'Direct privileged command'; end if;
end $$;
rollback;
