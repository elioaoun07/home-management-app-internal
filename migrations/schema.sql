-- WARNING: This schema is for context only and is not meant to be run.
-- Table order and constraints may not be valid for execution.

CREATE TABLE public.accounts (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  type text NOT NULL CHECK (type = ANY (ARRAY['income'::text, 'expense'::text, 'saving'::text])),
  inserted_at timestamp with time zone NOT NULL DEFAULT now(),
  is_default boolean DEFAULT false,
  -- Independent of is_default (see 2026-08-26_accounts-default-income.sql) —
  -- is_default is the app-wide quick-entry default (any type); this is
  -- specifically which income account Statement Import's
  -- suggestAccountForRow() lands a received person-transfer in. Both are
  -- capped at one true row per user via a partial unique index + trigger;
  -- live DB is authoritative for those (see migrations/db-state.json).
  is_default_income boolean NOT NULL DEFAULT false,
  country_code text,
  location_name text,
  position integer NOT NULL DEFAULT 0,
  visible boolean NOT NULL DEFAULT true,
  is_public boolean NOT NULL DEFAULT false,
  currency text NOT NULL DEFAULT 'USD'::text,
  exchange_rate numeric NOT NULL DEFAULT 1 CHECK (exchange_rate > 0::numeric),
  CONSTRAINT accounts_pkey PRIMARY KEY (id),
  CONSTRAINT accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.user_categories (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  color text DEFAULT '#38bdf8'::text,
  inserted_at timestamp with time zone NOT NULL DEFAULT now(),
  parent_id uuid,
  account_id uuid NOT NULL,
  position integer NOT NULL DEFAULT 0 CHECK ("position" >= 0),
  visible boolean NOT NULL DEFAULT true,
  default_category_id uuid,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  slug text DEFAULT lower(regexp_replace(name, '[^a-z0-9]+'::text, '-'::text, 'g'::text)),
  classification text CHECK (classification = ANY (ARRAY['need'::text, 'want'::text, 'saving'::text])),
  CONSTRAINT user_categories_pkey PRIMARY KEY (id),
  CONSTRAINT user_categories_default_fk FOREIGN KEY (default_category_id) REFERENCES public.default_categories(id),
  CONSTRAINT user_categories_parent_fk FOREIGN KEY (parent_id) REFERENCES public.user_categories(id),
  CONSTRAINT user_categories_parent_fk FOREIGN KEY (user_id) REFERENCES public.user_categories(user_id),
  CONSTRAINT user_categories_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
CREATE TABLE public.transactions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  date date NOT NULL,
  amount numeric NOT NULL,
  description text NOT NULL DEFAULT ''::text,
  inserted_at timestamp with time zone NOT NULL DEFAULT now(),
  account_id uuid NOT NULL,
  category_id uuid,
  subcategory_id uuid,
  is_draft boolean NOT NULL DEFAULT false,
  voice_transcript text,
  confidence_score numeric,
  wallet_cash_status text CHECK (wallet_cash_status IN ('paid','review')),
  wallet_private_source boolean NOT NULL DEFAULT false CHECK (NOT wallet_private_source OR is_private),
  is_private boolean NOT NULL DEFAULT false,
  is_imported boolean NOT NULL DEFAULT false,
  split_requested boolean DEFAULT false,
  collaborator_id uuid,
  collaborator_amount numeric,
  collaborator_description text,
  split_completed_at timestamp with time zone,
  collaborator_account_id uuid,
  lbp_change_received numeric,
  scheduled_date date,
  is_debt_return boolean NOT NULL DEFAULT false,
  parent_transaction_id uuid,
  statement_hash text,
  bank_description text,
  deleted_at timestamp with time zone,
  receipt_url text,
  exchange_rate numeric CHECK (exchange_rate > 0::numeric),
  -- Optional trip tag. Decouples "counts toward this trip" from "sits in the
  -- trip's linked account" — pre-trip spend (visa, flights) paid from another
  -- account still belongs to the trip. NULL = untagged.
  trip_id uuid,
  CONSTRAINT transactions_pkey PRIMARY KEY (id),
  CONSTRAINT transactions_category_fk FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT transactions_subcategory_fk FOREIGN KEY (subcategory_id) REFERENCES public.user_categories(id),
  CONSTRAINT transactions_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT transactions_collaborator_id_fkey FOREIGN KEY (collaborator_id) REFERENCES auth.users(id),
  CONSTRAINT transactions_collaborator_account_id_fkey FOREIGN KEY (collaborator_account_id) REFERENCES public.accounts(id),
  CONSTRAINT transactions_parent_transaction_id_fkey FOREIGN KEY (parent_transaction_id) REFERENCES public.transactions(id),
  -- SET NULL, not CASCADE: deleting a trip must never delete money rows.
  CONSTRAINT transactions_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id) ON DELETE SET NULL
);
-- Statement-import dedupe backstop (23505 → "skipped duplicate" in the import route)
CREATE INDEX idx_transactions_bank_description
  ON public.transactions (user_id, bank_description)
  WHERE bank_description IS NOT NULL;

CREATE UNIQUE INDEX transactions_statement_hash_uniq
  ON public.transactions (user_id, statement_hash)
  WHERE statement_hash IS NOT NULL;
-- Statement reconciliation candidate lookup (account + fuzzy date window)
CREATE INDEX idx_transactions_account_date
  ON public.transactions (account_id, date)
  WHERE deleted_at IS NULL;
-- Trip-expense lookup: transactions explicitly tagged to a trip, any account, any date
CREATE INDEX idx_transactions_trip_id
  ON public.transactions (trip_id)
  WHERE trip_id IS NOT NULL;
-- Immutable posting and draft-confirmation receipts. Functions and grants are
-- defined in 2026-12-10_wallet-expenses.sql.
CREATE TABLE public.wallet_expense_operations (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id),
  kind text NOT NULL CHECK (kind IN ('post','confirm','draft','edit','delete','restore')),
  request jsonb NOT NULL,
  before_row jsonb,
  after_row jsonb NOT NULL,
  reversed_at timestamptz
);
ALTER TABLE public.wallet_expense_operations ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.default_categories (
  id uuid NOT NULL,
  name text NOT NULL,
  icon text NOT NULL,
  color text NOT NULL,
  parent_id uuid,
  sort_order integer NOT NULL,
  CONSTRAINT default_categories_pkey PRIMARY KEY (id),
  CONSTRAINT default_categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.default_categories(id)
);
CREATE TABLE public.user_preferences (
  user_id uuid NOT NULL,
  theme text NOT NULL DEFAULT '''dark''::text'::text CHECK (theme = ANY (ARRAY['light'::text, 'dark'::text, 'frost'::text, 'calm'::text, 'system'::text, 'blue'::text, 'pink'::text])),
  updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()),
  section_order jsonb DEFAULT '["amount", "account", "category", "subcategory", "description"]'::jsonb,
  date_start text DEFAULT '''mon-1''::text'::text,
  lbp_exchange_rate numeric,
  CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.transaction_templates (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  account_id uuid,
  category_id uuid,
  subcategory_id uuid,
  amount numeric NOT NULL,
  description text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT transaction_templates_pkey PRIMARY KEY (id),
  CONSTRAINT transaction_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT transaction_templates_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT transaction_templates_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT transaction_templates_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES public.user_categories(id)
);
CREATE TABLE public.user_onboarding (
  user_id uuid NOT NULL,
  account_type text NOT NULL CHECK (account_type = ANY (ARRAY['individual'::text, 'household'::text])),
  completed boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_onboarding_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_onboarding_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.household_links (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  owner_user_id uuid NOT NULL,
  owner_email text,
  partner_user_id uuid,
  partner_email text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT household_links_pkey PRIMARY KEY (id),
  CONSTRAINT household_links_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id),
  CONSTRAINT household_links_partner_user_id_fkey FOREIGN KEY (partner_user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.account_balances (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  account_id uuid NOT NULL UNIQUE,
  user_id uuid NOT NULL,
  balance numeric NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  balance_set_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT account_balances_pkey PRIMARY KEY (id),
  CONSTRAINT account_balances_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT account_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.error_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid,
  error_message text NOT NULL,
  error_stack text,
  component_name text,
  user_agent text,
  url text,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT error_logs_pkey PRIMARY KEY (id),
  CONSTRAINT error_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.recurring_payments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  category_id uuid,
  subcategory_id uuid,
  name text NOT NULL,
  amount numeric NOT NULL,
  description text,
  recurrence_type text NOT NULL CHECK (recurrence_type = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text])),
  recurrence_day integer,
  next_due_date date NOT NULL,
  last_processed_date date,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  payment_method text NOT NULL DEFAULT 'manual'::text CHECK (payment_method = ANY (ARRAY['manual'::text, 'auto'::text])),
  is_private boolean NOT NULL DEFAULT false,
  lbp_change_received numeric,
  CONSTRAINT recurring_payments_pkey PRIMARY KEY (id),
  CONSTRAINT recurring_payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT recurring_payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT recurring_payments_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT recurring_payments_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES public.user_categories(id)
);
CREATE TABLE public.merchant_mappings (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  merchant_pattern text NOT NULL,
  merchant_name text NOT NULL,
  category_id uuid,
  subcategory_id uuid,
  account_id uuid,
  use_count integer DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT merchant_mappings_pkey PRIMARY KEY (id),
  CONSTRAINT merchant_mappings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT merchant_mappings_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT merchant_mappings_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES public.user_categories(id),
  CONSTRAINT merchant_mappings_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
-- Upsert target for the import route's onConflict: "user_id,merchant_pattern"
CREATE UNIQUE INDEX merchant_mappings_unique_pattern
  ON public.merchant_mappings (user_id, merchant_pattern);
CREATE TABLE public.statement_imports (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  file_name text NOT NULL,
  imported_at timestamp with time zone NOT NULL DEFAULT now(),
  transactions_count integer DEFAULT 0,
  status text DEFAULT 'completed'::text CHECK (status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'reverted'::text, 'partially_reverted'::text])),
  account_id uuid,
  statement_id text,
  created_count integer NOT NULL DEFAULT 0,
  stamped_count integer NOT NULL DEFAULT 0,
  drafts_confirmed_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  balance_deltas jsonb NOT NULL DEFAULT '{}'::jsonb,
  learned_mappings jsonb NOT NULL DEFAULT '[]'::jsonb,
  reverted_at timestamp with time zone,
  CONSTRAINT statement_imports_pkey PRIMARY KEY (id),
  CONSTRAINT statement_imports_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT statement_imports_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
-- Import history list: "my imports, newest first"
CREATE INDEX idx_statement_imports_user_imported_at
  ON public.statement_imports (user_id, imported_at DESC);
-- Per-row ledger of what a statement commit did, so it can be reverted.
-- user_id is denormalized from statement_imports so RLS stays a direct
-- `user_id = auth.uid()` compare instead of an EXISTS subquery (Hard Rule #20).
CREATE TABLE public.statement_skipped_rows (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  statement_hash text NOT NULL,
  account_id uuid,
  description text,
  amount numeric,
  row_date date,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT statement_skipped_rows_pkey PRIMARY KEY (id),
  CONSTRAINT statement_skipped_rows_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT statement_skipped_rows_account_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE SET NULL,
  CONSTRAINT statement_skipped_rows_uniq UNIQUE (user_id, statement_hash)
);

CREATE TABLE public.statement_import_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL,
  user_id uuid NOT NULL,
  row_id text NOT NULL,
  action text NOT NULL CHECK (action = ANY (ARRAY['create'::text, 'stamp'::text, 'confirm_draft'::text, 'rekey'::text, 'create_transfer'::text])),
  transaction_id uuid,
  account_id uuid NOT NULL,
  statement_hash text NOT NULL,
  transfer_id uuid,
  applied_delta numeric NOT NULL DEFAULT 0,
  previous jsonb NOT NULL DEFAULT '{}'::jsonb,
  applied jsonb NOT NULL DEFAULT '{}'::jsonb,
  reverted_at timestamp with time zone,
  revert_note text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT statement_import_entries_pkey PRIMARY KEY (id),
  CONSTRAINT statement_import_entries_import_id_fkey FOREIGN KEY (import_id) REFERENCES public.statement_imports(id) ON DELETE CASCADE,
  CONSTRAINT statement_import_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT statement_import_entries_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL,
  CONSTRAINT statement_import_entries_transfer_fkey FOREIGN KEY (transfer_id) REFERENCES public.transfers(id) ON DELETE SET NULL,
  CONSTRAINT statement_import_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
CREATE INDEX idx_statement_import_entries_import
  ON public.statement_import_entries (import_id);
CREATE INDEX idx_statement_import_entries_user
  ON public.statement_import_entries (user_id);
-- One entry per (import, row): a retried commit updates rather than appends.
CREATE UNIQUE INDEX statement_import_entries_import_row_uniq
  ON public.statement_import_entries (import_id, row_id);
CREATE TABLE public.future_purchases (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  target_amount numeric NOT NULL CHECK (target_amount > 0::numeric),
  current_saved numeric NOT NULL DEFAULT 0 CHECK (current_saved >= 0::numeric),
  urgency integer NOT NULL DEFAULT 3 CHECK (urgency >= 1 AND urgency <= 5),
  target_date date NOT NULL,
  recommended_monthly_savings numeric DEFAULT 0,
  icon text DEFAULT 'package'::text,
  color text DEFAULT '#38bdf8'::text,
  status text NOT NULL DEFAULT 'active'::text CHECK (status = ANY (ARRAY['active'::text, 'completed'::text, 'cancelled'::text, 'paused'::text])),
  allocations jsonb DEFAULT '[]'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_at timestamp with time zone,
  deleted_at timestamp with time zone,
  CONSTRAINT future_purchases_pkey PRIMARY KEY (id),
  CONSTRAINT future_purchases_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.budget_allocations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  assigned_to text NOT NULL DEFAULT 'both'::text CHECK (assigned_to = ANY (ARRAY['user'::text, 'partner'::text, 'both'::text])),
  category_id uuid NOT NULL,
  subcategory_id uuid,
  account_id uuid NOT NULL,
  monthly_budget numeric NOT NULL DEFAULT 0 CHECK (monthly_budget >= 0::numeric),
  budget_month text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT budget_allocations_pkey PRIMARY KEY (id),
  CONSTRAINT budget_allocations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT budget_allocations_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT budget_allocations_subcategory_id_fkey FOREIGN KEY (subcategory_id) REFERENCES public.user_categories(id),
  CONSTRAINT budget_allocations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
CREATE TABLE public.ai_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  session_id text NOT NULL,
  role text NOT NULL CHECK (role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text])),
  content text NOT NULL,
  parent_id uuid,
  sequence_num integer NOT NULL DEFAULT 0,
  input_tokens integer DEFAULT 0,
  output_tokens integer DEFAULT 0,
  included_budget_context boolean DEFAULT false,
  model_used text DEFAULT 'gemini-2.0-flash'::text,
  response_time_ms integer,
  is_edited boolean DEFAULT false,
  edited_at timestamp with time zone,
  original_content text,
  is_active boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  total_tokens integer DEFAULT (COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)),
  analysis_report jsonb,
  CONSTRAINT ai_messages_pkey PRIMARY KEY (id),
  CONSTRAINT ai_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT ai_messages_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.ai_messages(id)
);
CREATE TABLE public.ai_sessions (
  id text NOT NULL,
  user_id uuid NOT NULL,
  title text NOT NULL DEFAULT 'New Conversation'::text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  is_archived boolean DEFAULT false,
  CONSTRAINT ai_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT ai_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.hub_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  sender_user_id uuid NOT NULL,
  message_type text NOT NULL DEFAULT 'text'::text CHECK (message_type = ANY (ARRAY['text'::text, 'system'::text, 'transaction'::text, 'goal'::text, 'alert'::text])),
  content text,
  transaction_id uuid,
  goal_id uuid,
  alert_id uuid,
  created_at timestamp with time zone DEFAULT now(),
  reply_to_id uuid,
  thread_id uuid,
  hidden_for ARRAY DEFAULT '{}'::uuid[],
  deleted_at timestamp with time zone,
  deleted_by uuid,
  archived_at timestamp with time zone,
  archived_reason text CHECK (archived_reason IS NULL OR (archived_reason = ANY (ARRAY['shopping_cleared'::text, 'transaction_created'::text, 'reminder_completed'::text, 'monthly_cleanup'::text, 'manual'::text]))),
  checked_at timestamp with time zone,
  checked_by uuid,
  item_url text,
  topic_id uuid,
  item_quantity text,
  has_links boolean DEFAULT false,
  source text DEFAULT 'user'::text CHECK (source = ANY (ARRAY['user'::text, 'inventory'::text, 'system'::text, 'ai'::text])),
  source_item_id uuid,
  voice_url text,
  voice_transcript text,
  voice_duration integer,
  meal_plan_id uuid,
  shopping_group_id uuid,
  assigned_to uuid,
  item_sort_order double precision,
  parent_item_id uuid,
  item_chat_photo_url text,
  color text CHECK (color IS NULL OR (color = ANY (ARRAY['rose'::text, 'orange'::text, 'amber'::text, 'lime'::text, 'emerald'::text, 'cyan'::text, 'indigo'::text, 'fuchsia'::text]))),
  CONSTRAINT hub_messages_pkey PRIMARY KEY (id),
  CONSTRAINT hub_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.hub_chat_threads(id),
  CONSTRAINT hub_messages_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT hub_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES auth.users(id),
  CONSTRAINT hub_messages_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id),
  CONSTRAINT hub_messages_reply_to_id_fkey FOREIGN KEY (reply_to_id) REFERENCES public.hub_messages(id),
  CONSTRAINT hub_messages_source_item_id_fkey FOREIGN KEY (source_item_id) REFERENCES public.catalogue_items(id),
  CONSTRAINT hub_messages_meal_plan_id_fkey FOREIGN KEY (meal_plan_id) REFERENCES public.meal_plans(id),
  CONSTRAINT hub_messages_shopping_group_id_fkey FOREIGN KEY (shopping_group_id) REFERENCES public.shopping_groups(id),
  CONSTRAINT hub_messages_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES auth.users(id),
  CONSTRAINT hub_messages_checked_by_fkey FOREIGN KEY (checked_by) REFERENCES auth.users(id),
  CONSTRAINT hub_messages_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES public.hub_notes_topics(id),
  CONSTRAINT hub_messages_parent_item_id_fkey FOREIGN KEY (parent_item_id) REFERENCES public.hub_messages(id)
);
CREATE TABLE public.hub_feed (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  activity_type text NOT NULL CHECK (activity_type = ANY (ARRAY['transaction_added'::text, 'transaction_edited'::text, 'transaction_deleted'::text, 'goal_created'::text, 'goal_progress'::text, 'goal_completed'::text, 'budget_alert'::text, 'milestone'::text, 'streak'::text])),
  transaction_id uuid,
  goal_id uuid,
  title text NOT NULL,
  subtitle text,
  amount numeric,
  icon text,
  color text,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT hub_feed_pkey PRIMARY KEY (id),
  CONSTRAINT hub_feed_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT hub_feed_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT hub_feed_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id)
);
CREATE TABLE public.era_actions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  household_id uuid,
  action text NOT NULL CHECK (action = ANY (ARRAY['created'::text, 'updated'::text, 'deleted'::text])),
  entity_type text NOT NULL CHECK (entity_type ~ '^[a-z][a-z_]{1,39}$'::text),
  entity_id uuid,
  title text NOT NULL,
  route text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT era_actions_pkey PRIMARY KEY (id),
  CONSTRAINT era_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT era_actions_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id)
);
CREATE TABLE public.hub_user_stats (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  household_id uuid,
  stat_period text NOT NULL CHECK (stat_period = ANY (ARRAY['daily'::text, 'weekly'::text, 'monthly'::text, 'yearly'::text, 'alltime'::text])),
  period_start date NOT NULL,
  total_spent numeric DEFAULT 0,
  total_income numeric DEFAULT 0,
  transaction_count integer DEFAULT 0,
  under_budget_streak integer DEFAULT 0,
  logging_streak integer DEFAULT 0,
  daily_average numeric DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT hub_user_stats_pkey PRIMARY KEY (id),
  CONSTRAINT hub_user_stats_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT hub_user_stats_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id)
);
CREATE TABLE public.hub_chat_threads (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  created_by uuid NOT NULL,
  title text NOT NULL,
  description text,
  icon text DEFAULT '💬'::text,
  is_archived boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  last_message_at timestamp with time zone DEFAULT now(),
  purpose text DEFAULT 'general'::text CHECK (purpose = ANY (ARRAY['general'::text, 'budget'::text, 'reminder'::text, 'shopping'::text, 'travel'::text, 'health'::text, 'notes'::text, 'other'::text])),
  external_url text,
  external_app_name text,
  enable_item_urls boolean DEFAULT false,
  is_private boolean DEFAULT false,
  color text,
  deleted_at timestamp with time zone,
  CONSTRAINT hub_chat_threads_pkey PRIMARY KEY (id),
  CONSTRAINT hub_chat_threads_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT hub_chat_threads_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.hub_message_receipts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'sent'::text CHECK (status = ANY (ARRAY['sent'::text, 'delivered'::text, 'read'::text])),
  delivered_at timestamp with time zone,
  read_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  push_status text CHECK (push_status IS NULL OR (push_status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text]))),
  push_sent_at timestamp with time zone,
  push_error text,
  CONSTRAINT hub_message_receipts_pkey PRIMARY KEY (id),
  CONSTRAINT hub_message_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT hub_message_receipts_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.hub_messages(id)
);
CREATE TABLE public.hub_message_actions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  action_type text NOT NULL CHECK (action_type = ANY (ARRAY['transaction'::text, 'reminder'::text, 'forward'::text, 'pin'::text])),
  transaction_id uuid,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT hub_message_actions_pkey PRIMARY KEY (id),
  CONSTRAINT hub_message_actions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.hub_messages(id),
  CONSTRAINT hub_message_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT hub_message_actions_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id)
);
CREATE TABLE public.items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type USER-DEFINED NOT NULL,
  title text NOT NULL,
  description text,
  priority USER-DEFINED NOT NULL DEFAULT 'normal'::item_priority_enum,
  status USER-DEFINED,
  metadata_json jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  archived_at timestamp with time zone,
  is_public boolean NOT NULL DEFAULT false,
  responsible_user_id uuid NOT NULL,
  google_event_id text,
  categories ARRAY DEFAULT '{}'::text[],
  subtask_kanban_stages jsonb DEFAULT '["To Do", "Later", "In Progress", "Done"]'::jsonb,
  subtask_kanban_enabled boolean DEFAULT false,
  notify_all_household boolean NOT NULL DEFAULT false,
  source_catalogue_item_id uuid,
  is_template_instance boolean DEFAULT false,
  deleted_at timestamp with time zone,
  location_context text CHECK (location_context IS NULL OR (location_context = ANY (ARRAY['home'::text, 'outside'::text, 'anywhere'::text]))),
  location_text text,
  is_chore boolean NOT NULL DEFAULT false,
  google_synced_at timestamp with time zone,
  source_medication_id uuid,
  CONSTRAINT items_pkey PRIMARY KEY (id),
  CONSTRAINT items_source_catalogue_item_fkey FOREIGN KEY (source_catalogue_item_id) REFERENCES public.catalogue_items(id),
  CONSTRAINT items_source_medication_fkey FOREIGN KEY (source_medication_id) REFERENCES public.health_medications(id),
  CONSTRAINT items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT items_responsible_user_fkey FOREIGN KEY (responsible_user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.reminder_details (
  item_id uuid NOT NULL,
  due_at timestamp with time zone,
  completed_at timestamp with time zone,
  estimate_minutes integer CHECK (estimate_minutes IS NULL OR estimate_minutes >= 0),
  has_checklist boolean NOT NULL DEFAULT false,
  actual_minutes integer CHECK (actual_minutes IS NULL OR actual_minutes >= 0),
  CONSTRAINT reminder_details_pkey PRIMARY KEY (item_id),
  CONSTRAINT reminder_details_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.event_details (
  item_id uuid NOT NULL,
  start_at timestamp with time zone NOT NULL,
  end_at timestamp with time zone NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  location_text text,
  CONSTRAINT event_details_pkey PRIMARY KEY (item_id),
  CONSTRAINT event_details_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.item_subtasks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  parent_item_id uuid NOT NULL,
  title text NOT NULL,
  done_at timestamp with time zone,
  order_index integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  occurrence_date timestamp with time zone,
  parent_subtask_id uuid,
  priority integer,
  kanban_stage text DEFAULT '''To Do''::text'::text,
  previous_kanban_stage text,
  CONSTRAINT item_subtasks_pkey PRIMARY KEY (id),
  CONSTRAINT item_subtasks_parent_item_id_fkey FOREIGN KEY (parent_item_id) REFERENCES public.items(id),
  CONSTRAINT item_subtasks_parent_subtask_id_fkey FOREIGN KEY (parent_subtask_id) REFERENCES public.item_subtasks(id)
);
CREATE TABLE public.item_alerts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  kind USER-DEFINED NOT NULL,
  trigger_at timestamp with time zone,
  offset_minutes integer CHECK (offset_minutes IS NULL OR offset_minutes >= 0),
  relative_to USER-DEFINED,
  repeat_every_minutes integer CHECK (repeat_every_minutes IS NULL OR repeat_every_minutes > 0),
  max_repeats integer CHECK (max_repeats IS NULL OR max_repeats > 0),
  channel USER-DEFINED NOT NULL DEFAULT 'push'::alert_channel_enum,
  active boolean NOT NULL DEFAULT true,
  last_fired_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  custom_time time without time zone,
  occurrence_date timestamp with time zone,
  CONSTRAINT item_alerts_pkey PRIMARY KEY (id),
  CONSTRAINT item_alerts_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.item_snoozes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  alert_id uuid NOT NULL,
  item_id uuid NOT NULL,
  snoozed_until timestamp with time zone NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT item_snoozes_pkey PRIMARY KEY (id),
  CONSTRAINT item_snoozes_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id),
  CONSTRAINT item_snoozes_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.item_alerts(id)
);
CREATE TABLE public.item_recurrence_rules (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  rrule text NOT NULL,
  start_anchor timestamp with time zone NOT NULL,
  end_until timestamp with time zone,
  count integer,
  is_flexible boolean DEFAULT false,
  flexible_period text CHECK (flexible_period = ANY (ARRAY['weekly'::text, 'biweekly'::text, 'monthly'::text])),
  phase_changed_at timestamp with time zone,
  previous_start_anchor timestamp with time zone,
  CONSTRAINT item_recurrence_rules_pkey PRIMARY KEY (id),
  CONSTRAINT item_recurrence_rules_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.item_attachments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  storage_key text,
  file_url text,
  mime_type text,
  size_bytes bigint,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT item_attachments_pkey PRIMARY KEY (id),
  CONSTRAINT item_attachments_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.reminder_templates (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  title text NOT NULL,
  description text,
  priority text NOT NULL DEFAULT 'normal'::text CHECK (priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text])),
  item_type text NOT NULL DEFAULT 'task'::text CHECK (item_type = ANY (ARRAY['reminder'::text, 'event'::text, 'task'::text])),
  default_duration_minutes integer,
  default_start_time time without time zone,
  location_text text,
  icon text DEFAULT 'clipboard-list'::text,
  color text DEFAULT '#38bdf8'::text,
  use_count integer NOT NULL DEFAULT 0,
  last_used_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT reminder_templates_pkey PRIMARY KEY (id),
  CONSTRAINT reminder_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.push_subscriptions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  device_name text,
  user_agent text,
  is_active boolean NOT NULL DEFAULT true,
  last_used_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  failed_at timestamp with time zone,
  CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id),
  CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.item_occurrence_actions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  occurrence_date timestamp with time zone NOT NULL,
  action_type text NOT NULL CHECK (action_type = ANY (ARRAY['completed'::text, 'postponed'::text, 'cancelled'::text, 'skipped'::text])),
  postponed_to timestamp with time zone,
  postpone_type text CHECK (postpone_type = ANY (ARRAY['next_occurrence'::text, 'tomorrow'::text, 'custom'::text, 'ai_slot'::text])),
  reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  metadata_json jsonb,
  CONSTRAINT item_occurrence_actions_pkey PRIMARY KEY (id),
  CONSTRAINT item_occurrence_actions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id),
  CONSTRAINT item_occurrence_actions_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.hub_notes_topics (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL,
  created_by uuid NOT NULL,
  title text NOT NULL DEFAULT 'Untitled'::text,
  icon text DEFAULT '📄'::text,
  color text DEFAULT '#3b82f6'::text,
  position integer DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT hub_notes_topics_pkey PRIMARY KEY (id),
  CONSTRAINT hub_notes_topics_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.hub_chat_threads(id),
  CONSTRAINT hub_notes_topics_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  message text,
  icon text DEFAULT 'bell'::text,
  source USER-DEFINED NOT NULL DEFAULT 'system'::notification_source_enum,
  priority USER-DEFINED NOT NULL DEFAULT 'normal'::item_priority_enum,
  action_type USER-DEFINED,
  action_data jsonb,
  action_completed_at timestamp with time zone,
  alert_id uuid,
  item_id uuid,
  transaction_id uuid,
  is_read boolean DEFAULT false,
  is_dismissed boolean DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  expires_at timestamp with time zone,
  group_key text,
  notification_type USER-DEFINED DEFAULT 'info'::notification_type_enum,
  push_sent_at timestamp with time zone,
  push_status text CHECK (push_status IS NULL OR (push_status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text, 'clicked'::text, 'dismissed'::text]))),
  push_error text,
  severity text DEFAULT 'info'::text CHECK (severity = ANY (ARRAY['info'::text, 'success'::text, 'warning'::text, 'error'::text, 'action'::text])),
  recurring_payment_id uuid,
  category_id uuid,
  household_id uuid,
  message_id uuid,
  action_url text,
  action_taken boolean DEFAULT false,
  snoozed_until timestamp with time zone,
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT in_app_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT in_app_notifications_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id),
  CONSTRAINT notifications_recurring_payment_id_fkey FOREIGN KEY (recurring_payment_id) REFERENCES public.recurring_payments(id),
  CONSTRAINT notifications_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.user_categories(id),
  CONSTRAINT notifications_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT in_app_notifications_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.notification_preferences (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  preference_key text NOT NULL,
  enabled boolean DEFAULT true,
  frequency text DEFAULT 'daily'::text,
  custom_cron text,
  timezone text DEFAULT 'UTC'::text,
  days_of_week ARRAY DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7],
  quiet_start time without time zone,
  quiet_end time without time zone,
  metadata jsonb,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  last_sent_at timestamp with time zone,
  CONSTRAINT notification_preferences_pkey PRIMARY KEY (id),
  CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.shopping_item_links (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  url text NOT NULL,
  store_name text,
  product_title text,
  price numeric,
  currency text DEFAULT 'USD'::text,
  stock_status text,
  stock_quantity integer,
  image_url text,
  extra_info jsonb,
  last_fetched_at timestamp with time zone,
  fetch_error text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT shopping_item_links_pkey PRIMARY KEY (id),
  CONSTRAINT shopping_item_links_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.hub_messages(id),
  CONSTRAINT shopping_item_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.item_subtask_completions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  subtask_id uuid NOT NULL,
  occurrence_date timestamp with time zone NOT NULL,
  completed_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_by uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT item_subtask_completions_pkey PRIMARY KEY (id),
  CONSTRAINT item_subtask_completions_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES auth.users(id),
  CONSTRAINT item_subtask_completions_subtask_id_fkey FOREIGN KEY (subtask_id) REFERENCES public.item_subtasks(id)
);
CREATE TABLE public.catalogue_modules (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  type USER-DEFINED NOT NULL DEFAULT 'custom'::catalogue_module_type,
  name text NOT NULL,
  description text,
  icon text NOT NULL DEFAULT 'folder'::text,
  color text NOT NULL DEFAULT '#3b82f6'::text,
  gradient_from text,
  gradient_to text,
  is_system boolean NOT NULL DEFAULT false,
  is_enabled boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0,
  settings_json jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  is_public boolean NOT NULL DEFAULT true,
  CONSTRAINT catalogue_modules_pkey PRIMARY KEY (id),
  CONSTRAINT catalogue_modules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.catalogue_categories (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  module_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  parent_id uuid,
  depth integer NOT NULL DEFAULT 0 CHECK (depth >= 0 AND depth <= 5),
  path text NOT NULL DEFAULT ''::text,
  icon text DEFAULT 'tag'::text,
  color text,
  position integer NOT NULL DEFAULT 0,
  is_expanded boolean NOT NULL DEFAULT true,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  is_public boolean NOT NULL DEFAULT true,
  CONSTRAINT catalogue_categories_pkey PRIMARY KEY (id),
  CONSTRAINT catalogue_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT catalogue_categories_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.catalogue_modules(id),
  CONSTRAINT catalogue_categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.catalogue_categories(id)
);
CREATE TABLE public.catalogue_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  module_id uuid NOT NULL,
  category_id uuid,
  name text NOT NULL,
  description text,
  notes text,
  status USER-DEFINED NOT NULL DEFAULT 'active'::catalogue_item_status,
  priority USER-DEFINED NOT NULL DEFAULT 'normal'::catalogue_priority,
  icon text,
  color text,
  image_url text,
  position integer NOT NULL DEFAULT 0,
  is_pinned boolean NOT NULL DEFAULT false,
  is_favorite boolean NOT NULL DEFAULT false,
  tags ARRAY DEFAULT '{}'::text[],
  metadata_json jsonb DEFAULT '{}'::jsonb,
  progress_current numeric DEFAULT 0,
  progress_target numeric,
  progress_unit text,
  next_due_date date,
  frequency text,
  last_completed_at timestamp with time zone,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  completed_at timestamp with time zone,
  item_type text DEFAULT 'task'::text CHECK (item_type IS NULL OR (item_type = ANY (ARRAY['reminder'::text, 'event'::text, 'task'::text]))),
  location_context text CHECK (location_context IS NULL OR (location_context = ANY (ARRAY['home'::text, 'outside'::text, 'anywhere'::text]))),
  location_url text,
  preferred_time time without time zone,
  preferred_duration_minutes integer,
  recurrence_pattern text CHECK (recurrence_pattern IS NULL OR (recurrence_pattern = ANY (ARRAY['daily'::text, 'weekly'::text, 'biweekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text, 'custom'::text]))),
  recurrence_custom_rrule text,
  recurrence_days_of_week ARRAY DEFAULT '{}'::integer[],
  subtasks_text text,
  is_active_on_calendar boolean DEFAULT false,
  linked_item_id uuid,
  item_category_ids ARRAY DEFAULT '{}'::text[],
  is_public boolean DEFAULT true,
  is_flexible_routine boolean DEFAULT false,
  deleted_at timestamp with time zone,
  flexible_occurrences integer NOT NULL DEFAULT 1 CHECK (flexible_occurrences >= 1 AND flexible_occurrences <= 31),
  is_chore boolean NOT NULL DEFAULT false,
  chore_category text CHECK (chore_category = ANY (ARRAY['cleaning'::text, 'laundry'::text, 'cooking'::text, 'garden'::text, 'maintenance'::text, 'general'::text])),
  revision bigint NOT NULL DEFAULT 1,
  room_ids ARRAY NOT NULL DEFAULT '{}'::uuid[],
  room_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  default_assignee_id uuid,
  CONSTRAINT catalogue_items_pkey PRIMARY KEY (id),
  CONSTRAINT catalogue_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT catalogue_items_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.catalogue_modules(id),
  CONSTRAINT catalogue_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.catalogue_categories(id),
  CONSTRAINT catalogue_items_linked_item_fkey FOREIGN KEY (linked_item_id) REFERENCES public.items(id)
);
CREATE TABLE public.home_rooms (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  position integer NOT NULL DEFAULT 0,
  is_public boolean NOT NULL DEFAULT true,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT home_rooms_pkey PRIMARY KEY (id),
  CONSTRAINT home_rooms_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.catalogue_sub_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  item_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  is_completed boolean NOT NULL DEFAULT false,
  completed_at timestamp with time zone,
  position integer NOT NULL DEFAULT 0,
  metadata_json jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  is_public boolean NOT NULL DEFAULT true,
  CONSTRAINT catalogue_sub_items_pkey PRIMARY KEY (id),
  CONSTRAINT catalogue_sub_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT catalogue_sub_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.catalogue_items(id)
);
CREATE TABLE public.profiles (
  id uuid NOT NULL,
  full_name text,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT profiles_pkey PRIMARY KEY (id),
  CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id)
);
CREATE TABLE public.household_members (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  household_id uuid NOT NULL,
  user_id uuid NOT NULL,
  user_email text,
  role text NOT NULL DEFAULT 'member'::text CHECK (role = ANY (ARRAY['owner'::text, 'partner'::text, 'viewer'::text])),
  joined_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT household_members_pkey PRIMARY KEY (id),
  CONSTRAINT household_members_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT household_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.transfers (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  from_account_id uuid NOT NULL,
  to_account_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0::numeric),
  description text DEFAULT ''::text,
  date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  transfer_type text NOT NULL DEFAULT 'self'::text CHECK (transfer_type = ANY (ARRAY['self'::text, 'household'::text])),
  recipient_user_id uuid,
  fee_amount numeric DEFAULT 0 CHECK (fee_amount >= 0::numeric),
  returned_amount numeric DEFAULT 0 CHECK (returned_amount >= 0::numeric),
  household_link_id uuid,
  deleted_at timestamp with time zone,
  to_amount numeric CHECK (to_amount > 0::numeric),
  exchange_rate numeric CHECK (exchange_rate > 0::numeric),
  statement_hash text,
  CONSTRAINT transfers_pkey PRIMARY KEY (id),
  CONSTRAINT transfers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT transfers_from_account_id_fkey FOREIGN KEY (from_account_id) REFERENCES public.accounts(id),
  CONSTRAINT transfers_to_account_id_fkey FOREIGN KEY (to_account_id) REFERENCES public.accounts(id),
  CONSTRAINT transfers_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES auth.users(id),
  CONSTRAINT transfers_household_link_id_fkey FOREIGN KEY (household_link_id) REFERENCES public.household_links(id)
);
-- Statement-import dedupe backstop for transfers (23505 -> "skipped_duplicate").
-- Excludes soft-deleted rows: a transfer removed by an import revert or from
-- the Transfers module must leave its statement row importable again.
CREATE UNIQUE INDEX transfers_statement_hash_uniq
  ON public.transfers (user_id, statement_hash)
  WHERE statement_hash IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX idx_transfers_statement_hash
  ON public.transfers (user_id, statement_hash)
  WHERE statement_hash IS NOT NULL;
CREATE TABLE public.transfer_acknowledgements (
  user_id uuid NOT NULL,
  transfer_id uuid NOT NULL,
  acknowledged_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT transfer_acknowledgements_pkey PRIMARY KEY (user_id, transfer_id),
  CONSTRAINT transfer_acknowledgements_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT transfer_acknowledgements_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.transfers(id) ON DELETE CASCADE
);
CREATE INDEX transfer_acknowledgements_user_ack_idx
  ON public.transfer_acknowledgements (user_id, acknowledged_at DESC);
-- Household money requests (2026-12-10_transfer-requests.sql, BUD-98).
-- from/to are as requested; the approved transfer (transfer_id) records what
-- actually moved. Read: both parties (RLS). Write: wallet_transfer_request() only.
CREATE TABLE public.transfer_requests (
  id uuid NOT NULL,
  requester_user_id uuid NOT NULL,
  payer_user_id uuid NOT NULL,
  household_link_id uuid NOT NULL,
  from_account_id uuid NOT NULL,
  to_account_id uuid NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0::numeric),
  currency text NOT NULL,
  description text NOT NULL DEFAULT ''::text CHECK (char_length(description) <= 500),
  status text NOT NULL DEFAULT 'pending'::text CHECK (status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text, 'cancelled'::text])),
  transfer_id uuid,
  answered_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamp with time zone NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT transfer_requests_pkey PRIMARY KEY (id),
  CONSTRAINT transfer_requests_two_people CHECK (requester_user_id <> payer_user_id),
  CONSTRAINT transfer_requests_approved_has_transfer CHECK ((status = 'approved'::text) = (transfer_id IS NOT NULL)),
  CONSTRAINT transfer_requests_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES auth.users(id),
  CONSTRAINT transfer_requests_payer_user_id_fkey FOREIGN KEY (payer_user_id) REFERENCES auth.users(id),
  CONSTRAINT transfer_requests_household_link_id_fkey FOREIGN KEY (household_link_id) REFERENCES public.household_links(id),
  CONSTRAINT transfer_requests_from_account_id_fkey FOREIGN KEY (from_account_id) REFERENCES public.accounts(id),
  CONSTRAINT transfer_requests_to_account_id_fkey FOREIGN KEY (to_account_id) REFERENCES public.accounts(id),
  CONSTRAINT transfer_requests_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES public.transfers(id)
);
CREATE INDEX transfer_requests_payer_idx
  ON public.transfer_requests (payer_user_id, status, created_at DESC);
CREATE INDEX transfer_requests_requester_idx
  ON public.transfer_requests (requester_user_id, status, created_at DESC);
CREATE TABLE public.account_balance_history (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  previous_balance numeric NOT NULL DEFAULT 0,
  new_balance numeric NOT NULL,
  change_amount numeric NOT NULL,
  change_type text NOT NULL,
  transaction_id uuid,
  transfer_id uuid,
  reason text,
  is_reconciliation boolean NOT NULL DEFAULT false,
  expected_balance numeric,
  discrepancy_amount numeric,
  discrepancy_explanation text,
  effective_date date NOT NULL DEFAULT CURRENT_DATE,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT account_balance_history_pkey PRIMARY KEY (id),
  CONSTRAINT abh_account_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT abh_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT abh_transaction_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id),
  CONSTRAINT abh_transfer_fkey FOREIGN KEY (transfer_id) REFERENCES public.transfers(id),
  -- 2026-11-03 (BUD-88): live name; the migration also keeps any value the
  -- previous live constraint allowed or the table already stored.
  CONSTRAINT abh_change_type_check CHECK (change_type = ANY (ARRAY['auto_reconciliation'::text, 'cash_observed'::text, 'cash_matched'::text, 'cash_observation_undone'::text, 'correction'::text, 'debt_settled'::text, 'draft_confirmed'::text, 'future_payment'::text, 'initial_set'::text, 'manual_adjustment'::text, 'manual_set'::text, 'split_bill'::text, 'split_bill_paid'::text, 'split_bill_received'::text, 'split_deleted'::text, 'statement_import'::text, 'statement_import_revert'::text, 'transaction'::text, 'transaction_deleted'::text, 'transaction_expense'::text, 'transaction_income'::text, 'transaction_moved'::text, 'transaction_restored'::text, 'transaction_updated'::text, 'transfer'::text, 'transfer_deleted'::text, 'transfer_in'::text, 'transfer_out'::text, 'transfer_updated'::text]))
);
CREATE TABLE public.account_balance_archives (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  year_month text NOT NULL,
  month_start_date date NOT NULL,
  month_end_date date NOT NULL,
  opening_balance numeric NOT NULL,
  closing_balance numeric NOT NULL,
  total_transaction_count integer NOT NULL DEFAULT 0,
  total_income numeric NOT NULL DEFAULT 0,
  total_expenses numeric NOT NULL DEFAULT 0,
  net_change numeric NOT NULL DEFAULT 0,
  total_transfers_in numeric NOT NULL DEFAULT 0,
  total_transfers_out numeric NOT NULL DEFAULT 0,
  transfer_count integer NOT NULL DEFAULT 0,
  total_adjustments numeric NOT NULL DEFAULT 0,
  adjustment_count integer NOT NULL DEFAULT 0,
  archived_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT account_balance_archives_pkey PRIMARY KEY (id),
  CONSTRAINT aba_account_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT aba_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.account_daily_summaries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  user_id uuid NOT NULL,
  summary_date date NOT NULL,
  opening_balance numeric NOT NULL,
  closing_balance numeric NOT NULL,
  transaction_count integer NOT NULL DEFAULT 0,
  income_count integer NOT NULL DEFAULT 0,
  expense_count integer NOT NULL DEFAULT 0,
  total_income numeric NOT NULL DEFAULT 0,
  total_expenses numeric NOT NULL DEFAULT 0,
  net_transactions numeric NOT NULL DEFAULT 0,
  largest_income numeric,
  largest_income_desc text,
  largest_expense numeric,
  largest_expense_desc text,
  category_breakdown jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  is_archived boolean NOT NULL DEFAULT false,
  CONSTRAINT account_daily_summaries_pkey PRIMARY KEY (id),
  CONSTRAINT ads_account_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id),
  CONSTRAINT ads_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.inventory_stock (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  item_id uuid NOT NULL,
  quantity_on_hand numeric NOT NULL DEFAULT 0 CHECK (quantity_on_hand >= 0::numeric),
  last_restocked_at timestamp with time zone DEFAULT now(),
  last_restocked_quantity numeric,
  estimated_runout_date date,
  auto_add_to_shopping boolean NOT NULL DEFAULT true,
  shopping_thread_id uuid,
  shopping_message_id uuid,
  last_added_to_shopping_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT inventory_stock_pkey PRIMARY KEY (id),
  CONSTRAINT inventory_stock_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT inventory_stock_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.catalogue_items(id)
);
CREATE TABLE public.inventory_restock_history (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  stock_id uuid NOT NULL,
  item_id uuid NOT NULL,
  quantity_added numeric NOT NULL,
  quantity_before numeric NOT NULL DEFAULT 0,
  quantity_after numeric NOT NULL,
  source text NOT NULL DEFAULT 'manual'::text,
  restocked_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT inventory_restock_history_pkey PRIMARY KEY (id),
  CONSTRAINT inventory_restock_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT inventory_restock_history_stock_id_fkey FOREIGN KEY (stock_id) REFERENCES public.inventory_stock(id),
  CONSTRAINT inventory_restock_history_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.catalogue_items(id)
);
CREATE TABLE public.catalogue_item_calendar_history (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  catalogue_item_id uuid NOT NULL,
  item_id uuid NOT NULL,
  action_type text NOT NULL CHECK (action_type = ANY (ARRAY['added_to_calendar'::text, 'removed_from_calendar'::text, 'updated_recurrence'::text, 'paused'::text, 'resumed'::text])),
  recurrence_start_date date,
  recurrence_end_date date,
  recurrence_pattern text,
  recurrence_rrule text,
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT catalogue_item_calendar_history_pkey PRIMARY KEY (id),
  CONSTRAINT cich_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT cich_catalogue_item_fkey FOREIGN KEY (catalogue_item_id) REFERENCES public.catalogue_items(id),
  CONSTRAINT cich_item_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.item_recurrence_exceptions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  rule_id uuid NOT NULL,
  exdate timestamp with time zone NOT NULL,
  override_payload_json jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT item_recurrence_exceptions_pkey PRIMARY KEY (id),
  CONSTRAINT item_recurrence_exceptions_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.item_recurrence_rules(id)
);
CREATE TABLE public.recipes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  household_id uuid,
  name text NOT NULL,
  description text,
  image_url text,
  source_url text,
  ingredients jsonb DEFAULT '[]'::jsonb,
  steps jsonb DEFAULT '[]'::jsonb,
  prep_time_minutes integer,
  cook_time_minutes integer,
  servings integer DEFAULT 4,
  difficulty text DEFAULT 'medium'::text CHECK (difficulty = ANY (ARRAY['easy'::text, 'medium'::text, 'hard'::text])),
  category text,
  cuisine text,
  tags ARRAY DEFAULT '{}'::text[],
  ai_generated boolean DEFAULT false,
  ai_generation_prompt text,
  last_ai_update timestamp with time zone,
  feedback jsonb DEFAULT '[]'::jsonb,
  times_cooked integer DEFAULT 0,
  last_cooked_at timestamp with time zone,
  average_rating numeric,
  is_favorite boolean DEFAULT false,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  active_version_id uuid,
  deleted_at timestamp with time zone,
  CONSTRAINT recipes_pkey PRIMARY KEY (id),
  CONSTRAINT recipes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT recipes_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT recipes_active_version_id_fkey FOREIGN KEY (active_version_id) REFERENCES public.recipe_versions(id)
);
CREATE TABLE public.meal_plans (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  household_id uuid NOT NULL,
  recipe_id uuid NOT NULL,
  planned_date date NOT NULL,
  meal_type text DEFAULT 'lunch'::text CHECK (meal_type = ANY (ARRAY['breakfast'::text, 'lunch'::text, 'dinner'::text, 'snack'::text])),
  status text DEFAULT 'planned'::text CHECK (status = ANY (ARRAY['planned'::text, 'shopping_added'::text, 'cooked'::text, 'skipped'::text])),
  cooked_at timestamp with time zone,
  notes text,
  shopping_thread_id uuid,
  shopping_message_ids ARRAY DEFAULT '{}'::uuid[],
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  for_user_id uuid,
  eats_through_date date,
  servings_planned integer,
  CONSTRAINT meal_plans_pkey PRIMARY KEY (id),
  CONSTRAINT meal_plans_for_user_id_fkey FOREIGN KEY (for_user_id) REFERENCES auth.users(id),
  CONSTRAINT meal_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT meal_plans_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT meal_plans_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id),
  CONSTRAINT meal_plans_shopping_thread_id_fkey FOREIGN KEY (shopping_thread_id) REFERENCES public.hub_chat_threads(id)
);
CREATE TABLE public.ai_rate_limits (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  request_hash text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_rate_limits_pkey PRIMARY KEY (id),
  CONSTRAINT ai_rate_limits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.debts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  transaction_id uuid,
  debtor_name text NOT NULL,
  original_amount numeric NOT NULL CHECK (original_amount > 0::numeric),
  returned_amount numeric NOT NULL DEFAULT 0 CHECK (returned_amount >= 0::numeric),
  status text NOT NULL DEFAULT 'open'::text CHECK (status = ANY (ARRAY['open'::text, 'archived'::text, 'closed'::text])),
  notes text,
  archived_at timestamp with time zone,
  closed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT debts_pkey PRIMARY KEY (id),
  CONSTRAINT debts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT debts_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.transactions(id)
);
CREATE TABLE public.recipe_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL,
  user_id uuid NOT NULL,
  version_label text NOT NULL,
  source text NOT NULL DEFAULT 'user'::text,
  is_active boolean DEFAULT false,
  ingredients jsonb DEFAULT '[]'::jsonb,
  steps jsonb DEFAULT '[]'::jsonb,
  prep_time_minutes integer,
  cook_time_minutes integer,
  servings integer DEFAULT 4,
  difficulty text DEFAULT 'medium'::text CHECK (difficulty = ANY (ARRAY['easy'::text, 'medium'::text, 'hard'::text])),
  category text,
  cuisine text,
  tags ARRAY DEFAULT '{}'::text[],
  description text,
  ai_prompt text,
  ai_reasoning text,
  tokens_used integer,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT recipe_versions_pkey PRIMARY KEY (id),
  CONSTRAINT recipe_versions_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id),
  CONSTRAINT recipe_versions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.cooking_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  recipe_id uuid NOT NULL,
  user_id uuid NOT NULL,
  version_id uuid,
  actual_prep_minutes integer,
  actual_cook_minutes integer,
  perceived_difficulty text CHECK (perceived_difficulty = ANY (ARRAY['easy'::text, 'medium'::text, 'hard'::text])),
  substitutions jsonb DEFAULT '[]'::jsonb,
  servings_made integer,
  rating integer CHECK (rating >= 1 AND rating <= 5),
  taste_notes text,
  general_notes text,
  would_make_again boolean,
  cooked_at timestamp with time zone NOT NULL DEFAULT now(),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT cooking_logs_pkey PRIMARY KEY (id),
  CONSTRAINT cooking_logs_recipe_id_fkey FOREIGN KEY (recipe_id) REFERENCES public.recipes(id),
  CONSTRAINT cooking_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT cooking_logs_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.recipe_versions(id)
);
CREATE TABLE public.guest_portal_tags (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  tag_slug text NOT NULL UNIQUE,
  label text,
  destination text NOT NULL DEFAULT 'welcome'::text,
  is_active boolean NOT NULL DEFAULT true,
  wifi_ssid text,
  wifi_password text,
  bio_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT guest_portal_tags_pkey PRIMARY KEY (id),
  CONSTRAINT guest_portal_tags_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.guest_sessions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  guest_name text,
  fingerprint text,
  user_agent text,
  ip_hash text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamp with time zone NOT NULL DEFAULT now(),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  device_id text,
  CONSTRAINT guest_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT guest_sessions_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.guest_portal_tags(id)
);
CREATE TABLE public.guest_chat_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  session_id uuid NOT NULL,
  sender text NOT NULL CHECK (sender = ANY (ARRAY['guest'::text, 'host'::text, 'bot'::text])),
  message text NOT NULL,
  guest_name text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT guest_chat_messages_pkey PRIMARY KEY (id),
  CONSTRAINT guest_chat_messages_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.guest_portal_tags(id),
  CONSTRAINT guest_chat_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_sessions(id)
);
CREATE TABLE public.guest_allergies (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  session_id uuid NOT NULL,
  guest_name text,
  allergies text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT guest_allergies_pkey PRIMARY KEY (id),
  CONSTRAINT guest_allergies_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.guest_portal_tags(id),
  CONSTRAINT guest_allergies_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_sessions(id)
);
CREATE TABLE public.guest_feedback (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  feedback_type text NOT NULL CHECK (feedback_type = ANY (ARRAY['suggestion'::text, 'complaint'::text])),
  message text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT guest_feedback_pkey PRIMARY KEY (id),
  CONSTRAINT guest_feedback_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.guest_portal_tags(id)
);
CREATE TABLE public.focus_insights (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  generated_at timestamp with time zone NOT NULL DEFAULT now(),
  expires_at timestamp with time zone NOT NULL DEFAULT (now() + '24:00:00'::interval),
  items_snapshot_hash text,
  item_count_at_generation integer DEFAULT 0,
  greeting text NOT NULL,
  summary text NOT NULL,
  focus_tip text,
  priority_insights jsonb DEFAULT '[]'::jsonb,
  pattern_observations text,
  encouragement text,
  week_start date NOT NULL DEFAULT (date_trunc('week'::text, (CURRENT_DATE)::timestamp with time zone))::date,
  completed_count_at_generation integer DEFAULT 0,
  overdue_count_at_generation integer DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT focus_insights_pkey PRIMARY KEY (id),
  CONSTRAINT focus_insights_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.item_flexible_schedules (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  period_start_date date NOT NULL,
  scheduled_for_date date NOT NULL,
  scheduled_for_time time without time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  occurrence_index integer NOT NULL DEFAULT 0,
  CONSTRAINT item_flexible_schedules_pkey PRIMARY KEY (id),
  CONSTRAINT item_flexible_schedules_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id),
  CONSTRAINT item_flexible_schedules_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.guest_drinks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  session_id uuid NOT NULL,
  guest_name text,
  drink_selection text NOT NULL,
  other_drink text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT guest_drinks_pkey PRIMARY KEY (id),
  CONSTRAINT guest_drinks_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.guest_portal_tags(id),
  CONSTRAINT guest_drinks_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_sessions(id)
);
CREATE TABLE public.shopping_groups (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL,
  household_id uuid NOT NULL,
  name text NOT NULL,
  sort_order integer DEFAULT 0,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT shopping_groups_pkey PRIMARY KEY (id),
  CONSTRAINT shopping_groups_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.hub_chat_threads(id),
  CONSTRAINT shopping_groups_household_id_fkey FOREIGN KEY (household_id) REFERENCES public.household_links(id),
  CONSTRAINT shopping_groups_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.nfc_tags (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  tag_slug text NOT NULL UNIQUE,
  label text NOT NULL,
  location_name text,
  icon text,
  states jsonb NOT NULL DEFAULT '[]'::jsonb,
  current_state text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  checklists jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT nfc_tags_pkey PRIMARY KEY (id),
  CONSTRAINT nfc_tags_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.nfc_state_log (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  previous_state text,
  new_state text NOT NULL,
  changed_by uuid NOT NULL,
  metadata_json jsonb,
  changed_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT nfc_state_log_pkey PRIMARY KEY (id),
  CONSTRAINT nfc_state_log_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.nfc_tags(id),
  CONSTRAINT nfc_state_log_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES auth.users(id)
);
CREATE TABLE public.item_prerequisites (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  condition_type text NOT NULL CHECK (condition_type = ANY (ARRAY['nfc_state_change'::text, 'item_completed'::text, 'weather'::text, 'time_window'::text, 'schedule'::text, 'custom_formula'::text])),
  condition_config jsonb NOT NULL,
  logic_group integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  last_evaluated_at timestamp with time zone,
  last_result boolean,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT item_prerequisites_pkey PRIMARY KEY (id),
  CONSTRAINT item_prerequisites_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE TABLE public.nfc_checklist_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  tag_id uuid NOT NULL,
  state text NOT NULL,
  title text NOT NULL,
  order_index integer NOT NULL DEFAULT 0,
  source_tag_id uuid,
  source_state text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT nfc_checklist_items_pkey PRIMARY KEY (id),
  CONSTRAINT nfc_checklist_items_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.nfc_tags(id),
  CONSTRAINT nfc_checklist_items_source_tag_id_fkey FOREIGN KEY (source_tag_id) REFERENCES public.nfc_tags(id)
);
CREATE TABLE public.nfc_checklist_completions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  checklist_item_id uuid NOT NULL,
  state_log_id uuid NOT NULL,
  completed_by uuid NOT NULL,
  completed_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT nfc_checklist_completions_pkey PRIMARY KEY (id),
  CONSTRAINT nfc_checklist_completions_item_fkey FOREIGN KEY (checklist_item_id) REFERENCES public.nfc_checklist_items(id),
  CONSTRAINT nfc_checklist_completions_log_fkey FOREIGN KEY (state_log_id) REFERENCES public.nfc_state_log(id),
  CONSTRAINT nfc_checklist_completions_user_fkey FOREIGN KEY (completed_by) REFERENCES auth.users(id)
);
CREATE TABLE public.push_event_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid,
  subscription_id uuid,
  event_type text NOT NULL,
  device_name text,
  endpoint_preview text,
  error_code integer,
  error_message text,
  notification_id uuid,
  notification_title text,
  metadata jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT push_event_logs_pkey PRIMARY KEY (id)
);
CREATE TABLE public.ai_budget_suggestions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  budget_month text NOT NULL,
  week text NOT NULL CHECK (week = ANY (ARRAY['w0'::text, 'w1'::text, 'w2'::text, 'w3'::text, 'w4'::text])),
  suggestions jsonb NOT NULL DEFAULT '[]'::jsonb,
  wallet_balance_used numeric NOT NULL DEFAULT 0,
  total_suggested numeric NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  summary text,
  generation_method text CHECK (generation_method IS NULL OR (generation_method = ANY (ARRAY['ai'::text, 'estimate'::text]))),
  excluded_outlier_count integer NOT NULL DEFAULT 0,
  CONSTRAINT ai_budget_suggestions_pkey PRIMARY KEY (id),
  CONSTRAINT ai_budget_suggestions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.ai_usage_models (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  refresh_frequency text NOT NULL CHECK (refresh_frequency = ANY (ARRAY['weekly'::text, 'monthly'::text])),
  cycle_start_date date NOT NULL DEFAULT CURRENT_DATE,
  current_usage_pct numeric NOT NULL DEFAULT 0 CHECK (current_usage_pct >= 0::numeric),
  last_updated_at timestamp with time zone NOT NULL DEFAULT now(),
  position integer NOT NULL DEFAULT 0,
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  cycle_start_day integer CHECK (cycle_start_day IS NULL OR cycle_start_day >= 1 AND cycle_start_day <= 31),
  cycle_anchor_date date,
  CONSTRAINT ai_usage_models_pkey PRIMARY KEY (id),
  CONSTRAINT ai_usage_models_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.ai_session_types (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  model_id uuid NOT NULL,
  name text NOT NULL,
  estimated_usage_pct numeric NOT NULL CHECK (estimated_usage_pct >= 0::numeric),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT ai_session_types_pkey PRIMARY KEY (id),
  CONSTRAINT ai_session_types_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT ai_session_types_model_id_fkey FOREIGN KEY (model_id) REFERENCES public.ai_usage_models(id)
);
CREATE TABLE public.recurrence_pauses (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  pause_start date NOT NULL,
  pause_end date,
  reason text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT recurrence_pauses_pkey PRIMARY KEY (id),
  CONSTRAINT recurrence_pauses_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id),
  CONSTRAINT recurrence_pauses_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.era_conversations (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text,
  active_face_key text NOT NULL DEFAULT 'budget'::text CHECK (active_face_key = ANY (ARRAY['budget'::text, 'schedule'::text, 'chef'::text, 'brain'::text])),
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT era_conversations_pkey PRIMARY KEY (id),
  CONSTRAINT era_conversations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.era_runs (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  status text NOT NULL CHECK (status IN ('awaiting_confirm','queued','running','waiting','blocked','uncertain','done','partial','cancelled')),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT era_runs_pkey PRIMARY KEY (id),
  CONSTRAINT era_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT era_runs_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.era_conversations(id)
);
CREATE TABLE public.era_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL,
  user_id uuid NOT NULL,
  role text NOT NULL CHECK (role = ANY (ARRAY['user'::text, 'assistant'::text, 'system'::text])),
  content text NOT NULL,
  intent_kind text,
  intent_face text,
  intent_payload jsonb,
  draft_transaction_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT era_messages_pkey PRIMARY KEY (id),
  CONSTRAINT era_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.era_conversations(id),
  CONSTRAINT era_messages_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT era_messages_draft_transaction_id_fkey FOREIGN KEY (draft_transaction_id) REFERENCES public.transactions(id)
);
CREATE TABLE public.era_templates (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  capability_id text NOT NULL,
  pattern_text text NOT NULL,
  slot_names text[] NOT NULL DEFAULT '{}'::text[],
  source_text text NOT NULL,
  match_count integer NOT NULL DEFAULT 1,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  last_matched_at timestamp with time zone,
  CONSTRAINT era_templates_pkey PRIMARY KEY (id),
  CONSTRAINT era_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT era_templates_unique_pattern UNIQUE (user_id, capability_id, pattern_text)
);
CREATE TABLE public.era_lexicon (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind = ANY (ARRAY['alias'::text, 'default'::text, 'example'::text])),
  capability text NOT NULL,
  phrase text,
  slot text,
  conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  value jsonb NOT NULL DEFAULT '{}'::jsonb,
  depends_on uuid[] NOT NULL DEFAULT '{}'::uuid[],
  source_message_id uuid,
  use_count integer NOT NULL DEFAULT 0 CHECK (use_count >= 0),
  last_used_at timestamp with time zone,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT era_lexicon_pkey PRIMARY KEY (id),
  CONSTRAINT era_lexicon_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE,
  CONSTRAINT era_lexicon_source_message_id_fkey FOREIGN KEY (source_message_id) REFERENCES public.era_messages(id) ON DELETE SET NULL
);
CREATE TABLE public.item_alert_suppressions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  occurrence_date timestamp with time zone NOT NULL,
  reason text NOT NULL CHECK (reason = ANY (ARRAY['cancelled'::text, 'skipped'::text, 'deleted'::text, 'archived'::text, 'manual'::text])),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  created_by uuid,
  CONSTRAINT item_alert_suppressions_pkey PRIMARY KEY (id),
  CONSTRAINT item_alert_suppressions_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id),
  CONSTRAINT item_alert_suppressions_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id)
);
CREATE TABLE public.trips (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  destination_country_code text,
  destination_name text,
  currency text NOT NULL DEFAULT 'USD'::text,
  scope text NOT NULL DEFAULT 'household'::text CHECK (scope = ANY (ARRAY['solo'::text, 'household'::text])),
  status text NOT NULL DEFAULT 'draft'::text CHECK (status = ANY (ARRAY['draft'::text, 'upcoming'::text, 'active'::text, 'completed'::text, 'archived'::text])),
  start_date date,
  end_date date,
  account_id uuid,
  is_template boolean NOT NULL DEFAULT false,
  notes text,
  activated_at timestamp with time zone,
  completed_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  custom_packing_categories jsonb NOT NULL DEFAULT '[]'::jsonb,
  CONSTRAINT trips_pkey PRIMARY KEY (id),
  CONSTRAINT trips_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trips_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.accounts(id)
);
CREATE TABLE public.trip_places (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  name text NOT NULL,
  place_type text CHECK (place_type = ANY (ARRAY['hotel'::text, 'activity'::text, 'restaurant'::text, 'attraction'::text, 'transport'::text, 'note'::text, 'other'::text])),
  url text,
  description text,
  cost numeric,
  currency text DEFAULT 'USD'::text,
  priority text NOT NULL DEFAULT 'flexible'::text CHECK (priority = ANY (ARRAY['mandatory'::text, 'flexible'::text, 'wishlist'::text])),
  scheduled_date date,
  scheduled_time time without time zone,
  is_booked boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  confirmation_code text,
  address text,
  end_time time without time zone,
  attachment_paths text[] NOT NULL DEFAULT '{}'::text[],
  CONSTRAINT trip_places_pkey PRIMARY KEY (id),
  CONSTRAINT trip_places_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trip_places_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id)
);
CREATE TABLE public.trip_packing_items (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  is_packed boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  inventory_item_id uuid,
  catalogue_item_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  packed_quantity integer NOT NULL DEFAULT 0,
  assigned_to uuid,
  category_id uuid,
  deleted_at timestamp with time zone,
  CONSTRAINT trip_packing_items_pkey PRIMARY KEY (id),
  CONSTRAINT trip_packing_items_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES auth.users(id),
  CONSTRAINT trip_packing_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.trip_packing_category(id),
  CONSTRAINT trip_packing_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trip_packing_items_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id)
);
CREATE TABLE public.trip_packing_checkpoints (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  trip_id uuid NOT NULL,
  user_id uuid NOT NULL,
  snapshot jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trip_packing_checkpoints_pkey PRIMARY KEY (id),
  CONSTRAINT trip_packing_checkpoints_trip_id_key UNIQUE (trip_id),
  CONSTRAINT trip_packing_checkpoints_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id),
  CONSTRAINT trip_packing_checkpoints_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.trip_side_effects (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  effect_type text NOT NULL CHECK (effect_type = ANY (ARRAY['chore_skip'::text, 'event_skip'::text, 'recurrence_pause'::text, 'meal_skip'::text, 'item_reassign'::text])),
  target_table text NOT NULL,
  target_id uuid,
  previous_value jsonb,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trip_side_effects_pkey PRIMARY KEY (id),
  CONSTRAINT trip_side_effects_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trip_side_effects_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id)
);
CREATE TABLE public.day_plans (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  plan_date date NOT NULL,
  title text,
  intent text CHECK (intent = ANY (ARRAY['rest'::text, 'balanced'::text, 'productive'::text])),
  notes text,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_public boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT day_plans_pkey PRIMARY KEY (id),
  CONSTRAINT day_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.google_calendar_connections (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  refresh_token text NOT NULL,
  google_calendar_id text NOT NULL,
  sync_enabled boolean NOT NULL DEFAULT true,
  last_synced_at timestamp with time zone,
  sync_error text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT google_calendar_connections_pkey PRIMARY KEY (id),
  CONSTRAINT google_calendar_connections_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.health_profiles (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  managing_user_id uuid NOT NULL,
  user_id uuid,
  name text NOT NULL,
  date_of_birth date,
  blood_type text CHECK (blood_type IS NULL OR (blood_type = ANY (ARRAY['A+'::text, 'A-'::text, 'B+'::text, 'B-'::text, 'AB+'::text, 'AB-'::text, 'O+'::text, 'O-'::text]))),
  notes text,
  shared_with_household boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT health_profiles_pkey PRIMARY KEY (id),
  CONSTRAINT health_profiles_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.health_allergies (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  allergen text NOT NULL,
  severity text NOT NULL DEFAULT 'moderate'::text CHECK (severity = ANY (ARRAY['mild'::text, 'moderate'::text, 'severe'::text, 'anaphylaxis'::text])),
  reaction_notes text,
  keywords ARRAY NOT NULL DEFAULT '{}'::text[],
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT health_allergies_pkey PRIMARY KEY (id),
  CONSTRAINT health_allergies_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.health_profiles(id),
  CONSTRAINT health_allergies_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.health_conditions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'condition'::text CHECK (kind = ANY (ARRAY['condition'::text, 'surgery'::text, 'doctor_visit'::text])),
  title text NOT NULL,
  notes text,
  occurred_on date,
  status text NOT NULL DEFAULT 'active'::text CHECK (status = ANY (ARRAY['active'::text, 'resolved'::text])),
  catalogue_item_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT health_conditions_pkey PRIMARY KEY (id),
  CONSTRAINT health_conditions_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.health_profiles(id),
  CONSTRAINT health_conditions_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_conditions_catalogue_item_id_fkey FOREIGN KEY (catalogue_item_id) REFERENCES public.catalogue_items(id)
);
CREATE TABLE public.health_vaccines (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  vaccine_name text NOT NULL,
  dose_label text,
  administered_on date,
  next_due_on date,
  provider text,
  lot_number text,
  notes text,
  catalogue_item_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT health_vaccines_pkey PRIMARY KEY (id),
  CONSTRAINT health_vaccines_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_vaccines_catalogue_item_id_fkey FOREIGN KEY (catalogue_item_id) REFERENCES public.catalogue_items(id),
  CONSTRAINT health_vaccines_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.health_profiles(id)
);
CREATE TABLE public.health_medications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  name text NOT NULL,
  dosage text,
  mode text NOT NULL DEFAULT 'course'::text CHECK (mode = ANY (ARRAY['course'::text, 'as_needed'::text])),
  food_timing text NOT NULL DEFAULT 'any'::text CHECK (food_timing = ANY (ARRAY['any'::text, 'empty_stomach'::text, 'with_food'::text])),
  dose_times ARRAY NOT NULL DEFAULT '{}'::text[] CHECK (array_to_string(dose_times, ','::text) ~ '^((([01][0-9]|2[0-3]):[0-5][0-9])(,([01][0-9]|2[0-3]):[0-5][0-9])*)?$'::text),
  timezone text NOT NULL DEFAULT 'UTC'::text,
  starts_at timestamp with time zone NOT NULL DEFAULT now(),
  ends_at timestamp with time zone,
  min_hours_between numeric CHECK (min_hours_between IS NULL OR min_hours_between > 0::numeric),
  max_per_day integer CHECK (max_per_day IS NULL OR max_per_day > 0),
  prn_slots text[] NOT NULL DEFAULT '{}'::text[],
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT health_medications_pkey PRIMARY KEY (id),
  CONSTRAINT health_medications_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.health_profiles(id),
  CONSTRAINT health_medications_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_medications_course_times_check CHECK (mode <> 'course'::text OR cardinality(dose_times) > 0),
  CONSTRAINT health_medications_window_check CHECK (ends_at IS NULL OR ends_at > starts_at),
  CONSTRAINT health_medications_prn_slots_check CHECK (prn_slots <@ ARRAY['morning'::text, 'evening'::text] AND (mode = 'as_needed'::text OR cardinality(prn_slots) = 0))
);
CREATE TABLE public.health_medication_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  medication_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  scheduled_at timestamp with time zone,
  prn_slot text,
  prn_day date,
  taken_at timestamp with time zone NOT NULL DEFAULT now(),
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT health_medication_logs_pkey PRIMARY KEY (id),
  CONSTRAINT health_medication_logs_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.health_medications(id),
  CONSTRAINT health_medication_logs_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_medication_logs_prn_slot_check CHECK ((prn_slot IS NULL AND prn_day IS NULL) OR (prn_slot = ANY (ARRAY['morning'::text, 'noon'::text, 'evening'::text]) AND prn_day IS NOT NULL AND scheduled_at IS NULL))
);
CREATE UNIQUE INDEX health_medication_logs_prn_slot_unique
  ON public.health_medication_logs (medication_id, prn_day, prn_slot)
  WHERE prn_slot IS NOT NULL;
-- Body measurements (2026-10-12_fitness-module.sql). Owner-only RLS
-- (managing_user_id = auth.uid()); deliberately absent from get_health_bundle().
CREATE TABLE public.health_measurements (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  profile_id uuid NOT NULL,
  managing_user_id uuid NOT NULL,
  measured_at timestamp with time zone NOT NULL,
  weight_kg numeric CHECK (weight_kg IS NULL OR weight_kg > 0::numeric AND weight_kg < 700::numeric),
  height_cm numeric CHECK (height_cm IS NULL OR height_cm > 30::numeric AND height_cm < 300::numeric),
  source text NOT NULL DEFAULT 'healthcare'::text CHECK (source = ANY (ARRAY['healthcare'::text, 'fitness'::text])),
  notes text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT health_measurements_pkey PRIMARY KEY (id),
  CONSTRAINT health_measurements_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.health_profiles(id),
  CONSTRAINT health_measurements_managing_user_id_fkey FOREIGN KEY (managing_user_id) REFERENCES auth.users(id),
  CONSTRAINT health_measurements_value_check CHECK (weight_kg IS NOT NULL OR height_cm IS NOT NULL)
);
CREATE TABLE public.wardrobe_profiles (
  user_id uuid NOT NULL,
  height_cm numeric,
  weight_kg numeric,
  sizes jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT wardrobe_profiles_pkey PRIMARY KEY (user_id),
  CONSTRAINT wardrobe_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.wardrobe_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  slot text NOT NULL CHECK (slot = ANY (ARRAY['top'::text, 'bottom'::text, 'shoes'::text, 'outerwear'::text, 'accessory'::text, 'headwear'::text])),
  subcategory text,
  colors ARRAY NOT NULL DEFAULT '{}'::text[],
  brand text,
  size text,
  season ARRAY NOT NULL DEFAULT '{}'::text[],
  formality text CHECK ((formality = ANY (ARRAY['casual'::text, 'smart-casual'::text, 'business'::text, 'formal'::text, 'athletic'::text])) OR formality IS NULL),
  style_tags ARRAY NOT NULL DEFAULT '{}'::text[],
  image_path text,
  cutout_path text,
  fit_note text,
  times_worn integer NOT NULL DEFAULT 0,
  last_worn_at timestamp with time zone,
  ai_tagged boolean NOT NULL DEFAULT false,
  ai_confidence numeric,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT wardrobe_items_pkey PRIMARY KEY (id),
  CONSTRAINT wardrobe_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.outfits (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  occasion_hint text,
  notes text,
  times_worn integer NOT NULL DEFAULT 0,
  last_worn_at timestamp with time zone,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT outfits_pkey PRIMARY KEY (id),
  CONSTRAINT outfits_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.outfit_items (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  outfit_id uuid NOT NULL,
  item_id uuid NOT NULL,
  slot text NOT NULL CHECK (slot = ANY (ARRAY['top'::text, 'bottom'::text, 'shoes'::text, 'outerwear'::text, 'accessory'::text, 'headwear'::text])),
  CONSTRAINT outfit_items_pkey PRIMARY KEY (id),
  CONSTRAINT outfit_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT outfit_items_outfit_id_fkey FOREIGN KEY (outfit_id) REFERENCES public.outfits(id),
  CONSTRAINT outfit_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.wardrobe_items(id)
);
CREATE TABLE public.pm_live (
  id text NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  rev bigint NOT NULL DEFAULT 0,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT pm_live_pkey PRIMARY KEY (id),
  CONSTRAINT pm_live_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.pm_commands (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  type text NOT NULL CHECK (type = ANY (ARRAY['capture'::text, 'undo'::text, 'preflight'::text, 'launch'::text, 'pause'::text, 'abort-turn'::text, 'resume'::text, 'cancel'::text, 'answer'::text, 'ask'::text, 'approve'::text, 'accept'::text, 'legacy-tick'::text, 'v2-deliver'::text, 'v2-decision'::text, 'v2-answer'::text, 'v2-message'::text, 'v2-control'::text, 'v2-apply'::text, 'planning'::text])),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'::text CHECK (status = ANY (ARRAY['pending'::text, 'claimed'::text, 'done'::text, 'failed'::text, 'expired'::text, 'unknown'::text])),
  result jsonb,
  error text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  claimed_at timestamp with time zone,
  completed_at timestamp with time zone,
  CONSTRAINT pm_commands_pkey PRIMARY KEY (id),
  CONSTRAINT pm_commands_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.trip_documents (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  title text NOT NULL,
  doc_type text NOT NULL DEFAULT 'other'::text CHECK (doc_type = ANY (ARRAY['passport'::text, 'visa'::text, 'ticket'::text, 'booking'::text, 'insurance'::text, 'other'::text])),
  storage_path text NOT NULL,
  expires_on date,
  notes text,
  position integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trip_documents_pkey PRIMARY KEY (id),
  CONSTRAINT trip_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trip_documents_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id)
);
CREATE TABLE public.trip_packing_category (
  id uuid NOT NULL DEFAULT uuid_generate_v4(),
  user_id uuid NOT NULL,
  trip_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT trip_packing_category_pkey PRIMARY KEY (id),
  CONSTRAINT trip_packing_category_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT trip_packing_category_trip_id_fkey FOREIGN KEY (trip_id) REFERENCES public.trips(id)
);

-- ===========================================================================
-- TRIPS RLS (2026-08-04_trips-household-rls.sql)
-- ===========================================================================
-- This file is otherwise a tables-only export; the section below is maintained
-- by hand because the trips family's RLS state was previously undocumented and
-- actively mis-documented (the vault claimed no RLS existed on these tables,
-- while the live DB had it enabled with own-user-only policies — that mismatch
-- is what made partner trips invisible). Live DB remains authoritative.
--
-- RLS enabled: trips, trip_places, trip_packing_items, trip_packing_category,
--              trip_documents.
-- Own-user policies predating 2026-08-04 are still in place and are OR'd with
-- the permissive household policies below.

CREATE OR REPLACE FUNCTION public.is_household_partner(p_other_user_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.household_links hl
     WHERE hl.active
       AND ((hl.owner_user_id = auth.uid() AND hl.partner_user_id = p_other_user_id)
         OR (hl.partner_user_id = auth.uid() AND hl.owner_user_id = p_other_user_id))
  );
$function$;

CREATE OR REPLACE FUNCTION public.trip_is_accessible(p_trip_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.trips t
     WHERE t.id = p_trip_id
       AND (t.user_id = auth.uid()
         OR (t.scope = 'household' AND public.is_household_partner(t.user_id)))
  );
$function$;

CREATE POLICY trips_select_household_partner ON public.trips
  FOR SELECT TO authenticated
  USING (scope = 'household' AND public.is_household_partner(user_id));

CREATE POLICY trip_places_household_access ON public.trip_places
  FOR ALL TO authenticated
  USING (public.trip_is_accessible(trip_id))
  WITH CHECK (public.trip_is_accessible(trip_id));

CREATE POLICY trip_packing_items_household_access ON public.trip_packing_items
  FOR ALL TO authenticated
  USING (public.trip_is_accessible(trip_id))
  WITH CHECK (public.trip_is_accessible(trip_id));

CREATE POLICY trip_packing_category_household_access ON public.trip_packing_category
  FOR ALL TO authenticated
  USING (public.trip_is_accessible(trip_id))
  WITH CHECK (public.trip_is_accessible(trip_id));

-- trips itself has no partner UPDATE policy (owner-only trips_owner + partner
-- SELECT-only trips_select_household_partner — see migrations/db-state.json),
-- so the packing checkpoint snapshot lives on its own child table rather than
-- a column on trips, to stay collaboratively writable.
CREATE POLICY trip_packing_checkpoints_household_access ON public.trip_packing_checkpoints
  FOR ALL TO authenticated
  USING (public.trip_is_accessible(trip_id))
  WITH CHECK (public.trip_is_accessible(trip_id));

CREATE POLICY trip_documents_household_access ON public.trip_documents
  FOR ALL TO authenticated
  USING (public.trip_is_accessible(trip_id))
  WITH CHECK (public.trip_is_accessible(trip_id));

-- ===========================================================================
-- MULTI-CURRENCY (2026-08-04_multi-currency.sql)
-- ===========================================================================
-- accounts.currency / accounts.exchange_rate hold the account's CURRENT rate
-- (USD value of 1 unit of that currency). transactions.exchange_rate is the
-- FROZEN rate at the moment the transaction was logged, so historical USD
-- dashboard totals never move when the account's rate is edited later.
-- No new RLS: these are column adds on tables whose existing policies already
-- cover accounts/transactions/transfers. The trigger below is not client-callable.

CREATE OR REPLACE FUNCTION public.stamp_transaction_exchange_rate()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
 SET search_path = public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.exchange_rate IS NULL THEN
      SELECT a.exchange_rate INTO NEW.exchange_rate
        FROM public.accounts a WHERE a.id = NEW.account_id;
    END IF;
  ELSIF NEW.account_id IS DISTINCT FROM OLD.account_id THEN
    SELECT a.exchange_rate INTO NEW.exchange_rate
      FROM public.accounts a WHERE a.id = NEW.account_id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_stamp_tx_exchange_rate
  BEFORE INSERT OR UPDATE OF account_id ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_transaction_exchange_rate();

-- ===========================================================================
-- PM RELAY (2026-07-25_pm-mobile-relay.sql; 2026-09-12_pm-v2-relay.sql)
-- ===========================================================================
-- End state after the Command Center Phase 4 relay migration. The pm_commands
-- CHECK constraints are in the table definition above. The bridge writes both
-- tables with the service role (RLS bypassed); the phone reads its own rows and
-- inserts only pending, receipt-free commands. Live DB remains authoritative:
-- verify with the migration's section 6 and migrations/db-state.json.
--
-- RLS enabled: pm_live, pm_commands.

CREATE INDEX IF NOT EXISTS pm_live_user_id_pattern_idx ON public.pm_live (user_id, id text_pattern_ops);

CREATE POLICY pm_live_select_own ON public.pm_live
  FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY pm_commands_select_own ON public.pm_commands
  FOR SELECT
  USING (user_id = auth.uid());

CREATE POLICY pm_commands_insert_own ON public.pm_commands
  FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    AND status = 'pending'
    AND result IS NULL
    AND error IS NULL
    AND claimed_at IS NULL
    AND completed_at IS NULL
  );


-- Household Activity Log (HUB-72) table snapshot
-- Registry, trigger and function bodies: 2026-09-26_household-activity-log.sql.
-- Written end state only; application to production is owner-verified.
CREATE TABLE public.activity_log_sources (
  table_name text PRIMARY KEY,
  module text NOT NULL,
  feature text NOT NULL,
  label text NOT NULL,
  policy text NOT NULL,
  parent_table text,
  parent_key text,
  id_column text NOT NULL DEFAULT 'id'
);

CREATE TABLE public.household_activity (
  sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  module text NOT NULL,
  feature text NOT NULL,
  action text NOT NULL,
  source_table text NOT NULL,
  source_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  actor_user_id uuid,
  audience uuid[] NOT NULL,
  title text NOT NULL,
  changed_fields text[] NOT NULL DEFAULT '{}',
  context jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS household_activity_owner_sequence_idx
  ON public.household_activity (owner_user_id, sequence DESC);
CREATE INDEX IF NOT EXISTS household_activity_module_sequence_idx
  ON public.household_activity (module, sequence DESC);
CREATE INDEX IF NOT EXISTS household_activity_source_sequence_idx
  ON public.household_activity (source_table, source_id, sequence DESC);
CREATE INDEX IF NOT EXISTS household_activity_time_idx
  ON public.household_activity (occurred_at DESC);

ALTER TABLE public.household_activity ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_log_sources ENABLE ROW LEVEL SECURITY;
-- Deliberately no direct policies/grants: the authenticated read RPC owns all
-- access checks. No per-row parent-join RLS on the ledger or source child tables.
REVOKE ALL ON public.household_activity, public.activity_log_sources FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.household_activity_sequence_seq FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- FITNESS (2026-10-12_fitness-module.sql, HLTH-28)
-- ===========================================================================
-- Table snapshot only. RLS: SELECT own rows (user_id = auth.uid()) on every
-- fitness_* table except fitness_preferences (owner FOR ALL); all other writes
-- go through SECURITY DEFINER RPCs. Function/trigger bodies, including the
-- item_occurrence_actions mirror trigger, live in the migration. Written end
-- state; production application is owner-verified.
CREATE TABLE public.fitness_preferences (
  user_id uuid NOT NULL,
  share_summary boolean NOT NULL DEFAULT false,
  effects_enabled boolean NOT NULL DEFAULT true,
  sound_enabled boolean NOT NULL DEFAULT false,
  cosmetic text CHECK (cosmetic IS NULL OR (cosmetic = ANY (ARRAY['initiate'::text, 'momentum'::text, 'vanguard'::text, 'apex'::text]))),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT fitness_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.fitness_plans (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'draft'::text CHECK (status = ANY (ARRAY['draft'::text, 'ready'::text, 'active'::text, 'paused'::text, 'archived'::text])),
  content_fingerprint text NOT NULL,
  current_version integer NOT NULL DEFAULT 1,
  timezone text,
  activated_week date,
  ends_week date,
  archived_from text,
  activated_at timestamp with time zone,
  paused_at timestamp with time zone,
  archived_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_plans_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE UNIQUE INDEX fitness_plans_fingerprint_key ON public.fitness_plans (user_id, content_fingerprint);
CREATE UNIQUE INDEX fitness_plans_one_live_key ON public.fitness_plans (user_id) WHERE status IN ('active','paused');
CREATE TABLE public.fitness_plan_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  user_id uuid NOT NULL,
  version integer NOT NULL,
  content jsonb NOT NULL,
  source_text text,
  fingerprint text NOT NULL,
  issues jsonb NOT NULL DEFAULT '[]'::jsonb,
  acknowledged text[] NOT NULL DEFAULT '{}'::text[],
  slot_count integer NOT NULL,
  training_target integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_plan_versions_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_plan_versions_unique UNIQUE (plan_id, version),
  CONSTRAINT fitness_plan_versions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.fitness_plans(id),
  CONSTRAINT fitness_plan_versions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.fitness_plan_slots (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  user_id uuid NOT NULL,
  slot_index integer NOT NULL CHECK (slot_index >= 0),
  item_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_plan_slots_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_plan_slots_unique UNIQUE (plan_id, slot_index),
  CONSTRAINT fitness_plan_slots_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.fitness_plans(id),
  CONSTRAINT fitness_plan_slots_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT fitness_plan_slots_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.items(id)
);
CREATE UNIQUE INDEX fitness_plan_slots_item_key ON public.fitness_plan_slots (item_id) WHERE item_id IS NOT NULL;
CREATE TABLE public.fitness_plan_pauses (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  user_id uuid NOT NULL,
  paused_on date NOT NULL,
  resumed_on date,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_plan_pauses_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_plan_pauses_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.fitness_plans(id),
  CONSTRAINT fitness_plan_pauses_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.fitness_sessions (
  id uuid NOT NULL,
  user_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  version integer NOT NULL,
  slot_id uuid,
  period_start date,
  workout_id text NOT NULL,
  workout_name text NOT NULL,
  kind text NOT NULL CHECK (kind = ANY (ARRAY['strength'::text, 'cardio'::text, 'mobility'::text, 'recovery'::text])),
  snapshot jsonb NOT NULL,
  training_target integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'in_progress'::text CHECK (status = ANY (ARRAY['in_progress'::text, 'completed'::text, 'abandoned'::text])),
  source text NOT NULL DEFAULT 'fitness'::text CHECK (source = ANY (ARRAY['fitness'::text, 'schedule'::text])),
  started_at timestamp with time zone NOT NULL DEFAULT now(),
  finished_at timestamp with time zone,
  local_date date,
  has_sets boolean NOT NULL DEFAULT false,
  fully_logged boolean NOT NULL DEFAULT false,
  notes text,
  revision integer NOT NULL DEFAULT 1,
  deleted_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_sessions_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT fitness_sessions_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.fitness_plans(id),
  CONSTRAINT fitness_sessions_slot_id_fkey FOREIGN KEY (slot_id) REFERENCES public.fitness_plan_slots(id),
  CONSTRAINT fitness_sessions_finished_check CHECK (status <> 'completed'::text OR finished_at IS NOT NULL AND local_date IS NOT NULL)
);
CREATE UNIQUE INDEX fitness_sessions_one_open_key ON public.fitness_sessions (user_id) WHERE status = 'in_progress' AND deleted_at IS NULL;
CREATE UNIQUE INDEX fitness_sessions_slot_week_key ON public.fitness_sessions (slot_id, period_start)
  WHERE status = 'completed' AND deleted_at IS NULL AND slot_id IS NOT NULL;
CREATE TABLE public.fitness_set_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  exercise_id text NOT NULL,
  set_index integer NOT NULL CHECK (set_index >= 0 AND set_index <= 49),
  exercise_name text NOT NULL,
  equipment text,
  load_kind text NOT NULL DEFAULT 'unspecified'::text CHECK (load_kind = ANY (ARRAY['external'::text, 'bodyweight'::text, 'assisted'::text, 'unspecified'::text])),
  substitution text,
  status text NOT NULL DEFAULT 'done'::text CHECK (status = ANY (ARRAY['done'::text, 'skipped'::text])),
  reps integer,
  load_kg numeric,
  duration_seconds integer,
  distance_m numeric,
  rpe numeric,
  rir integer,
  notes text,
  logged_at timestamp with time zone NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_set_logs_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_set_logs_unique UNIQUE (session_id, exercise_id, set_index),
  CONSTRAINT fitness_set_logs_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.fitness_sessions(id),
  CONSTRAINT fitness_set_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.fitness_reward_events (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  source_key text NOT NULL,
  kind text NOT NULL CHECK (kind = ANY (ARRAY['xp'::text, 'badge'::text, 'record'::text, 'rank'::text])),
  xp integer NOT NULL DEFAULT 0 CHECK (xp >= 0),
  session_id uuid,
  earned_on date,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  awarded_at timestamp with time zone NOT NULL DEFAULT now(),
  celebrated_at timestamp with time zone,
  revoked_at timestamp with time zone,
  CONSTRAINT fitness_reward_events_pkey PRIMARY KEY (id),
  CONSTRAINT fitness_reward_events_unique UNIQUE (user_id, source_key),
  CONSTRAINT fitness_reward_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);
CREATE TABLE public.fitness_operations (
  op_id uuid NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  target_id uuid,
  result jsonb NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT fitness_operations_pkey PRIMARY KEY (op_id),
  CONSTRAINT fitness_operations_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);

-- ===========================================================================
-- ERA LEXICON (2026-09-27_era-lexicon.sql, HUB-80)
-- ===========================================================================
CREATE INDEX IF NOT EXISTS era_lexicon_user_capability_idx
  ON public.era_lexicon (user_id, capability)
  WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS era_lexicon_live_default_uidx
  ON public.era_lexicon (user_id, capability, slot, conditions)
  WHERE kind = 'default' AND revoked_at IS NULL;
ALTER TABLE public.era_lexicon ENABLE ROW LEVEL SECURITY;
CREATE POLICY era_lexicon_self ON public.era_lexicon
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ===========================================================================
-- CATALOGUE REVISION + ERA ROLES (2026-10-04_catalogue-revision.sql, KIT-20)
-- ===========================================================================
-- bump_catalogue_item_revision(): BEFORE UPDATE trigger; revision += 1 on any
-- column change except revision, updated_at, position, is_pinned, is_favorite,
-- linked_item_id, is_active_on_calendar.
CREATE TRIGGER trigger_catalogue_items_revision
  BEFORE UPDATE ON public.catalogue_items
  FOR EACH ROW EXECUTE FUNCTION public.bump_catalogue_item_revision();
CREATE UNIQUE INDEX IF NOT EXISTS catalogue_modules_era_role_uidx
  ON public.catalogue_modules (user_id, (settings_json->>'era_role'))
  WHERE settings_json ? 'era_role';

-- SCH-24 source transaction definitions (owner-run migration, deployment unverified).
-- SCH-24: Run manually in the Supabase SQL Editor BEFORE using this build.
-- Source-owned transactions; SECURITY INVOKER preserves existing RLS.
-- No data repair/backfill or policy widening. Re-runnable.
-- Refresh db-state.json and verify RLS afterward (SCH-10 remains separate).
-- SCH-25 (2026-10-17_items-bulk-create.sql, owner-run): create_item_complete takes an
-- optional client item id (repeat = replay) and create_items_bulk batches up to 50 items.
BEGIN;

-- The existing picker supports a custom clock time on the same day (0 days).
ALTER TABLE public.item_alerts DROP CONSTRAINT IF EXISTS item_alerts_offset_minutes_check;
ALTER TABLE public.item_alerts ADD CONSTRAINT item_alerts_offset_minutes_check
  CHECK (offset_minutes IS NULL OR offset_minutes >= 0);

CREATE OR REPLACE FUNCTION public.check_item_prerequisite(p jsonb)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE c jsonb := p->'condition_config';
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  IF p->>'condition_type' = 'nfc_state_change' THEN
    IF NOT EXISTS (SELECT 1 FROM public.nfc_tags t
      WHERE t.id = (c->>'tag_id')::uuid AND t.is_active
        AND (t.user_id = auth.uid() OR public.is_household_partner(t.user_id))
        AND t.states ? (c->>'target_state')) THEN
      RAISE EXCEPTION 'NFC tag or state unavailable' USING ERRCODE = '42501';
    END IF;
  ELSIF p->>'condition_type' = 'item_completed' THEN
    IF NOT EXISTS (SELECT 1 FROM public.items i
      WHERE i.id = (c->>'prerequisite_item_id')::uuid AND i.deleted_at IS NULL
        AND (i.user_id = auth.uid() OR (i.is_public AND public.is_household_partner(i.user_id)))) THEN
      RAISE EXCEPTION 'Prerequisite item unavailable' USING ERRCODE = '42501';
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_item_complete(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i public.items; r public.items; v jsonb; children jsonb := '{}'::jsonb; replayed boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  IF p->>'type' NOT IN ('reminder','task','event') OR nullif(trim(p->>'title'),'') IS NULL THEN
    RAISE EXCEPTION 'Invalid item' USING ERRCODE = '22023';
  END IF;
  IF p->>'status'='draft' AND jsonb_array_length(coalesce(p->'prerequisites','[]')) > 0 THEN
    RAISE EXCEPTION 'Draft triggers are unavailable' USING ERRCODE = '22023';
  END IF;
  IF p->>'id' IS NOT NULL THEN
    SELECT * INTO i FROM public.items WHERE id = (p->>'id')::uuid AND user_id = auth.uid();
    replayed := FOUND;
  END IF;
  IF NOT replayed THEN
    IF p->>'responsible_user_id' IS NOT NULL AND (p->>'responsible_user_id')::uuid <> auth.uid()
      AND NOT public.is_household_partner((p->>'responsible_user_id')::uuid) THEN
      RAISE EXCEPTION 'Assignee unavailable' USING ERRCODE = '42501';
    END IF;
    FOR v IN SELECT value FROM jsonb_array_elements(coalesce(p->'prerequisites','[]')) LOOP
      PERFORM public.check_item_prerequisite(v);
    END LOOP;
    r := jsonb_populate_record(NULL::public.items, p || jsonb_build_object(
      'user_id', auth.uid(), 'responsible_user_id', coalesce(p->>'responsible_user_id',auth.uid()::text),
      'status', CASE WHEN jsonb_array_length(coalesce(p->'prerequisites','[]')) > 0 THEN 'dormant' ELSE coalesce(p->>'status','pending') END,
      'priority',coalesce(p->>'priority','normal'), 'is_public',coalesce((p->>'is_public')::boolean,false),
      'notify_all_household',coalesce((p->>'notify_all_household')::boolean,false),
      'categories',coalesce(p->'category_ids','[]'), 'is_template_instance',coalesce((p->>'is_template_instance')::boolean,false),
      'is_chore',coalesce((p->>'is_chore')::boolean,false)));
    INSERT INTO public.items(id,user_id,type,title,description,priority,status,metadata_json,is_public,responsible_user_id,
      notify_all_household,categories,location_context,location_text,source_catalogue_item_id,is_template_instance,is_chore)
    VALUES(coalesce(r.id,gen_random_uuid()),r.user_id,r.type,trim(r.title),r.description,r.priority,r.status,r.metadata_json,r.is_public,r.responsible_user_id,
      r.notify_all_household,r.categories,r.location_context,r.location_text,r.source_catalogue_item_id,r.is_template_instance,r.is_chore)
    RETURNING * INTO i;
    IF i.type::text = 'event' THEN
      INSERT INTO public.event_details(item_id,start_at,end_at,all_day,location_text)
      VALUES(i.id,(p->>'start_at')::timestamptz,(p->>'end_at')::timestamptz,coalesce((p->>'all_day')::boolean,false),p->>'location_text');
    ELSE
      INSERT INTO public.reminder_details(item_id,due_at,estimate_minutes,has_checklist)
      VALUES(i.id,(p->>'due_at')::timestamptz,(p->>'estimate_minutes')::integer,coalesce((p->>'has_checklist')::boolean,false));
    END IF;
    FOR v IN SELECT value FROM jsonb_array_elements(coalesce(p->'subtasks','[]')) WITH ORDINALITY AS a(value,n) LOOP
      INSERT INTO public.item_subtasks(parent_item_id,title,order_index)
      VALUES(i.id,v->>'title',coalesce((v->>'order_index')::integer,0));
    END LOOP;
    IF i.status::text <> 'draft' THEN
      FOR v IN SELECT value FROM jsonb_array_elements(coalesce(p->'alerts','[]')) LOOP
        INSERT INTO public.item_alerts(item_id,kind,trigger_at,offset_minutes,relative_to,custom_time,repeat_every_minutes,max_repeats,channel)
        SELECT i.id,a.kind,a.trigger_at,a.offset_minutes,a.relative_to,a.custom_time,a.repeat_every_minutes,a.max_repeats,
          coalesce(a.channel,(jsonb_populate_record(NULL::public.item_alerts,'{"channel":"push"}')).channel)
        FROM jsonb_populate_record(NULL::public.item_alerts,v) a;
      END LOOP;
    END IF;
    IF p->'recurrence_rule' IS NOT NULL AND p->'recurrence_rule' <> 'null'::jsonb THEN
      INSERT INTO public.item_recurrence_rules(item_id,rrule,start_anchor,end_until,count,is_flexible,flexible_period)
      SELECT i.id,a.rrule,a.start_anchor,a.end_until,a.count,coalesce(a.is_flexible,false),a.flexible_period
      FROM jsonb_populate_record(NULL::public.item_recurrence_rules,p->'recurrence_rule') a;
    END IF;
    FOR v IN SELECT value FROM jsonb_array_elements(coalesce(p->'prerequisites','[]')) LOOP
      INSERT INTO public.item_prerequisites(item_id,condition_type,condition_config,logic_group)
      VALUES(i.id,v->>'condition_type',v->'condition_config',coalesce((v->>'logic_group')::integer,0));
    END LOOP;
  END IF;
  children := jsonb_build_object(
    'alerts', (SELECT coalesce(jsonb_agg(id),'[]') FROM public.item_alerts WHERE item_id=i.id),
    'subtasks', (SELECT coalesce(jsonb_agg(id),'[]') FROM public.item_subtasks WHERE parent_item_id=i.id),
    'prerequisites', (SELECT coalesce(jsonb_agg(id),'[]') FROM public.item_prerequisites WHERE item_id=i.id),
    'recurrence', (SELECT coalesce(jsonb_agg(id),'[]') FROM public.item_recurrence_rules WHERE item_id=i.id));
  RETURN jsonb_build_object('item',to_jsonb(i),'completion',jsonb_build_object('status','complete','replayed',replayed,'children',children));
END $$;

-- 2. Bulk create: each element is one create_item_complete in its own sub-transaction.
CREATE OR REPLACE FUNCTION public.create_items_bulk(p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE elem jsonb; n bigint; res jsonb;
  made jsonb := '[]'::jsonb; failed jsonb := '[]'::jsonb; created int := 0; replayed int := 0;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Invalid batch' USING ERRCODE = '22023';
  END IF;
  FOR elem, n IN SELECT value, ordinality FROM jsonb_array_elements(p) WITH ORDINALITY LOOP
    BEGIN
      BEGIN
        res := public.create_item_complete(elem);
      EXCEPTION WHEN unique_violation THEN
        -- A concurrent attempt with the same id committed first: replay returns its row.
        res := public.create_item_complete(elem);
      END;
      IF (res->'completion'->>'replayed')::boolean THEN replayed := replayed + 1; ELSE created := created + 1; END IF;
      made := made || jsonb_build_array(res->'item');
    EXCEPTION WHEN OTHERS THEN
      failed := failed || jsonb_build_array(jsonb_build_object('index', n - 1, 'code', SQLSTATE));
    END;
  END LOOP;
  RETURN jsonb_build_object('items', made, 'failed', failed, 'completion', jsonb_build_object(
    'status', CASE WHEN jsonb_array_length(failed) = 0 THEN 'complete' ELSE 'partial' END,
    'created', created, 'replayed', replayed));
END $$;

CREATE OR REPLACE FUNCTION public.add_item_prerequisite_complete(p_item_id uuid, p jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i public.items; prereq public.item_prerequisites;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM public.items WHERE id=p_item_id AND user_id=auth.uid() AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found' USING ERRCODE = 'P0002'; END IF;
  PERFORM public.check_item_prerequisite(p);
  INSERT INTO public.item_prerequisites(item_id,condition_type,condition_config,logic_group)
    VALUES(i.id,p->>'condition_type',p->'condition_config',coalesce((p->>'logic_group')::integer,0)) RETURNING * INTO prereq;
  IF i.status::text IN ('pending','in_progress') THEN
    UPDATE public.items SET status='dormant',updated_at=now() WHERE id=i.id RETURNING * INTO i;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item state update denied' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN to_jsonb(prereq) || jsonb_build_object('completion',jsonb_build_object('status','complete','itemId',i.id,'itemStatus',i.status));
END $$;

CREATE OR REPLACE FUNCTION public.remove_item_prerequisite_complete(p_item_id uuid, p_prerequisite_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE i public.items;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501'; END IF;
  SELECT * INTO i FROM public.items WHERE id=p_item_id AND user_id=auth.uid() AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Item not found' USING ERRCODE = 'P0002'; END IF;
  DELETE FROM public.item_prerequisites WHERE id=p_prerequisite_id AND item_id=i.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Prerequisite not found' USING ERRCODE = 'P0002'; END IF;
  IF i.status::text='dormant' AND NOT EXISTS (SELECT 1 FROM public.item_prerequisites WHERE item_id=i.id AND is_active) THEN
    UPDATE public.items SET status='pending',updated_at=now() WHERE id=i.id RETURNING * INTO i;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item state update denied' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN jsonb_build_object('success',true,'completion',jsonb_build_object('status','complete','itemId',i.id,'itemStatus',i.status));
END $$;

REVOKE ALL ON FUNCTION public.check_item_prerequisite(jsonb),public.create_item_complete(jsonb),public.create_items_bulk(jsonb),
  public.add_item_prerequisite_complete(uuid,jsonb),public.remove_item_prerequisite_complete(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_item_prerequisite(jsonb),public.create_item_complete(jsonb),public.create_items_bulk(jsonb),
  public.add_item_prerequisite_complete(uuid,jsonb),public.remove_item_prerequisite_complete(uuid,uuid) TO authenticated;
COMMIT;

-- Wallet source receipts and opt-in bindings (2026-12-10_wallet-chat.sql).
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
alter table public.hub_wallet_bindings enable row level security;
alter table public.hub_wallet_receipts enable row level security;
revoke all on public.hub_wallet_bindings, public.hub_wallet_receipts from public, anon, authenticated;
create index if not exists hub_wallet_receipts_thread on public.hub_wallet_receipts(thread_id);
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
DROP POLICY IF EXISTS wallet_private_source_owner ON public.transactions;
CREATE POLICY wallet_private_source_owner ON public.transactions AS RESTRICTIVE FOR SELECT
  USING (NOT wallet_private_source OR user_id=(SELECT auth.uid()));


-- Wallet transfers and atomic balance writes (2026-12-10).

-- A missing balance row has no prior cash count.
ALTER TABLE public.account_balances ALTER COLUMN balance_set_at DROP NOT NULL;
ALTER TABLE public.transfers ADD COLUMN IF NOT EXISTS return_of uuid REFERENCES public.transfers(id);
ALTER TABLE public.transfers ADD COLUMN IF NOT EXISTS last_operation_id uuid;
CREATE INDEX IF NOT EXISTS transfers_returns_idx ON public.transfers(return_of) WHERE return_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.wallet_transfer_operations (
  id uuid PRIMARY KEY,
  actor_id uuid NOT NULL,
  transfer_id uuid NOT NULL,
  action text NOT NULL,
  request jsonb NOT NULL,
  previous_receipt jsonb,
  receipt jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.wallet_transfer_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_transfer_operations FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.wallet_apply_delta(
  p_account_id uuid, p_delta numeric, p_change_type text, p_actor_id uuid,
  p_transaction_id uuid DEFAULT NULL, p_transfer_id uuid DEFAULT NULL,
  p_reason text DEFAULT NULL, p_effective_date date DEFAULT CURRENT_DATE
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  account_owner uuid;
  balance_after numeric;
BEGIN
  SELECT user_id INTO STRICT account_owner FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF p_delta IS NULL OR p_delta::text IN ('NaN', 'Infinity', '-Infinity') THEN
    RAISE EXCEPTION 'Invalid balance movement' USING ERRCODE = '22023';
  END IF;
  IF p_delta = 0 THEN
    SELECT balance INTO balance_after FROM public.account_balances WHERE account_id = p_account_id;
    RETURN jsonb_build_object('previous_balance', coalesce(balance_after,0), 'new_balance', coalesce(balance_after,0));
  END IF;
  INSERT INTO public.account_balances(account_id, user_id, balance, balance_set_at)
    VALUES (p_account_id, account_owner, p_delta, NULL)
  ON CONFLICT (account_id) DO UPDATE SET balance = public.account_balances.balance + excluded.balance,
    updated_at = clock_timestamp()
  RETURNING balance INTO balance_after;
  INSERT INTO public.account_balance_history(account_id, user_id, previous_balance, new_balance,
    change_amount, change_type, transaction_id, transfer_id, reason, effective_date)
  VALUES (p_account_id, coalesce(p_actor_id,account_owner), balance_after - p_delta, balance_after,
    p_delta, p_change_type, p_transaction_id, p_transfer_id, p_reason, coalesce(p_effective_date,current_date));
  RETURN jsonb_build_object('previous_balance',balance_after-p_delta,'new_balance',balance_after);
END $$;
REVOKE ALL ON FUNCTION public.wallet_apply_delta(uuid,numeric,text,uuid,uuid,uuid,text,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_apply_delta(uuid,numeric,text,uuid,uuid,uuid,text,date) TO service_role;

CREATE OR REPLACE FUNCTION public.wallet_write_transfer(
  p_operation_id uuid, p_transfer_id uuid, p_action text, p_body jsonb DEFAULT '{}'
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  existing_op public.wallet_transfer_operations%ROWTYPE;
  target_op public.wallet_transfer_operations%ROWTYPE;
  prior public.transfers%ROWTYPE;
  item public.transfers%ROWTYPE;
  original public.transfers%ROWTYPE;
  source_account public.accounts%ROWTYPE;
  destination public.accounts%ROWTYPE;
  pair public.household_links%ROWTYPE;
  partner uuid;
  old_out numeric := 0;
  old_in numeric := 0;
  new_out numeric := 0;
  new_in numeric := 0;
  returned_total numeric;
  result jsonb;
  operation text := p_action;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  IF p_operation_id IS NULL OR p_transfer_id IS NULL OR p_action IS NULL OR p_action NOT IN ('create','edit','delete','undo','restore')
     OR jsonb_typeof(p_body) IS DISTINCT FROM 'object' OR octet_length(p_body::text)>8192 OR length(p_body->>'description')>500 THEN
    RAISE EXCEPTION 'Invalid transfer operation' USING ERRCODE='22023';
  END IF;
  -- Stable across POST replays even before the transfer row exists.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 37));
  SELECT * INTO existing_op FROM public.wallet_transfer_operations WHERE id=p_operation_id;
  IF FOUND THEN
    IF existing_op.actor_id <> actor OR existing_op.transfer_id <> p_transfer_id OR
       existing_op.action <> p_action OR existing_op.request <> p_body THEN
      RAISE EXCEPTION 'Transfer operation already used' USING ERRCODE='23505';
    END IF;
    IF p_action='create' AND EXISTS (SELECT 1 FROM public.transfers WHERE id=p_transfer_id AND deleted_at IS NOT NULL) THEN
      RAISE EXCEPTION 'Transfer already reversed' USING ERRCODE='23505';
    END IF;
    RETURN existing_op.receipt;
  END IF;

  IF p_action='create' THEN
    item.id := p_transfer_id;
    item.user_id := actor;
    item.from_account_id := (p_body->>'from_account_id')::uuid;
    item.to_account_id := (p_body->>'to_account_id')::uuid;
    item.amount := (p_body->>'amount')::numeric;
    item.description := coalesce(p_body->>'description','');
    item.date := coalesce((p_body->>'date')::date,current_date);
    item.transfer_type := coalesce(p_body->>'transfer_type','self');
    item.to_amount := (p_body->>'to_amount')::numeric;
    item.returned_amount := coalesce((p_body->>'returned_amount')::numeric,0);
    item.fee_amount := coalesce((p_body->>'fee_amount')::numeric,0);
    item.return_of := (p_body->>'return_of')::uuid;
  ELSE
    SELECT * INTO prior FROM public.transfers WHERE id=p_transfer_id AND user_id=actor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found' USING ERRCODE='P0002'; END IF;
    item := prior;
  END IF;

  IF item.from_account_id = item.to_account_id THEN RAISE EXCEPTION 'Choose different accounts' USING ERRCODE='22023'; END IF;
  PERFORM id FROM public.accounts WHERE id IN (item.from_account_id,item.to_account_id) ORDER BY id FOR UPDATE;
  SELECT * INTO STRICT source_account FROM public.accounts WHERE id=item.from_account_id;
  SELECT * INTO STRICT destination FROM public.accounts WHERE id=item.to_account_id;
  IF p_action <> 'create' THEN
    SELECT * INTO STRICT prior FROM public.transfers WHERE id=p_transfer_id AND user_id=actor FOR UPDATE;
    item := prior;
    IF p_action='delete' AND prior.deleted_at IS NOT NULL THEN
      RETURN jsonb_build_object('alreadyDeleted',true,'id',prior.id);
    END IF;
    IF p_body ? 'expected_updated_at' AND (p_body->>'expected_updated_at')::timestamptz IS DISTINCT FROM item.updated_at THEN
      RAISE EXCEPTION 'Transfer changed; reopen its receipt' USING ERRCODE='40001';
    END IF;
    IF p_action='undo' THEN
      SELECT * INTO target_op FROM public.wallet_transfer_operations
      WHERE id=(p_body->>'reverses_operation')::uuid AND transfer_id=p_transfer_id AND actor_id=actor;
      IF NOT FOUND OR target_op.id IS DISTINCT FROM item.last_operation_id OR target_op.action='undo' THEN
        RAISE EXCEPTION 'Transfer changed; reopen its receipt' USING ERRCODE='40001';
      END IF;
      IF target_op.action='create' THEN operation := 'delete';
      ELSE
        item := jsonb_populate_record(NULL::public.transfers,target_op.previous_receipt);
        operation := 'restore';
      END IF;
    ELSIF p_action='restore' THEN
      IF prior.deleted_at IS NULL OR prior.deleted_at IS DISTINCT FROM (p_body->>'expected_deleted_at')::timestamptz THEN
        RAISE EXCEPTION 'Transfer is no longer in this deletion' USING ERRCODE='40001';
      END IF;
      -- An older delete wrote two independent legs. Restore only the inverse
      -- the history actually proves, including each account's native units.
      IF prior.last_operation_id IS NULL AND NOT (
        EXISTS(SELECT 1 FROM public.account_balance_history h WHERE h.transfer_id=prior.id AND h.account_id=prior.from_account_id
          AND h.change_type='transfer_deleted' AND h.created_at>=prior.deleted_at
          AND h.change_amount=prior.amount-CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END)
        AND EXISTS(SELECT 1 FROM public.account_balance_history h WHERE h.transfer_id=prior.id AND h.account_id=prior.to_account_id
          AND h.change_type='transfer_deleted' AND h.created_at>=prior.deleted_at
          AND h.change_amount=-coalesce(prior.to_amount,prior.amount-CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END))
      ) THEN RAISE EXCEPTION 'Original reversal requires review' USING ERRCODE='40001'; END IF;
      item.deleted_at:=NULL;
    ELSIF p_action='edit' THEN
      IF prior.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Transfer not found' USING ERRCODE='P0002'; END IF;
      item.amount := coalesce((p_body->>'amount')::numeric,prior.amount);
      item.date := coalesce((p_body->>'date')::date,prior.date);
      item.description := coalesce(p_body->>'description',prior.description);
      item.fee_amount := coalesce((p_body->>'fee_amount')::numeric,prior.fee_amount,0);
      item.returned_amount := coalesce((p_body->>'returned_amount')::numeric,prior.returned_amount,0);
      IF p_body ? 'to_amount' THEN item.to_amount := (p_body->>'to_amount')::numeric;
      ELSIF p_body ? 'amount' AND prior.to_amount IS NOT NULL THEN
        item.to_amount := round(item.amount*prior.exchange_rate,2);
      END IF;
    END IF;
    IF prior.deleted_at IS NULL THEN
      old_out := prior.amount - CASE WHEN prior.transfer_type='household' THEN coalesce(prior.returned_amount,0) ELSE 0 END;
      old_in := coalesce(prior.to_amount,old_out);
    END IF;
  END IF;

  IF source_account.user_id <> actor OR destination.user_id <> actor OR item.transfer_type='household' THEN
    SELECT * INTO pair FROM public.household_links WHERE active AND actor IN (owner_user_id,partner_user_id)
      ORDER BY created_at DESC LIMIT 1 FOR SHARE;
    partner := CASE WHEN pair.owner_user_id=actor THEN pair.partner_user_id ELSE pair.owner_user_id END;
  END IF;
  IF NOT source_account.visible OR NOT destination.visible OR
     (source_account.user_id <> actor AND (source_account.user_id IS DISTINCT FROM partner OR NOT source_account.is_public)) OR
     (destination.user_id <> actor AND (destination.user_id IS DISTINCT FROM partner OR
       (item.transfer_type <> 'household' AND NOT destination.is_public))) THEN
    RAISE EXCEPTION 'Account not available' USING ERRCODE='P0002';
  END IF;
  IF item.transfer_type='household' THEN
    IF destination.user_id IS DISTINCT FROM partner OR partner IS NULL OR
       (p_body ? 'recipient_user_id' AND (p_body->>'recipient_user_id')::uuid IS DISTINCT FROM partner) THEN
      RAISE EXCEPTION 'Destination must belong to your partner' USING ERRCODE='22023';
    END IF;
    item.recipient_user_id := partner;
    item.household_link_id := pair.id;
  END IF;
  IF operation IN ('create','edit') THEN
    IF item.amount IS NULL OR item.amount<=0 OR item.amount::text IN ('Infinity','NaN') OR
      item.to_amount::text IN ('Infinity','NaN') OR item.transfer_type NOT IN ('self','household') OR
      item.to_amount<=0 OR item.fee_amount<0 OR item.returned_amount<0 OR item.fee_amount+item.returned_amount>item.amount THEN
      RAISE EXCEPTION 'Invalid transfer amounts' USING ERRCODE='22023';
    END IF;
    IF (item.transfer_type='household' AND (source_account.currency<>destination.currency OR item.to_amount IS NOT NULL)) OR
       (source_account.currency<>destination.currency AND item.to_amount IS NULL) OR
       (source_account.currency=destination.currency AND item.to_amount IS NOT NULL AND item.to_amount<>item.amount) THEN
      RAISE EXCEPTION 'Unsupported transfer currencies' USING ERRCODE='22023';
    END IF;
    IF (operation='create' AND (item.returned_amount<>0 OR item.fee_amount<>0)) OR
       (operation='edit' AND item.returned_amount IS DISTINCT FROM coalesce(prior.returned_amount,0)) OR
       (operation='edit' AND item.fee_amount IS DISTINCT FROM coalesce(prior.fee_amount,0)) THEN
      RAISE EXCEPTION 'Record returned cash or a fee separately' USING ERRCODE='22023';
    END IF;
    IF item.to_amount IS NOT NULL THEN item.exchange_rate := item.to_amount/item.amount; END IF;
  END IF;

  IF operation='delete' THEN item.deleted_at := coalesce(item.deleted_at,clock_timestamp()); END IF;
  IF item.return_of IS NOT NULL AND item.deleted_at IS NULL THEN
    SELECT * INTO original FROM public.transfers WHERE id=item.return_of AND deleted_at IS NULL FOR UPDATE;
    IF NOT FOUND OR original.transfer_type<>'household' OR original.recipient_user_id<>actor OR original.return_of IS NOT NULL OR
      original.from_account_id<>item.to_account_id OR original.to_account_id<>item.from_account_id OR item.transfer_type<>'household' THEN
      RAISE EXCEPTION 'Return does not match this handoff' USING ERRCODE='22023';
    END IF;
    SELECT coalesce(sum(amount),0) INTO returned_total FROM public.transfers
      WHERE return_of=original.id AND deleted_at IS NULL AND id<>item.id;
    IF item.amount+returned_total>original.amount-coalesce(original.returned_amount,0) THEN
      RAISE EXCEPTION 'Amount exceeds outstanding handoff' USING ERRCODE='22023';
    END IF;
  ELSIF item.return_of IS NULL AND operation<>'create' THEN
    SELECT coalesce(sum(amount),0) INTO returned_total FROM public.transfers WHERE return_of=item.id AND deleted_at IS NULL;
    IF returned_total>0 AND (item.deleted_at IS NOT NULL OR item.amount-coalesce(item.returned_amount,0)<returned_total) THEN
      RAISE EXCEPTION 'Reverse the linked return first' USING ERRCODE='40001';
    END IF;
  END IF;
  item.updated_at := clock_timestamp();
  item.last_operation_id := p_operation_id;
  IF p_action='create' THEN
    INSERT INTO public.transfers(id,user_id,from_account_id,to_account_id,amount,to_amount,exchange_rate,description,date,
      transfer_type,recipient_user_id,household_link_id,fee_amount,returned_amount,return_of,updated_at,last_operation_id)
      VALUES(item.id,actor,item.from_account_id,item.to_account_id,item.amount,item.to_amount,item.exchange_rate,item.description,item.date,
        item.transfer_type,item.recipient_user_id,item.household_link_id,item.fee_amount,item.returned_amount,item.return_of,item.updated_at,p_operation_id)
      RETURNING * INTO item;
  ELSE
    UPDATE public.transfers SET amount=item.amount,to_amount=item.to_amount,exchange_rate=item.exchange_rate,
      description=item.description,date=item.date,fee_amount=item.fee_amount,returned_amount=item.returned_amount,
      deleted_at=item.deleted_at,updated_at=item.updated_at,last_operation_id=p_operation_id
      WHERE id=item.id RETURNING * INTO item;
  END IF;
  IF item.deleted_at IS NULL THEN
    new_out := item.amount - CASE WHEN item.transfer_type='household' THEN coalesce(item.returned_amount,0) ELSE 0 END;
    new_in := coalesce(item.to_amount,new_out);
  END IF;
  PERFORM public.wallet_apply_delta(item.from_account_id,old_out-new_out,
    CASE operation WHEN 'create' THEN 'transfer_out' WHEN 'delete' THEN 'transfer_deleted' ELSE 'transfer_updated' END,
    actor,NULL,item.id,NULL,item.date);
  PERFORM public.wallet_apply_delta(item.to_account_id,new_in-old_in,
    CASE operation WHEN 'create' THEN 'transfer_in' WHEN 'delete' THEN 'transfer_deleted' ELSE 'transfer_updated' END,
    actor,NULL,item.id,NULL,item.date);
  result := to_jsonb(item) || jsonb_build_object(
    'from_account',jsonb_build_object('id',source_account.id,'user_id',source_account.user_id,'name',source_account.name,'type',source_account.type,'currency',source_account.currency),
    'to_account',jsonb_build_object('id',destination.id,'user_id',destination.user_id,'name',destination.name,'type',destination.type,'currency',destination.currency));
  INSERT INTO public.wallet_transfer_operations(id,actor_id,transfer_id,action,request,previous_receipt,receipt)
    VALUES(p_operation_id,actor,item.id,p_action,p_body,CASE WHEN p_action<>'create' THEN to_jsonb(prior) END,result);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.wallet_write_transfer(uuid,uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.wallet_write_transfer(uuid,uuid,text,jsonb) TO authenticated;

-- Receipts belong to the payer. Their private purchases never travel on a partner's transfer response.
CREATE TABLE IF NOT EXISTS public.wallet_transfer_purchases (
  id uuid PRIMARY KEY,
  transfer_id uuid NOT NULL REFERENCES public.transfers(id),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id),
  actor_id uuid NOT NULL,
  request jsonb NOT NULL,
  created_purchase boolean NOT NULL,
  reversed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_transfer_purchase_active
  ON public.wallet_transfer_purchases(transfer_id,transaction_id) WHERE reversed_at IS NULL;
ALTER TABLE public.wallet_transfer_purchases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_transfer_purchases FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.wallet_handoff_purchases(p_transfer_id uuid,p_before date DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handoff public.transfers; wallet uuid; actor uuid := auth.uid(); candidates jsonb; linked jsonb;
BEGIN
  SELECT * INTO handoff FROM public.transfers WHERE id=p_transfer_id AND deleted_at IS NULL
    AND transfer_type='household' AND actor IN (recipient_user_id,user_id);
  IF handoff.id IS NULL THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='P0002'; END IF;
  wallet := CASE WHEN handoff.recipient_user_id=actor THEN handoff.to_account_id ELSE handoff.from_account_id END;
  SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.date DESC,t.id),'[]') INTO candidates FROM
    (SELECT id,date,amount,description FROM public.transactions WHERE user_id=actor AND account_id=wallet AND deleted_at IS NULL
       AND NOT is_draft AND NOT is_debt_return AND amount>0 AND date<=coalesce(p_before,current_date)
       AND NOT EXISTS(SELECT 1 FROM public.wallet_transfer_purchases l WHERE l.transfer_id=p_transfer_id AND l.transaction_id=transactions.id AND l.reversed_at IS NULL)
       ORDER BY date DESC,id LIMIT 100) t;
  SELECT coalesce(jsonb_agg(jsonb_build_object('link_id',l.id,'id',t.id,'date',t.date,'amount',t.amount,
    'description',t.description,'created_purchase',l.created_purchase) ORDER BY t.date DESC,t.id),'[]') INTO linked
    FROM public.wallet_transfer_purchases l JOIN public.transactions t ON t.id=l.transaction_id
    WHERE l.transfer_id=p_transfer_id AND l.actor_id=actor AND l.reversed_at IS NULL AND t.deleted_at IS NULL;
  RETURN jsonb_build_object('candidates',candidates,'linked',linked,
    'seen_at',(SELECT acknowledged_at FROM public.transfer_acknowledgements
      WHERE transfer_id=handoff.id AND user_id=handoff.recipient_user_id),
    'categories',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',c.name) ORDER BY c.name),'[]')
      FROM public.user_categories c WHERE c.user_id=actor AND c.account_id=wallet AND c.visible AND c.parent_id IS NULL),
    'returns',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'date',r.date,'amount',r.amount) ORDER BY r.date),'[]')
      FROM public.transfers r WHERE r.return_of=handoff.id AND r.deleted_at IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.wallet_handoff_purchase(p_transfer_id uuid,p_id uuid,p_entry jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE handoff public.transfers; wallet public.accounts; actor uuid := auth.uid(); op public.wallet_transfer_purchases;
  purchase uuid; new_expense boolean := p_entry ? 'amount'; entry jsonb; pair uuid;
BEGIN
  IF actor IS NULL OR p_id IS NULL THEN RAISE EXCEPTION 'Unauthorized' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,17));
  SELECT * INTO handoff FROM public.transfers WHERE id=p_transfer_id AND transfer_type='household'
    AND actor IN (recipient_user_id,user_id) AND (deleted_at IS NULL OR p_undo);
  IF handoff.id IS NULL THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='P0002'; END IF;
  pair := CASE WHEN actor=handoff.user_id THEN handoff.recipient_user_id ELSE handoff.user_id END;
  IF NOT EXISTS(SELECT 1 FROM public.household_links WHERE id=handoff.household_link_id AND active
       AND actor IN (owner_user_id,partner_user_id) AND pair IN (owner_user_id,partner_user_id)) THEN
    RAISE EXCEPTION 'Household changed' USING ERRCODE='42501';
  END IF;
  SELECT * INTO wallet FROM public.accounts WHERE id=CASE WHEN handoff.recipient_user_id=actor THEN handoff.to_account_id ELSE handoff.from_account_id END
    AND user_id=actor AND visible AND type='expense' FOR UPDATE;
  IF wallet.id IS NULL THEN RAISE EXCEPTION 'Payer Wallet unavailable' USING ERRCODE='42501'; END IF;
  SELECT * INTO op FROM public.wallet_transfer_purchases WHERE id=p_id FOR UPDATE;
  IF op.id IS NOT NULL THEN
    IF op.actor_id<>actor OR op.transfer_id<>p_transfer_id OR (NOT p_undo AND (op.request<>p_entry OR op.reversed_at IS NOT NULL)) THEN
      RAISE EXCEPTION 'Purchase link changed' USING ERRCODE='23505';
    END IF;
    IF p_undo AND op.reversed_at IS NULL THEN
      IF op.created_purchase THEN PERFORM public.wallet_undo_post(op.transaction_id); END IF;
      UPDATE public.wallet_transfer_purchases SET reversed_at=clock_timestamp() WHERE id=p_id;
    END IF;
    RETURN jsonb_build_object('id',p_id,'transaction_id',op.transaction_id);
  END IF;
  IF p_undo THEN RAISE EXCEPTION 'Purchase link unavailable' USING ERRCODE='P0002'; END IF;
  IF new_expense THEN
    IF p_entry ? 'transaction_id' OR coalesce((p_entry->>'amount')::numeric,0)<=0 THEN
      RAISE EXCEPTION 'Invalid purchase' USING ERRCODE='22023';
    END IF;
    entry := jsonb_build_object('account_id',wallet.id,'category_id',p_entry->>'category_id','date',p_entry->>'date',
      'amount',p_entry->'amount','description',coalesce(p_entry->>'description',''),'is_private',true);
    -- The expense runbook supplies the canonical poster and exact inverse.
    PERFORM public.wallet_post_expense(p_id,entry);
    purchase := p_id;
  ELSE
    SELECT id INTO purchase FROM public.transactions WHERE id=(p_entry->>'transaction_id')::uuid
      AND user_id=actor AND account_id=wallet.id AND deleted_at IS NULL AND NOT is_draft AND NOT is_debt_return AND amount>0 FOR SHARE;
    IF purchase IS NULL THEN RAISE EXCEPTION 'Purchase unavailable' USING ERRCODE='P0002'; END IF;
  END IF;
  INSERT INTO public.wallet_transfer_purchases VALUES(p_id,p_transfer_id,purchase,actor,p_entry,new_expense,NULL);
  RETURN jsonb_build_object('id',p_id,'transaction_id',purchase);
END $$;
REVOKE ALL ON FUNCTION public.wallet_handoff_purchase(uuid,uuid,jsonb,boolean),public.wallet_handoff_purchases(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.wallet_handoff_purchase(uuid,uuid,jsonb,boolean),public.wallet_handoff_purchases(uuid,date) TO authenticated;



-- Wallet cash counts and explanation receipts (2026-12-10_wallet-counts.sql).
CREATE TABLE IF NOT EXISTS public.wallet_cash_revisions (
  account_id uuid PRIMARY KEY REFERENCES public.accounts(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS public.wallet_cash_counts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  at timestamptz NOT NULL DEFAULT clock_timestamp(),
  local_date date NOT NULL,
  previous_date date,
  previous_set_at timestamptz,
  previous_row boolean NOT NULL,
  opening boolean NOT NULL,
  revision bigint NOT NULL,
  posted numeric NOT NULL,
  expected numeric NOT NULL,
  counted numeric NOT NULL,
  included_transactions uuid[] NOT NULL,
  included_transfers uuid[] NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE INDEX IF NOT EXISTS wallet_cash_counts_account_at ON public.wallet_cash_counts(account_id, at DESC);
CREATE TABLE IF NOT EXISTS public.wallet_count_explanations (
  id uuid PRIMARY KEY,
  check_id uuid NOT NULL REFERENCES public.wallet_cash_counts(id),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  source_type text NOT NULL CHECK (source_type IN ('expense','transfer')),
  source_id uuid NOT NULL,
  source_date date NOT NULL,
  covered numeric NOT NULL CHECK (covered <> 0),
  wallet_delta numeric NOT NULL,
  created_source boolean NOT NULL,
  created_draft boolean NOT NULL,
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_count_explanations_active_source
  ON public.wallet_count_explanations(account_id,source_type,source_id) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_count_explanations_count ON public.wallet_count_explanations(check_id);
ALTER TABLE public.wallet_cash_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_cash_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wallet_count_explanations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_cash_revisions,public.wallet_cash_counts,public.wallet_count_explanations FROM public,anon,authenticated;



-- Expected-cash statement from the first observed count.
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
CREATE TABLE public.wallet_statement_entries (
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
 SELECT e.seq INTO anchor FROM public.wallet_statement_entries e JOIN (
   SELECT id FROM public.wallet_observations WHERE account_id=p_account AND recorded_at=p_since
   UNION ALL SELECT id FROM public.wallet_cash_counts WHERE account_id=p_account AND at=p_since
 ) c ON c.id=e.source_id WHERE e.account_id=p_account AND e.source_kind='audit';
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

-- Backlinks from the payer's own expense, including the exact covered portion of a count.
CREATE INDEX IF NOT EXISTS wallet_transfer_purchases_source ON public.wallet_transfer_purchases(transaction_id) WHERE reversed_at IS NULL;
CREATE OR REPLACE FUNCTION public.wallet_expense_links(p_transaction uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  WITH expense AS (
    SELECT id,account_id FROM public.transactions
    WHERE id=p_transaction AND user_id=auth.uid() AND deleted_at IS NULL
  )
  SELECT jsonb_build_object(
    'counts',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'account_id',a.id,'currency',a.currency,
      'date',c.local_date,'covered',abs(e.covered)) ORDER BY c.at DESC)
      FROM expense t JOIN public.wallet_count_explanations e ON e.source_type='expense' AND e.source_id=t.id AND e.account_id=t.account_id
      JOIN public.wallet_cash_counts c ON c.id=e.check_id AND c.account_id=e.account_id
      JOIN public.accounts a ON a.id=c.account_id AND a.user_id=auth.uid()
      WHERE e.undone_at IS NULL AND c.undone_at IS NULL AND e.actor_id=auth.uid()),'[]'::jsonb),
    'handoffs',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'date',h.date) ORDER BY h.date DESC,h.id)
      FROM expense t JOIN public.wallet_transfer_purchases l ON l.transaction_id=t.id AND l.actor_id=auth.uid()
      JOIN public.transfers h ON h.id=l.transfer_id AND h.deleted_at IS NULL AND auth.uid() IN(h.user_id,h.recipient_user_id)
      JOIN public.household_links p ON p.id=h.household_link_id AND p.active
        AND h.user_id IN(p.owner_user_id,p.partner_user_id) AND h.recipient_user_id IN(p.owner_user_id,p.partner_user_id)
      WHERE l.reversed_at IS NULL),'[]'::jsonb))
$$;
REVOKE ALL ON FUNCTION public.wallet_expense_links(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_expense_links(uuid) TO authenticated;

-- Household money requests: RLS + command (2026-12-10_transfer-requests.sql, BUD-98).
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

-- Cash observations (2026-12-10_wallet-observations.sql)
CREATE TABLE IF NOT EXISTS public.wallet_observations (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  root_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('observation','match')),
  recorded_at timestamptz NOT NULL,
  observed_at timestamptz NOT NULL,
  local_date date NOT NULL,
  posted numeric NOT NULL,
  expected numeric NOT NULL,
  counted numeric NOT NULL,
  prior_legacy_gaps jsonb NOT NULL DEFAULT '{}',
  request jsonb NOT NULL,
  result jsonb NOT NULL,
  undone_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS wallet_observations_time ON public.wallet_observations(account_id,recorded_at);
CREATE INDEX IF NOT EXISTS wallet_observations_active ON public.wallet_observations(account_id,recorded_at DESC) WHERE undone_at IS NULL;
CREATE INDEX IF NOT EXISTS wallet_observations_root ON public.wallet_observations(root_id,recorded_at) WHERE undone_at IS NULL;
ALTER TABLE public.wallet_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.wallet_observations FROM PUBLIC,anon,authenticated;

-- An old client can replay a previously committed receipt or explicitly undo it.
-- A new balancing correction must never commit, even if an older client calls its old RPC.
CREATE OR REPLACE FUNCTION public.wallet_guard_legacy_count() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='INSERT' THEN RAISE EXCEPTION 'Refresh Wallet to record a cash observation' USING ERRCODE='PT409'; END IF;
 IF OLD.undone_at IS NULL AND NEW.undone_at IS NOT NULL AND EXISTS(
   SELECT FROM public.wallet_observations w WHERE w.account_id=OLD.account_id AND w.undone_at IS NULL AND w.recorded_at>OLD.at
 ) THEN RAISE EXCEPTION 'Undo newer Wallet observations first' USING ERRCODE='PT409'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wallet_guard_legacy_count BEFORE INSERT OR UPDATE ON public.wallet_cash_counts
FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_legacy_count();

CREATE OR REPLACE FUNCTION public.wallet_guard_closed_explanation() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=NEW.account_id AND w.kind='match'
   AND w.undone_at IS NULL AND w.prior_legacy_gaps ? NEW.check_id::text) THEN
   RAISE EXCEPTION 'Undo the acknowledgement first' USING ERRCODE='PT409';
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER wallet_guard_closed_explanation BEFORE INSERT OR UPDATE ON public.wallet_count_explanations
FOR EACH ROW EXECUTE FUNCTION public.wallet_guard_closed_explanation();

-- Older form clients only need the remaining *actionable* legacy amount. The
-- observation receipt keeps the amount that was actually outstanding at Matches.
CREATE OR REPLACE FUNCTION public.wallet_count_summary(p_count public.wallet_cash_counts) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p_count.id,'at',coalesce(p_count.result->>'observed_at',p_count.at::text),'recorded_at',p_count.at,
   'date',p_count.local_date,'previous_date',p_count.previous_date,'expected',p_count.expected,'counted',p_count.counted,
   'opening',p_count.opening,'undone',p_count.undone_at IS NOT NULL,'difference',p_count.counted-p_count.expected,
   'remaining',CASE WHEN p_count.opening OR p_count.undone_at IS NOT NULL OR EXISTS(
     SELECT FROM public.wallet_observations w WHERE w.account_id=p_count.account_id AND w.kind='match'
       AND w.undone_at IS NULL AND w.prior_legacy_gaps ? p_count.id::text) THEN 0
     ELSE p_count.counted-p_count.expected-coalesce((SELECT sum(e.covered) FROM public.wallet_count_explanations e
       WHERE e.check_id=p_count.id AND e.undone_at IS NULL),0) END)
$$;

CREATE OR REPLACE FUNCTION public.wallet_observation_summary(p_row public.wallet_observations,p_live_expected numeric)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('id',p_row.id,'root_id',p_row.root_id,'kind',p_row.kind,
   'root_recorded_at',coalesce(root.recorded_at,legacy.at,p_row.recorded_at),'root_opening_cash',coalesce(root.expected,legacy.counted,p_row.expected),
   'at',p_row.observed_at,'counted_at',p_row.observed_at,'recorded_at',p_row.recorded_at,'date',p_row.local_date,'expected',p_row.expected,'counted',p_row.counted,
   'initial_expected',coalesce(root.expected,legacy.expected,p_row.expected),'initial_counted',coalesce(root.counted,legacy.counted,p_row.counted),
   'difference',coalesce(root.counted-root.expected,legacy.counted-legacy.expected,p_row.counted-p_row.expected),
   'original_gap',coalesce(root.counted-root.expected,legacy.counted-legacy.expected,p_row.counted-p_row.expected),
   'current_expected',snap.expected,'remaining',CASE WHEN p_row.result->>'legacy_acknowledgement'='true'
      THEN (p_row.prior_legacy_gaps->>legacy.id::text)::numeric ELSE p_row.counted-snap.expected END,
   'closed',closed.recorded_at IS NOT NULL,'closed_at',closed.recorded_at,'superseded',coalesce(later.kind='observation',false),
   'opening',false,'undone',p_row.undone_at IS NOT NULL)
 FROM (VALUES(1)) seed(i)
 LEFT JOIN public.wallet_observations root ON root.id=p_row.root_id AND root.account_id=p_row.account_id
 LEFT JOIN public.wallet_cash_counts legacy ON legacy.id=p_row.root_id AND legacy.account_id=p_row.account_id
 LEFT JOIN LATERAL (SELECT w.recorded_at FROM public.wallet_observations w WHERE w.root_id=p_row.root_id AND w.account_id=p_row.account_id
   AND w.kind='match' AND w.undone_at IS NULL AND w.recorded_at>=p_row.recorded_at ORDER BY w.recorded_at LIMIT 1) closed ON true
 LEFT JOIN LATERAL (SELECT w.kind,w.expected FROM public.wallet_observations w WHERE w.root_id=p_row.root_id AND w.account_id=p_row.account_id
   AND w.undone_at IS NULL AND w.recorded_at>p_row.recorded_at ORDER BY w.recorded_at LIMIT 1) later ON true
 CROSS JOIN LATERAL (SELECT CASE WHEN p_row.kind='match' OR p_row.undone_at IS NOT NULL THEN p_row.expected
   ELSE coalesce(later.expected,p_live_expected) END AS expected) snap
$$;

CREATE OR REPLACE FUNCTION public.wallet_observation_state(p_account_id uuid,p_check_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE base jsonb; legacy jsonb; selected jsonb; latest jsonb; active jsonb; closed_by public.wallet_observations;
 last_row public.wallet_observations; r public.wallet_observations; live numeric; currency_code text;
BEGIN
 -- The legacy read supplies the canonical posted / paid-draft calculation and authorization.
 base:=public.wallet_count_state(p_account_id);
 live:=(base->>'expected_cash')::numeric;
 SELECT currency INTO currency_code FROM public.accounts WHERE id=p_account_id;
 FOR legacy IN SELECT j FROM jsonb_array_elements(jsonb_build_array(base->'last_count',base->'open_differences'->0)) j LOOP
   IF legacy->>'id' IS NOT NULL THEN
     legacy:=legacy||jsonb_build_object('kind','legacy','root_id',legacy->'id','initial_counted',legacy->'counted',
       'initial_expected',legacy->'expected','current_expected',live,'original_gap',legacy->'difference','currency',currency_code,
       'counted_at',legacy->'at','root_recorded_at',legacy->'recorded_at','root_opening_cash',legacy->'counted',
       'closed',(legacy->>'remaining')::numeric=0,'closed_at',NULL);
     IF latest IS NULL THEN latest:=legacy; END IF;
     IF (legacy->>'remaining')::numeric<>0 AND active IS NULL THEN active:=legacy; END IF;
   END IF;
 END LOOP;
 SELECT * INTO last_row FROM public.wallet_observations WHERE account_id=p_account_id AND undone_at IS NULL ORDER BY recorded_at DESC LIMIT 1;
 IF FOUND THEN
   latest:=public.wallet_observation_summary(last_row,live)||jsonb_build_object('currency',currency_code);
   active:=CASE WHEN last_row.kind='observation' THEN latest END;
 END IF;
 IF p_check_id IS NOT NULL THEN
   SELECT * INTO r FROM public.wallet_observations WHERE account_id=p_account_id AND id=p_check_id;
   IF FOUND THEN
     selected:=public.wallet_observation_summary(r,live)||jsonb_build_object('currency',currency_code,
       'can_undo',coalesce(r.id=last_row.id AND r.actor_id=auth.uid() AND r.undone_at IS NULL,false));
   ELSE
     base:=public.wallet_count_state(p_account_id,p_check_id);
     legacy:=base->'count';
     SELECT * INTO closed_by FROM public.wallet_observations WHERE account_id=p_account_id AND kind='match' AND undone_at IS NULL
       AND prior_legacy_gaps ? p_check_id::text ORDER BY recorded_at LIMIT 1;
     selected:=legacy||jsonb_build_object('kind','legacy','root_id',p_check_id,'initial_counted',legacy->'counted',
        'initial_expected',legacy->'expected','original_gap',legacy->'difference','counted_at',legacy->'at','currency',currency_code,'current_expected',coalesce(closed_by.expected,live),
        'root_recorded_at',legacy->'recorded_at','root_opening_cash',legacy->'counted',
        'closed',closed_by.id IS NOT NULL OR (legacy->>'remaining')::numeric=0,'closed_at',closed_by.recorded_at,
        'remaining',coalesce(closed_by.prior_legacy_gaps->p_check_id::text,legacy->'remaining'));
   END IF;
 END IF;
 RETURN base||jsonb_build_object('observation_version',1,'uses_observations',last_row.id IS NOT NULL,'active_observation',active,'last_count',latest,'count',selected,
   'open_differences',CASE WHEN active IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(active) END);
END $$;

CREATE OR REPLACE FUNCTION public.wallet_save_observation(p_account_id uuid,p_request jsonb,p_undo boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op uuid:=(p_request->>'check_id')::uuid; actor uuid:=auth.uid(); old public.wallet_cash_counts; r public.wallet_observations;
 s jsonb; active jsonb; last_count jsonb; receipt jsonb; prior_gaps jsonb:='{}'; root uuid; d date; action text:=p_request->>'mode';
 posted numeric; expected numeric; counted numeric; stamp timestamptz; observed timestamptz; last_stamp timestamptz;
BEGIN
 IF NOT public.wallet_count_access(p_account_id) THEN RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='PT404'; END IF;
 PERFORM id FROM public.accounts WHERE id=p_account_id FOR UPDATE;
 IF op IS NULL THEN RAISE EXCEPTION 'Missing count ID' USING ERRCODE='PT400'; END IF;
 SELECT * INTO r FROM public.wallet_observations WHERE id=op;
 IF r.id IS NOT NULL AND (r.account_id<>p_account_id OR r.actor_id<>actor) THEN RAISE EXCEPTION 'Count ID unavailable' USING ERRCODE='PT409'; END IF;
 IF r.id IS NULL THEN
   SELECT * INTO old FROM public.wallet_cash_counts WHERE id=op;
   IF FOUND THEN
     IF old.account_id<>p_account_id OR old.actor_id<>actor THEN RAISE EXCEPTION 'Count ID unavailable' USING ERRCODE='PT409'; END IF;
     -- The existing command authenticates the owner, checks the stored payload,
     -- and reverses exactly the original amount only on an explicitly requested Undo.
     RETURN public.wallet_save_count(p_account_id,p_request,p_undo);
   END IF;
 END IF;
 IF p_undo THEN
   IF r.id IS NULL THEN RAISE EXCEPTION 'Count unavailable' USING ERRCODE='PT404'; END IF;
   IF r.undone_at IS NOT NULL THEN RETURN jsonb_build_object('check_id',op,'undone',true,'delta',0,'replay',true); END IF;
   IF EXISTS(SELECT FROM public.wallet_observations n WHERE n.account_id=p_account_id AND n.undone_at IS NULL AND n.recorded_at>r.recorded_at)
     THEN RAISE EXCEPTION 'Undo newer observations first' USING ERRCODE='PT409'; END IF;
   UPDATE public.wallet_observations SET undone_at=clock_timestamp() WHERE id=op;
   SELECT coalesce((SELECT balance FROM public.account_balances WHERE account_id=p_account_id),0) INTO posted;
   INSERT INTO public.account_balance_history(account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,effective_date)
     VALUES(p_account_id,actor,posted,posted,0,'cash_observation_undone','Cash observation undone',r.local_date);
   receipt:=jsonb_build_object('check_id',op,'undone',true,'delta',0);
 ELSIF r.id IS NOT NULL THEN
   IF r.request<>p_request OR r.undone_at IS NOT NULL THEN RAISE EXCEPTION 'Count changed or already undone' USING ERRCODE='PT409'; END IF;
   RETURN r.result||jsonb_build_object('replay',true);
 ELSE
   IF action IS NULL OR action NOT IN ('observe','count','correct','match') THEN RAISE EXCEPTION 'Invalid count action' USING ERRCODE='PT400'; END IF;
   s:=public.wallet_observation_state(p_account_id);
   posted:=(s->>'posted_balance')::numeric; expected:=(s->>'expected_cash')::numeric;
   active:=s->'active_observation'; last_count:=s->'last_count';
   IF p_request->>'seen_revision' IS DISTINCT FROM s->>'wallet_revision'
     OR (p_request->>'seen_posted')::numeric IS DISTINCT FROM round(posted,2)
     OR (p_request->>'seen_expected')::numeric IS DISTINCT FROM expected
     OR (p_request->>'observation_id' IS NOT NULL AND (active->>'id' IS NULL OR
       p_request->>'observation_id' NOT IN (active->>'id',active->>'root_id'))) THEN
     RETURN s||jsonb_build_object('code','changed','error','Wallet changed');
   END IF;
   d:=(p_request->>'local_date')::date;
   SELECT max(w.recorded_at) INTO last_stamp FROM public.wallet_observations w WHERE w.account_id=p_account_id;
   stamp:=greatest(clock_timestamp(),last_stamp+interval '1 microsecond',(last_count->>'recorded_at')::timestamptz+interval '1 microsecond');
   observed:=coalesce((p_request->>'observed_at')::timestamptz,stamp);
   IF observed>stamp+interval '2 minutes' OR d<(last_count->>'date')::date OR observed<(last_count->>'at')::timestamptz THEN
     RAISE EXCEPTION 'Count predates the last check or is in the future' USING ERRCODE='PT409'; END IF;
   counted:=CASE WHEN action='match' THEN coalesce((active->>'counted')::numeric,expected) ELSE (p_request->>'counted')::numeric END;
   IF d IS NULL OR counted IS NULL OR counted::text IN ('NaN','Infinity','-Infinity') OR abs(counted)>1e12 OR counted<>round(counted,2)
     THEN RAISE EXCEPTION 'Invalid cash count' USING ERRCODE='PT400'; END IF;
   root:=coalesce((active->>'root_id')::uuid,op);
   IF action='match' THEN
     IF active->>'id' IS NOT NULL THEN observed:=(active->>'at')::timestamptz; END IF;
     SELECT coalesce(jsonb_object_agg(g->>'id',g->'remaining'),'{}') INTO prior_gaps
       FROM jsonb_array_elements(public.wallet_count_state(p_account_id)->'open_differences') g;
   END IF;
   receipt:=jsonb_build_object('check_id',op,'mode',action,'delta',0,'previous_posted',posted,'posted_balance',posted,
     'expected_before',expected,'counted',counted,'balance_set_at',stamp,'previous_balance_set_at',last_count->'recorded_at',
     'observed_at',observed,'root_id',root,'legacy_acknowledgement',coalesce(action='match' AND active->>'kind'='legacy',false));
   INSERT INTO public.wallet_observations(id,account_id,actor_id,root_id,kind,recorded_at,observed_at,local_date,
     posted,expected,counted,prior_legacy_gaps,request,result)
   VALUES(op,p_account_id,actor,root,CASE WHEN action='match' THEN 'match' ELSE 'observation' END,stamp,observed,d,
     posted,expected,counted,prior_gaps,p_request,receipt);
   INSERT INTO public.account_balance_history(id,account_id,user_id,previous_balance,new_balance,change_amount,change_type,reason,
     is_reconciliation,expected_balance,discrepancy_amount,discrepancy_explanation,effective_date,created_at)
   VALUES(op,p_account_id,actor,posted,posted,0,CASE WHEN action='match' THEN 'cash_matched' ELSE 'cash_observed' END,
     CASE WHEN action='match' THEN 'Matches' ELSE 'Cash counted' END,true,expected,counted-expected,nullif(p_request->>'note',''),d,stamp);
 END IF;
 -- Protect same-value counts on two phones. Cash triggers bump the same version
 -- for actual purchases, paid drafts, transfers and other monetary changes.
 INSERT INTO public.wallet_cash_revisions(account_id,version) VALUES(p_account_id,1)
   ON CONFLICT(account_id) DO UPDATE SET version=public.wallet_cash_revisions.version+1;
 RETURN receipt;
END $$;

-- A physical observation takes over the current workflow. Legacy receipts remain accessible
-- with their original numbers and explicit Undo. From this point real captures use their
-- ordinary posting, dedupe, privacy and payer checks, including backdated entries.
CREATE OR REPLACE FUNCTION public.wallet_record_form_entry(p_id uuid,p_entry jsonb,p_draft boolean,
 p_accepted uuid[] DEFAULT '{}',p_timezone text DEFAULT 'UTC',p_review_today boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE a public.accounts; d date:=(p_entry->>'date')::date; options jsonb; stored public.transactions; preview boolean:=p_entry->>'__review_only'='true';
BEGIN
 IF NOT public.wallet_count_access((p_entry->>'account_id')::uuid) OR auth.uid() IS NULL THEN
   RAISE EXCEPTION 'Wallet unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT a FROM public.accounts WHERE id=(p_entry->>'account_id')::uuid FOR UPDATE;
 IF preview THEN
   SELECT * INTO stored FROM public.transactions WHERE id=p_id;
   IF FOUND THEN
     IF stored.user_id<>auth.uid() THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='42501'; END IF;
     RETURN jsonb_build_object('code','recorded','transaction_id',stored.id,'deleted',stored.deleted_at IS NOT NULL,
       'amount',stored.amount,'date',stored.date,'description',stored.description,'account_id',stored.account_id,
       'currency',(SELECT currency FROM public.accounts WHERE id=stored.account_id));
   END IF;
 END IF;
 IF NOT EXISTS(SELECT FROM public.wallet_expense_operations WHERE id=p_id) AND a.type='expense'
    AND (p_entry->>'amount')::numeric>0 AND p_entry->>'scheduled_date' IS NULL
    AND (NOT p_draft OR p_entry->>'wallet_cash_status'='paid')
    AND NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL)
    AND (p_review_today OR d < (clock_timestamp() AT TIME ZONE p_timezone)::date) THEN
   SELECT coalesce(jsonb_agg(item ORDER BY at DESC),'[]') INTO options FROM (
     SELECT public.wallet_count_summary(c) item,c.at FROM public.wallet_cash_counts c
     WHERE c.account_id=a.id AND c.undone_at IS NULL AND NOT c.opening AND c.counted<c.expected
     AND d BETWEEN c.previous_date AND c.local_date AND NOT (c.id=ANY(coalesce(p_accepted,'{}')))
   ) q WHERE (item->>'remaining')::numeric<0;
   IF jsonb_array_length(options)>0 THEN
     RETURN jsonb_build_object('code','count_overlap','error','This purchase may explain a cash count','counts',options,'can_explain',a.user_id=auth.uid());
   END IF;
 END IF;
 IF preview THEN RETURN jsonb_build_object('code','ready'); END IF;
 IF p_draft THEN RETURN public.wallet_create_draft(p_id,p_entry); END IF;
 RETURN public.wallet_post_expense(p_id,p_entry);
END $$;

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
      if p_action like 'send_%' and NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL) and exists(select 1 from public.account_balances where account_id=a.id and
          balance_set_at is distinct from (p_entry->>'seen_check')::timestamptz) then
        raise exception 'Cash check changed. Review expense.' using errcode='40001';
      end if;
      if p_action in('send_post','convert_post') then
        perform public.wallet_post_expense(p_message,data); r.transaction_id:=p_message; new_status:='posted';
      elsif p_action<>'assign' or not exists(select 1 from public.transactions where user_id=target and account_id=a.id
        and amount=amount_value and not is_draft and deleted_at is null and date between effective-3 and effective+3) then
        if p_action='assign' and NOT EXISTS(SELECT FROM public.wallet_observations w WHERE w.account_id=a.id AND w.undone_at IS NULL) and exists(select 1 from public.wallet_cash_counts c where c.account_id=a.id and c.undone_at is null and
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

REVOKE ALL ON FUNCTION public.wallet_guard_legacy_count(), public.wallet_guard_closed_explanation(), public.wallet_observation_summary(public.wallet_observations,numeric),
 public.wallet_count_summary(public.wallet_cash_counts),public.hub_wallet_command(uuid,uuid,uuid,int,text,jsonb),
 public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean),
 public.wallet_observation_state(uuid,uuid),public.wallet_save_observation(uuid,jsonb,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.wallet_record_form_entry(uuid,jsonb,boolean,uuid[],text,boolean),
 public.wallet_observation_state(uuid,uuid),public.wallet_save_observation(uuid,jsonb,boolean) TO authenticated;
