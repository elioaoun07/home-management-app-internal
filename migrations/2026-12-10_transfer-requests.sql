-- migrations/2026-12-10_transfer-requests.sql
--
-- WHAT: transfer_requests table + wallet_transfer_request() command (BUD-98).
--       A household member asks the partner for money ("request $50 from
--       Wallet B to Wallet A"). The partner approves — optionally correcting
--       either account — and the approval runs the ordinary household transfer
--       (payer → requester) through wallet_write_transfer() in the SAME
--       transaction, so a request is answered at most once and the transfer
--       either exists with the approval or not at all.
-- WHY:  Expense › Move money could only send to the partner, never ask.
-- RUN:  manually in the Supabase SQL Editor, AFTER
--       2026-12-10_atomic-wallet-transfers.sql (wallet_write_transfer must exist).
--       Safe to re-run.
--
-- Money: creating, declining or cancelling a request moves nothing. Approving
-- posts exactly one household transfer (transfer_out on the payer's account,
-- transfer_in on the requester's). Undo of an approval ("reopen") reverses that
-- transfer with wallet_write_transfer('undo') and puts the request back to
-- pending.

BEGIN;

CREATE TABLE IF NOT EXISTS public.transfer_requests (
  id uuid PRIMARY KEY,
  requester_user_id uuid NOT NULL REFERENCES auth.users(id),
  payer_user_id uuid NOT NULL REFERENCES auth.users(id),
  household_link_id uuid NOT NULL REFERENCES public.household_links(id),
  -- As requested. The payer may approve from/to different accounts; the
  -- transfer row (transfer_id) records what actually moved.
  from_account_id uuid NOT NULL REFERENCES public.accounts(id),
  to_account_id uuid NOT NULL REFERENCES public.accounts(id),
  amount numeric NOT NULL CHECK (amount > 0),
  currency text NOT NULL,
  description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'declined', 'cancelled')),
  transfer_id uuid REFERENCES public.transfers(id),
  answered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT transfer_requests_two_people CHECK (requester_user_id <> payer_user_id),
  CONSTRAINT transfer_requests_approved_has_transfer
    CHECK ((status = 'approved') = (transfer_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS transfer_requests_payer_idx
  ON public.transfer_requests (payer_user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS transfer_requests_requester_idx
  ON public.transfer_requests (requester_user_id, status, created_at DESC);

-- Both parties read their own requests directly (no EXISTS subquery — Hard
-- Rule 20). Every write goes through wallet_transfer_request().
ALTER TABLE public.transfer_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.transfer_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.transfer_requests TO authenticated;
DROP POLICY IF EXISTS transfer_requests_parties_read ON public.transfer_requests;
CREATE POLICY transfer_requests_parties_read ON public.transfer_requests
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IN (requester_user_id, payer_user_id));

-- p_action:
--   create  (requester) body {from_account_id, to_account_id, amount, description?}
--   cancel  (requester)
--   decline (payer)
--   approve (payer)     body {operation_id, from_account_id?, to_account_id?, date?}
--   reopen  (whoever answered; the Undo of cancel/decline/approve)
--                       body {expected_answered_at, operation_id (approved only)}
-- Returns {request, transfer}; transfer is the receipt on approve, else null.
CREATE OR REPLACE FUNCTION public.wallet_transfer_request(
  p_request_id uuid, p_action text, p_body jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  req public.transfer_requests%ROWTYPE;
  pair public.household_links%ROWTYPE;
  partner uuid;
  source public.accounts%ROWTYPE;
  destination public.accounts%ROWTYPE;
  requested numeric;
  op uuid;
  receipt jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  IF p_request_id IS NULL OR p_action IS NULL
     OR p_action NOT IN ('create', 'cancel', 'decline', 'approve', 'reopen')
     OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text) > 4096
     OR char_length(p_body->>'description') > 500 THEN
    RAISE EXCEPTION 'Invalid transfer request' USING ERRCODE = '22023';
  END IF;
  -- Serializes a create replay before the row exists, and every answer after.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_request_id::text, 41));

  IF p_action = 'create' THEN
    requested := (p_body->>'amount')::numeric;
    SELECT * INTO req FROM public.transfer_requests WHERE id = p_request_id;
    IF FOUND THEN
      -- A retry of the same request returns it; a reused id with other content is refused.
      IF req.requester_user_id <> actor
         OR req.from_account_id IS DISTINCT FROM (p_body->>'from_account_id')::uuid
         OR req.to_account_id IS DISTINCT FROM (p_body->>'to_account_id')::uuid
         OR req.amount IS DISTINCT FROM requested
         OR req.description IS DISTINCT FROM coalesce(p_body->>'description', '') THEN
        RAISE EXCEPTION 'Request id already used' USING ERRCODE = '23505';
      END IF;
      RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
    END IF;
    IF requested IS NULL OR requested <= 0 OR requested::text IN ('NaN', 'Infinity') THEN
      RAISE EXCEPTION 'Invalid amount' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO pair FROM public.household_links
      WHERE active AND partner_user_id IS NOT NULL AND actor IN (owner_user_id, partner_user_id)
      ORDER BY created_at DESC LIMIT 1 FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'No household partner' USING ERRCODE = 'P0002'; END IF;
    partner := CASE WHEN pair.owner_user_id = actor THEN pair.partner_user_id ELSE pair.owner_user_id END;
    SELECT * INTO source FROM public.accounts WHERE id = (p_body->>'from_account_id')::uuid;
    SELECT * INTO destination FROM public.accounts WHERE id = (p_body->>'to_account_id')::uuid;
    IF source.id IS NULL OR destination.id IS NULL
       OR source.user_id IS DISTINCT FROM partner OR destination.user_id IS DISTINCT FROM actor
       OR NOT source.visible OR NOT destination.visible THEN
      RAISE EXCEPTION 'Account not available' USING ERRCODE = 'P0002';
    END IF;
    IF source.currency <> destination.currency THEN
      RAISE EXCEPTION 'Choose accounts in the same currency' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.transfer_requests (id, requester_user_id, payer_user_id, household_link_id,
      from_account_id, to_account_id, amount, currency, description)
    VALUES (p_request_id, actor, partner, pair.id, source.id, destination.id, requested,
      source.currency, coalesce(p_body->>'description', ''))
    RETURNING * INTO req;
    RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
  END IF;

  SELECT * INTO req FROM public.transfer_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND OR actor NOT IN (req.requester_user_id, req.payer_user_id) THEN
    RAISE EXCEPTION 'Request not found' USING ERRCODE = 'P0002';
  END IF;

  IF p_action IN ('cancel', 'decline') THEN
    IF actor <> (CASE p_action WHEN 'cancel' THEN req.requester_user_id ELSE req.payer_user_id END) THEN
      RAISE EXCEPTION 'Not your request to answer' USING ERRCODE = '42501';
    END IF;
    IF req.status = (CASE p_action WHEN 'cancel' THEN 'cancelled' ELSE 'declined' END) THEN
      RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
    END IF;
    IF req.status <> 'pending' THEN
      RAISE EXCEPTION 'Request already answered' USING ERRCODE = '40001';
    END IF;
    UPDATE public.transfer_requests
      SET status = CASE p_action WHEN 'cancel' THEN 'cancelled' ELSE 'declined' END,
          answered_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = req.id RETURNING * INTO req;
    RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
  END IF;

  IF p_action = 'approve' THEN
    IF actor <> req.payer_user_id THEN
      RAISE EXCEPTION 'Not your request to answer' USING ERRCODE = '42501';
    END IF;
    op := (p_body->>'operation_id')::uuid;
    IF op IS NULL THEN RAISE EXCEPTION 'Invalid transfer request' USING ERRCODE = '22023'; END IF;
    IF req.status = 'approved' AND req.transfer_id = op THEN
      SELECT o.receipt INTO receipt FROM public.wallet_transfer_operations o WHERE o.id = op;
      RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', receipt);
    END IF;
    IF req.status <> 'pending' THEN
      RAISE EXCEPTION 'Request already answered' USING ERRCODE = '40001';
    END IF;
    -- The payer may correct either account; the money still flows payer → requester.
    SELECT * INTO source FROM public.accounts
      WHERE id = coalesce((p_body->>'from_account_id')::uuid, req.from_account_id);
    SELECT * INTO destination FROM public.accounts
      WHERE id = coalesce((p_body->>'to_account_id')::uuid, req.to_account_id);
    IF source.id IS NULL OR destination.id IS NULL
       OR source.user_id <> actor OR destination.user_id <> req.requester_user_id THEN
      RAISE EXCEPTION 'Account not available' USING ERRCODE = 'P0002';
    END IF;
    IF source.currency <> req.currency OR destination.currency <> req.currency THEN
      RAISE EXCEPTION 'Choose accounts in the same currency' USING ERRCODE = '22023';
    END IF;
    -- The ordinary household transfer, authored by the payer. It re-checks the
    -- household link, visibility and currency, and posts both legs + audit.
    receipt := public.wallet_write_transfer(op, op, 'create', jsonb_strip_nulls(jsonb_build_object(
      'from_account_id', source.id,
      'to_account_id', destination.id,
      'amount', req.amount,
      'description', nullif(req.description, ''),
      'date', p_body->>'date',
      'transfer_type', 'household',
      'recipient_user_id', req.requester_user_id)));
    UPDATE public.transfer_requests
      SET status = 'approved', transfer_id = op,
          answered_at = clock_timestamp(), updated_at = clock_timestamp()
      WHERE id = req.id RETURNING * INTO req;
    RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', receipt);
  END IF;

  -- reopen: the Undo of the last answer.
  IF req.status = 'pending' THEN
    RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
  END IF;
  IF req.answered_at IS DISTINCT FROM (p_body->>'expected_answered_at')::timestamptz THEN
    RAISE EXCEPTION 'Request changed' USING ERRCODE = '40001';
  END IF;
  IF actor <> (CASE req.status WHEN 'cancelled' THEN req.requester_user_id ELSE req.payer_user_id END) THEN
    RAISE EXCEPTION 'Not your request to answer' USING ERRCODE = '42501';
  END IF;
  IF req.status = 'approved' THEN
    op := (p_body->>'operation_id')::uuid;
    IF op IS NULL THEN RAISE EXCEPTION 'Invalid transfer request' USING ERRCODE = '22023'; END IF;
    -- Refused (40001) if the transfer was edited or returned since: reverse those first.
    PERFORM public.wallet_write_transfer(op, req.transfer_id, 'undo',
      jsonb_build_object('reverses_operation', req.transfer_id));
  END IF;
  UPDATE public.transfer_requests
    SET status = 'pending', transfer_id = NULL, answered_at = NULL, updated_at = clock_timestamp()
    WHERE id = req.id RETURNING * INTO req;
  RETURN jsonb_build_object('request', to_jsonb(req), 'transfer', NULL);
END $$;
REVOKE ALL ON FUNCTION public.wallet_transfer_request(uuid, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wallet_transfer_request(uuid, text, jsonb) TO authenticated;

COMMIT;

-- Verify (read-only):
-- SELECT polname, pg_get_expr(polqual, polrelid) FROM pg_policy
--   WHERE polrelid = 'public.transfer_requests'::regclass;
-- SELECT has_function_privilege('authenticated', 'public.wallet_transfer_request(uuid,text,jsonb)', 'execute');
