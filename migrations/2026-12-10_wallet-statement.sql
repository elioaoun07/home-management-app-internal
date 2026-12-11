-- Apply after wallet-counts, before opening the new Wallet. Starts at the next
-- observed count. Earlier history remains available from the original receipts.
BEGIN;
-- The legacy audit reader and realtime subscribers also see balance history.
-- Carry privacy on that row, so the SELECT policy has no per-row join.
ALTER TABLE public.account_balance_history ADD COLUMN IF NOT EXISTS private_source_owner uuid;
CREATE OR REPLACE FUNCTION public.wallet_mark_history_privacy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tx public.transactions;
BEGIN
  IF NEW.transaction_id IS NOT NULL THEN
    SELECT * INTO tx FROM public.transactions WHERE id=NEW.transaction_id;
    IF tx.is_private THEN NEW.reason:=NULL; END IF;
    IF tx.wallet_private_source THEN NEW.private_source_owner:=tx.user_id; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wallet_mark_private_history BEFORE INSERT ON public.account_balance_history
FOR EACH ROW EXECUTE FUNCTION public.wallet_mark_history_privacy();
REVOKE ALL ON FUNCTION public.wallet_mark_history_privacy() FROM PUBLIC,anon,authenticated;
DROP POLICY IF EXISTS wallet_private_source_owner ON public.account_balance_history;
CREATE POLICY wallet_private_source_owner ON public.account_balance_history AS RESTRICTIVE FOR SELECT
  USING (private_source_owner IS NULL OR private_source_owner=(SELECT auth.uid()));
CREATE TABLE IF NOT EXISTS public.wallet_statement_entries (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  db_transaction xid8 NOT NULL DEFAULT pg_current_xact_id(),
  source_kind text NOT NULL CHECK(source_kind IN ('transaction','transfer','audit')),
  source_id uuid NOT NULL,
  change_type text NOT NULL,
  delta numeric NOT NULL,
  effective_date date NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(account_id,db_transaction,source_kind,source_id)
);
CREATE INDEX IF NOT EXISTS wallet_statement_account_seq ON public.wallet_statement_entries(account_id,seq DESC);
CREATE INDEX IF NOT EXISTS wallet_statement_anchor ON public.wallet_statement_entries(account_id,source_id) WHERE source_kind='audit';
ALTER TABLE public.wallet_statement_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_statement_entries FROM PUBLIC,anon,authenticated;

-- The balance history supplies posted money. A paid draft contributes only
-- its unposted reservation. Categorizing it releases that reservation in the
-- same database transaction as the posted debit; the statement nets to zero.
CREATE OR REPLACE FUNCTION public.wallet_statement_record(p_account uuid,p_kind text,p_source uuid,p_change text,p_delta numeric,p_date date)
RETURNS void LANGUAGE sql SET search_path='' AS $$
  INSERT INTO public.wallet_statement_entries(account_id,source_kind,source_id,change_type,delta,effective_date)
    VALUES(p_account,p_kind,p_source,p_change,p_delta,p_date)
  ON CONFLICT(account_id,db_transaction,source_kind,source_id) DO UPDATE SET
    delta=wallet_statement_entries.delta+excluded.delta,change_type=excluded.change_type,effective_date=excluded.effective_date
$$;
CREATE OR REPLACE FUNCTION public.wallet_statement_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  PERFORM public.wallet_statement_record(NEW.account_id,CASE WHEN NEW.transfer_id IS NOT NULL THEN 'transfer'
    WHEN NEW.transaction_id IS NOT NULL THEN 'transaction' ELSE 'audit' END,
    coalesce(NEW.transfer_id,NEW.transaction_id,NEW.id),NEW.change_type,NEW.change_amount,NEW.effective_date);
  RETURN NULL;
END $$;
CREATE OR REPLACE FUNCTION public.wallet_statement_draft() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_paid numeric:=0; new_paid numeric:=0;
BEGIN
  IF TG_OP<>'INSERT' AND OLD.is_draft AND OLD.deleted_at IS NULL AND OLD.scheduled_date IS NULL AND NOT OLD.is_debt_return
    AND OLD.wallet_cash_status IS DISTINCT FROM 'review' AND OLD.amount>0 AND EXISTS(SELECT 1 FROM public.accounts WHERE id=OLD.account_id AND type='expense')
    THEN old_paid:=OLD.amount; END IF;
  IF TG_OP<>'DELETE' AND NEW.is_draft AND NEW.deleted_at IS NULL AND NEW.scheduled_date IS NULL AND NOT NEW.is_debt_return
    AND NEW.wallet_cash_status IS DISTINCT FROM 'review' AND NEW.amount>0 AND EXISTS(SELECT 1 FROM public.accounts WHERE id=NEW.account_id AND type='expense')
    THEN new_paid:=NEW.amount; END IF;
  IF TG_OP='UPDATE' AND old_paid=new_paid AND OLD.account_id=NEW.account_id THEN RETURN NULL; END IF;
  IF old_paid<>0 THEN PERFORM public.wallet_statement_record(OLD.account_id,'transaction',OLD.id,'draft_released',old_paid,OLD.date); END IF;
  IF new_paid<>0 THEN PERFORM public.wallet_statement_record(NEW.account_id,'transaction',NEW.id,'paid_draft',-new_paid,NEW.date); END IF;
  RETURN NULL;
END $$;
CREATE OR REPLACE TRIGGER wallet_statement_history_insert AFTER INSERT ON public.account_balance_history FOR EACH ROW EXECUTE FUNCTION public.wallet_statement_history();
CREATE OR REPLACE TRIGGER wallet_statement_draft_change AFTER INSERT OR UPDATE OR DELETE ON public.transactions FOR EACH ROW EXECUTE FUNCTION public.wallet_statement_draft();

CREATE OR REPLACE FUNCTION public.wallet_read_statement(p_account uuid,p_since timestamptz,p_before bigint DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE anchor bigint; rows jsonb;
BEGIN
  IF NOT public.wallet_count_access(p_account) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
  SELECT e.seq INTO anchor FROM public.wallet_cash_counts c JOIN public.wallet_statement_entries e ON
    e.account_id=c.account_id AND e.source_kind='audit' AND e.source_id=c.id WHERE c.account_id=p_account AND c.at=p_since;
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
REVOKE ALL ON FUNCTION public.wallet_statement_record(uuid,text,uuid,text,numeric,date),public.wallet_statement_history(),
  public.wallet_statement_draft(),public.wallet_read_statement(uuid,timestamptz,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_read_statement(uuid,timestamptz,bigint) TO authenticated;
COMMIT;
