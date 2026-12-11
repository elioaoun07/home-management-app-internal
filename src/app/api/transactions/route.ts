import { walletExpenseEdit } from "@/lib/walletExpenseInput";
import { walletWriteError } from "@/lib/walletWriteError";
import { supabaseServer } from "@/lib/supabase/server";
import { getErrorMessage } from "@/lib/errors";
import { WalletCountChoice } from "@/lib/walletCountChoice";
import { SupabaseTransactionService } from "@/services/transaction.service";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const createInput = z.object({
  id: z.string().uuid().optional(), actor_id: z.string().uuid().optional(),
  account_id: z.string().uuid(), category_id: z.string().uuid(),
  subcategory_id: z.string().uuid().nullish(),
  amount: z.coerce.number().finite().refine(n => n !== 0),
  date: z.string().date().optional(), description: z.string().nullish(),
  is_private: z.boolean().optional(), split_requested: z.boolean().optional(),
  total_bill_amount: z.number().finite().nullish(), lbp_change_received: z.number().finite().nullish(),
  trip_id: z.string().uuid().nullish(),
  accepted_count_ids: z.array(z.string().uuid()).max(256).optional(), entry_timezone: z.string().max(100).optional(), review_today: z.boolean().optional(),
});

export const dynamic = "force-dynamic";
const readHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: readHeaders },
    );
  }

  try {
    const { searchParams } = new URL(req.url);
    const start = searchParams.get("start") || undefined;
    const end = searchParams.get("end") || undefined;
    const limit = parseInt(searchParams.get("limit") || "10000");

    const service = new SupabaseTransactionService(supabase);
    const transactions = await service.getTransactions(user.id, {
      start,
      end,
      limit,
    });

    return NextResponse.json(transactions, { headers: readHeaders });
  } catch (error) {
    console.error("Failed to fetch transactions:", error);
    return NextResponse.json(
      { error: "Failed to fetch transactions" },
      { status: 500, headers: readHeaders },
    );
  }
}

export async function POST(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const parsed = createInput.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid expense" }, { status: 400 });
    if (parsed.data.actor_id && parsed.data.actor_id !== user.id) {
      return NextResponse.json({ error: "Sign in to the original Wallet" }, { status: 403 });
    }
    const body = { ...parsed.data, subcategory_id: parsed.data.subcategory_id ?? undefined,
      description: parsed.data.description ?? undefined, total_bill_amount: parsed.data.total_bill_amount ?? undefined };
    const service = new SupabaseTransactionService(supabase);
    const transaction = await service.createTransaction(user.id, body);

    return NextResponse.json(transaction, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err: unknown) {
    if (err instanceof WalletCountChoice) return NextResponse.json({error: err.message, code: "count_overlap", counts: err.counts, can_explain:err.canExplain}, {status: 409});
    console.error("Failed to create transaction:", err);
    const message = getErrorMessage(err, "Failed to create transaction");
    const code = (err as { code?: string })?.code;
    const status = code === "23505" || code === "PT409" ? 409 : code === "42501" ? 404 :
      code === "22023" || message.includes("required") || message.includes("Invalid") ? 400 : 503;
    return NextResponse.json({ error: status === 503 ? "Expense save unconfirmed" : message }, { status });
  }
}

export async function PATCH(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = walletExpenseEdit.extend({id:z.string().uuid()}).safeParse(await req.json().catch(() => null));
    if (!body.success) return NextResponse.json({error:"Invalid expense edit"},{status:400});
    const service = new SupabaseTransactionService(supabase);
    const transaction = await service.updateTransaction(user.id, body.data);

    return NextResponse.json(transaction, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e: unknown) {
    const failure = e as { code?:string; message:string };
    if (failure.code) return walletWriteError({code:failure.code, message:failure.message});
    console.error("Failed to update transaction:", e);
    const message = getErrorMessage(e, "Failed to update transaction");
    const status =
      message.includes("required") || message.includes("Invalid") ? 400 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
