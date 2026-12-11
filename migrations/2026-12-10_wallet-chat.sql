-- Wallet capture. Owner-run, after wallet-expenses. Existing messages stay untouched.
-- Deploy with WALLET_CHAT_POSTING off; enable only after money, source-claim,
-- authorization and inverse fixtures and phone acceptance have passed.
begin;
do $$ begin
  if to_regprocedure('public.wallet_post_expense(uuid,jsonb)') is null
    or to_regprocedure('public.wallet_confirm_draft(uuid,uuid,jsonb,boolean)') is null
    or to_regprocedure('public.wallet_undo_post(uuid)') is null or to_regclass('public.wallet_cash_counts') is null then
    raise exception 'Apply the Wallet expense, draft and cash count commands first';
  end if;
end $$;

create table if not exists public.hub_wallet_bindings (
  thread_id uuid not null references public.hub_chat_threads(id),
  user_id uuid not null references auth.users(id),
  account_id uuid not null references public.accounts(id),
  currency text not null,
  private_mode boolean not null,
  primary key (thread_id, user_id)
);
create table if not exists public.hub_wallet_receipts (
  message_id uuid primary key references public.hub_messages(id),
  thread_id uuid not null references public.hub_chat_threads(id),
  payer_id uuid not null references auth.users(id),
  account_id uuid references public.accounts(id),
  transaction_id uuid references public.transactions(id),
  amount numeric not null check(amount > 0),
  currency text not null,
  effective_date date not null,
  status text not null check(status in ('review','draft','posted','linked','dismissed','undone')),
  version int not null,
  operation_id uuid not null,
  operation_actor uuid not null,
  operation_input jsonb not null
);
create unique index if not exists hub_wallet_receipts_transaction_key
  on public.hub_wallet_receipts(transaction_id) where transaction_id is not null;
create index if not exists hub_wallet_receipts_thread on public.hub_wallet_receipts(thread_id);
alter table public.hub_wallet_bindings enable row level security;
alter table public.hub_wallet_receipts enable row level security;
revoke all on public.hub_wallet_bindings, public.hub_wallet_receipts from public, anon, authenticated;

-- The catalog has legacy permissive household-wide SELECT policies. A single
-- initplan builds the viewer's thread IDs. The hot message scan only tests its
-- thread ID and hidden_for, including for direct PostgREST and realtime reads.
create or replace function public.hub_readable_thread_ids()
returns uuid[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(t.id),'{}'::uuid[]) from public.hub_chat_threads t
  join public.household_links l on l.id=t.household_id
  where l.active and auth.uid() in(l.owner_user_id,l.partner_user_id) and t.deleted_at is null
    and (not coalesce(t.is_private,false) or t.created_by=auth.uid())
$$;
revoke all on function public.hub_readable_thread_ids() from public,anon;
grant execute on function public.hub_readable_thread_ids() to authenticated;
drop policy if exists hub_private_thread_owner on public.hub_chat_threads;
create policy hub_private_thread_owner on public.hub_chat_threads as restrictive for select to authenticated
  using (not coalesce(is_private,false) or created_by=(select auth.uid()));
drop policy if exists hub_message_visible_thread on public.hub_messages;
create policy hub_message_visible_thread on public.hub_messages as restrictive for select to authenticated
  using (thread_id=any((select public.hub_readable_thread_ids())::uuid[]) and
    not((select auth.uid())=any(coalesce(hidden_for,'{}'::uuid[]))));

create or replace function public.hub_keep_private_wallet_audience()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if old.is_private and (not coalesce(new.is_private,false) or new.created_by is distinct from old.created_by
    or new.household_id is distinct from old.household_id) and exists(
      select 1 from public.hub_wallet_receipts where thread_id=old.id) then
    raise exception 'Private Wallet receipts belong in their original chat' using errcode='23505';
  end if;
  return new;
end $$;
revoke all on function public.hub_keep_private_wallet_audience() from public,anon,authenticated;
drop trigger if exists hub_keep_private_wallet_audience on public.hub_chat_threads;
create trigger hub_keep_private_wallet_audience before update of is_private,created_by,household_id on public.hub_chat_threads
  for each row execute function public.hub_keep_private_wallet_audience();

-- Only callable by nested commands; always recheck membership, thread purpose and privacy.
create or replace function public.hub_wallet_thread(p_thread uuid)
returns public.hub_chat_threads language plpgsql security definer set search_path = '' as $$
declare t public.hub_chat_threads;
begin
  select h.* into t from public.hub_chat_threads h join public.household_links l on l.id=h.household_id
  where h.id=p_thread and h.deleted_at is null and h.purpose='budget' and l.active
    and auth.uid() in(l.owner_user_id,l.partner_user_id) and (not coalesce(h.is_private,false) or h.created_by=auth.uid());
  if not found then raise exception 'Budget chat unavailable' using errcode='42501'; end if;
  return t;
end $$;
revoke all on function public.hub_wallet_thread(uuid) from public, anon, authenticated;

-- A financial receipt may disclose its source only while BOTH the original
-- transaction and its source chat are accessible to the current viewer.
create or replace function public.hub_wallet_source(p_transaction uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('thread_id',m.thread_id,'message_id',m.id,'content',m.content,'created_at',m.created_at)
  from public.transactions tx join public.accounts a on a.id=tx.account_id
  join lateral (
    select message_id from public.hub_wallet_receipts where transaction_id=tx.id and status in ('linked','posted','draft')
    union select message_id from public.hub_message_actions where transaction_id=tx.id and action_type='transaction'
  ) claim on true
  join public.hub_messages m on m.id=claim.message_id
  join public.hub_chat_threads t on t.id=m.thread_id join public.household_links h on h.id=t.household_id
  where tx.id=p_transaction and tx.deleted_at is null and h.active and auth.uid() in(h.owner_user_id,h.partner_user_id)
    and tx.user_id in(h.owner_user_id,h.partner_user_id)
    and (tx.user_id=auth.uid() or (not tx.is_private and a.is_public and a.visible))
    and (not coalesce(t.is_private,false) or t.created_by=auth.uid()) and t.deleted_at is null
    and m.deleted_at is null and not(auth.uid()=any(coalesce(m.hidden_for,'{}'::uuid[])))
  order by m.created_at desc,m.id limit 1
$$;
revoke all on function public.hub_wallet_source(uuid) from public,anon;
grant execute on function public.hub_wallet_source(uuid) to authenticated;

create or replace function public.hub_wallet_settings(p_thread uuid, p_account uuid)
returns void language plpgsql security definer set search_path='' as $$
declare thread public.hub_chat_threads; wallet_currency text;
begin
  thread:=public.hub_wallet_thread(p_thread);
  if p_account is null then
    delete from public.hub_wallet_bindings where thread_id=p_thread and user_id=auth.uid();
  else
    select currency into wallet_currency from public.accounts where id=p_account and user_id=auth.uid() and type='expense' and visible;
    if not found then raise exception 'Wallet unavailable' using errcode='42501'; end if;
    insert into public.hub_wallet_bindings values(p_thread,auth.uid(),p_account,wallet_currency,coalesce(thread.is_private,false))
      on conflict(thread_id,user_id) do update set account_id=excluded.account_id,currency=excluded.currency,private_mode=excluded.private_mode;
  end if;
end $$;

-- Only the payer can see the Wallet account or the target transaction.
create or replace function public.hub_wallet_view(p_thread uuid, p_messages uuid[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare binding uuid; statuses jsonb; thread public.hub_chat_threads;
begin
  thread:=public.hub_wallet_thread(p_thread);
  select a.id into binding from public.hub_wallet_bindings b join public.accounts a on a.id=b.account_id
    where b.thread_id=p_thread and b.user_id=auth.uid() and a.user_id=auth.uid() and a.type='expense' and a.visible
      and a.currency=b.currency and b.private_mode=coalesce(thread.is_private,false);
  select coalesce(jsonb_agg(jsonb_build_object('message_id',r.message_id,'payer_id',r.payer_id,
      'amount',r.amount,'currency',r.currency,'status',case when r.status='draft' and tx.deleted_at is not null then 'dismissed'
        when r.status='draft' and not tx.is_draft then 'posted' else r.status end,'version',r.version,
      'transaction_id',case when r.payer_id=auth.uid() then r.transaction_id end,
      'matches',case when r.payer_id=auth.uid() and r.status in ('draft','review') then
        (select coalesce(jsonb_agg(to_jsonb(candidates)), '[]'::jsonb) from (
          select tx.id,tx.description,tx.date from public.transactions tx
          where tx.user_id=auth.uid() and tx.account_id=coalesce(r.account_id,binding) and tx.amount=r.amount and not tx.is_draft
          and tx.deleted_at is null and not tx.is_debt_return and not exists
          (select 1 from public.hub_wallet_receipts other where other.transaction_id=tx.id)
          and not exists(select 1 from public.hub_message_actions act where act.transaction_id=tx.id and act.action_type='transaction')
          order by abs(tx.date-r.effective_date),tx.inserted_at desc limit 12
        ) candidates) else '[]'::jsonb end)), '[]'::jsonb)
    into statuses from public.hub_wallet_receipts r join public.hub_messages m on m.id=r.message_id
      left join public.transactions tx on tx.id=r.transaction_id
    where r.thread_id=p_thread and r.message_id=any(p_messages) and m.deleted_at is null
      and not(auth.uid()=any(coalesce(m.hidden_for,'{}'::uuid[])));
  return jsonb_build_object('account_id',binding,'receipts',statuses,'is_private',coalesce(thread.is_private,false));
end $$;

-- One locked source per message across both people, including manual conversion and Multi-add.
-- Recover an acknowledgement before classifying again. Categories, the last
-- count, source text or rollout switches may have changed after the first commit.
create or replace function public.hub_wallet_replay(p_thread uuid,p_message uuid,p_operation uuid,p_action text,p_entry jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.hub_wallet_receipts;
begin
  perform public.hub_wallet_thread(p_thread);
  select * into r from public.hub_wallet_receipts where thread_id=p_thread and message_id=p_message
    and operation_id=p_operation and operation_actor=auth.uid();
  if not found then return null; end if;
  if r.operation_input->>0 is distinct from p_action or ((r.operation_input->1)-'verified_text') is distinct from p_entry
    then raise exception 'Receipt changed' using errcode='40001'; end if;
  return public.hub_wallet_view(p_thread,array[p_message]);
end $$;
revoke all on function public.hub_wallet_replay(uuid,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.hub_wallet_replay(uuid,uuid,uuid,text,jsonb) to authenticated;

-- The actor is injected by the authenticated API only. The internal calls retain auth.uid().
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
      if p_action like 'send_%' and exists(select 1 from public.account_balances where account_id=a.id and
          balance_set_at is distinct from (p_entry->>'seen_check')::timestamptz) then
        raise exception 'Cash check changed. Review expense.' using errcode='40001';
      end if;
      if p_action in('send_post','convert_post') then
        perform public.wallet_post_expense(p_message,data); r.transaction_id:=p_message; new_status:='posted';
      elsif p_action<>'assign' or not exists(select 1 from public.transactions where user_id=target and account_id=a.id
        and amount=amount_value and not is_draft and deleted_at is null and date between effective-3 and effective+3) then
        if p_action='assign' and exists(select 1 from public.wallet_cash_counts c where c.account_id=a.id and c.undone_at is null and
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
-- SQL functions handling direct commands are called with a session JWT. By default
-- money commands are unavailable to clients even when this migration is installed.
revoke all on function public.hub_wallet_command(uuid,uuid,uuid,int,text,jsonb) from public,anon,authenticated;
create or replace function public.hub_wallet_authorized_command(p_actor uuid,p_thread uuid,p_message uuid,p_operation uuid,p_version int,p_action text,p_entry jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_actor is null then raise exception 'User required' using errcode='42501'; end if;
  perform set_config('request.jwt.claim.sub',p_actor::text,true);
  return public.hub_wallet_command(p_thread,p_message,p_operation,p_version,p_action,p_entry);
end $$;
revoke all on function public.hub_wallet_authorized_command(uuid,uuid,uuid,uuid,int,text,jsonb) from public,anon,authenticated;
grant execute on function public.hub_wallet_authorized_command(uuid,uuid,uuid,uuid,int,text,jsonb) to service_role;
revoke all on function public.hub_wallet_view(uuid,uuid[]), public.hub_wallet_settings(uuid,uuid) from public,anon;
grant execute on function public.hub_wallet_view(uuid,uuid[]), public.hub_wallet_settings(uuid,uuid) to authenticated;
-- After migration and acceptance, WALLET_CHAT_POSTING enables private capture.
-- Shared assignment and payer actions additionally require WALLET_SHARED_PAYER_POSTING.
-- Existing receipt reads, Undo and explicit manual conversion use the installed RPC.
commit;
