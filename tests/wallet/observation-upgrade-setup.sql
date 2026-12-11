-- Set up a real pre-upgrade correction and explanation before installing the new runbook.
CREATE TEMP TABLE legacy_wallet_fixture (
  actor uuid, wallet uuid, category uuid, check_id uuid, explanation_id uuid, request jsonb, receipt jsonb, audit jsonb
);
DO $$
DECLARE a uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); cat uuid:=gen_random_uuid(); c uuid:=gen_random_uuid();
 e uuid:=gen_random_uuid(); d date:=current_date-1; req jsonb; receipt jsonb;
BEGIN
 INSERT INTO auth.users VALUES(a);
 INSERT INTO public.accounts(id,user_id,name,type) VALUES(w,a,'Older wallet','expense');
 INSERT INTO public.user_categories(id,user_id,account_id,name) VALUES(cat,a,w,'Food');
 INSERT INTO public.account_balances(account_id,user_id,balance) VALUES(w,a,130);
 PERFORM set_config('request.jwt.claim.sub',a::text,true);
 PERFORM public.wallet_save_count(w,jsonb_build_object('check_id',gen_random_uuid(),'mode','match','local_date',d,
   'seen_posted',130,'seen_expected',130,'seen_revision',public.wallet_count_state(w)->>'wallet_revision'));
 req:=jsonb_build_object('check_id',c,'mode','correct','local_date',d,'seen_posted',130,'seen_expected',130,
   'seen_revision',public.wallet_count_state(w)->>'wallet_revision','counted',100);
 receipt:=public.wallet_save_count(w,req);
 PERFORM public.wallet_explain_count(w,c,jsonb_build_object('kind','new_expense','operation_id',e,'before_count',true,
   'amount',10,'date',d,'description','Old coffee','category_id',cat));
 INSERT INTO legacy_wallet_fixture SELECT a,w,cat,c,e,req,receipt,to_jsonb(h) FROM public.account_balance_history h WHERE h.id=c;
END $$;
