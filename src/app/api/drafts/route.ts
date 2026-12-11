import { supabaseServer } from "@/lib/supabase/server";
import { getAccessibleAccount } from "@/lib/accountAccess";
import { getErrorMessage } from "@/lib/errors";
import { NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";
const draftListFilter = z.object({
  accountId: z.string().uuid().optional(),
  viewer: z.string().uuid().optional(),
});

// GET - Fetch draft transactions for the current user
export async function GET(request: Request) {
  try {
    const supabase = await supabaseServer();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const filter = draftListFilter.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!filter.success) return NextResponse.json({ error: "Invalid draft filter" }, { status: 400 });
    const { accountId, viewer } = filter.data;
    if (viewer && viewer !== user.id) return NextResponse.json({ error: "Session changed" }, { status: 403 });
    if (accountId && !(await getAccessibleAccount(supabase, user.id, accountId))?.canRead) {
      return NextResponse.json({ error: "Account unavailable" }, { status: 404 });
    }
    let query = supabase
      .from("transactions")
      .select(
        `
        id,
        date,
        amount,
        description,
        category_id,
        subcategory_id,
        voice_transcript,
        confidence_score,
        is_private, scheduled_date, wallet_cash_status, is_debt_return,
        inserted_at,
        account_id,
        accounts!transactions_account_id_fkey(name, currency, type),
        category:user_categories!transactions_category_fk(name),
        subcategory:user_categories!transactions_subcategory_fk(name)
      `,
      )
      .eq("user_id", user.id)
      .eq("is_draft", true)
      .is("deleted_at", null)
      .order("inserted_at", { ascending: false });
    if (accountId) query = query.eq("account_id", accountId).is("scheduled_date", null);
    const { data: drafts, error } = await query;
    if (error) throw error;

    return NextResponse.json({ drafts: drafts || [] }, {
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  } catch (error: unknown) {
    console.error("Error fetching drafts:", error);
    return NextResponse.json(
      { error: getErrorMessage(error, "Failed to fetch drafts") },
      { status: 500 },
    );
  }
}

const amount = z
  .union([z.number(), z.string().trim().min(1)])
  .transform(Number)
  .pipe(
    z
      .number()
      .finite()
      .refine((value) => value !== 0),
  );
const newDraft = z.object({
  id: z.string().uuid().optional(),
  account_id: z.string().uuid(),
  amount,
  category_id: z.string().uuid().nullish(),
  subcategory_id: z.string().uuid().nullish(),
  description: z.string().max(10_000).nullish(),
  voice_transcript: z.string().max(10_000).nullish(),
  confidence_score: z.number().finite().nullish(),
  date: z.string().date().nullish(),
  scheduled_date: z.string().date().nullish(),
  wallet_cash_status: z.enum(["paid", "review"]).optional(),
  is_private: z.boolean().optional(),
  trip_id: z.string().uuid().nullish(),
  lbp_change_received: z.number().finite().nullish(),
  form_save: z.boolean().optional(),
  accepted_count_ids: z.array(z.string().uuid()).max(256).optional(),
  entry_timezone: z.string().max(100).optional(),
  review_today: z.boolean().optional(),
});

export async function POST(request: Request) {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = newDraft.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid draft" }, { status: 400 });
  const {
    id,
    form_save,
    accepted_count_ids,
    entry_timezone,
    review_today,
    ...entry
  } = parsed.data;
  const args = { p_id: id ?? crypto.randomUUID(), p_entry: entry };
  const { data: draft, error } = form_save
    ? await supabase.rpc("wallet_record_form_entry", {
        ...args,
        p_draft: true,
        p_accepted: accepted_count_ids ?? [],
        p_timezone: entry_timezone ?? "UTC",
        p_review_today: review_today ?? false,
      })
    : await supabase.rpc("wallet_create_draft", args);
  if (draft?.code === "count_overlap")
    return NextResponse.json(draft, { status: 409 });
  if (error) {
    const status =
      error.code === "42501"
        ? 403
        : (error.code === "23505" || error.code === "PT409")
          ? 409
          : error.code === "22023"
            ? 400
            : 503;
    return NextResponse.json(
      { error: status === 409 ? "Draft changed" : "Draft unavailable" },
      { status },
    );
  }
  return NextResponse.json({ draft }, { status: 201 });
}
