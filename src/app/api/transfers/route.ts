import { writeTransfer, transferSelect } from "./transferWrite";
import {
  formatWalletTransfer,
  type TransferRow,
  type TransferAccountJoin,
} from "@/lib/walletEvents";
import { getActiveHouseholdPartnerId } from "@/lib/accountAccess";
import { supabaseServer } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const createTransferSchema = z.object({
  // Client-generated id = idempotency key. A retry after a lost response sends
  // the same id and gets the row that already committed, never a second one.
  id: z.string().uuid().optional(),
  actor_id: z.string().uuid().optional(),
  from_account_id: z.string().uuid(),
  to_account_id: z.string().uuid(),
  amount: z.coerce.number().positive(),
  description: z.string().max(500).optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  transfer_type: z.enum(["self", "household"]).optional(),
  return_of: z.string().uuid().optional(),
  recipient_user_id: z.string().uuid().optional(),
  fee_amount: z.coerce.number().min(0).optional(),
  returned_amount: z.coerce.number().min(0).optional(),
  // Cross-currency conversion transfers only (transfer_type: "self").
  // to_amount = what the destination account actually received, in its own
  // currency, after the owner's optional rounding override.
  to_amount: z.coerce.number().positive().optional(),
});

export async function GET(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const start = searchParams.get("start");
    const end = searchParams.get("end");
    const limit = parseInt(searchParams.get("limit") || "100");

    const partnerId = await getActiveHouseholdPartnerId(supabase, user.id);
    const allowedUserIds = partnerId ? [user.id, partnerId] : [user.id];

    let ownerQuery = supabase
      .from("transfers")
      .select(transferSelect)
      .in("user_id", allowedUserIds)
      .is("deleted_at", null)
      .order("date", { ascending: false })
      .limit(limit);

    let recipientQuery = supabase
      .from("transfers")
      .select(transferSelect)
      .eq("recipient_user_id", user.id)
      .not("user_id", "in", `(${allowedUserIds.join(",")})`)
      .is("deleted_at", null)
      .order("date", { ascending: false })
      .limit(limit);

    if (start) {
      ownerQuery = ownerQuery.gte("date", start);
      recipientQuery = recipientQuery.gte("date", start);
    }
    if (end) {
      ownerQuery = ownerQuery.lte("date", end);
      recipientQuery = recipientQuery.lte("date", end);
    }

    const [
      { data: ownerTransfers, error },
      { data: recipientTransfers, error: recipientError },
    ] = await Promise.all([ownerQuery, recipientQuery]);

    if (error || recipientError) {
      return NextResponse.json(
        { error: "Failed to fetch transfers" },
        { status: 500 },
      );
    }

    const uniqueMap = new Map<string, TransferRow>();
    [...(ownerTransfers || []), ...(recipientTransfers || [])].forEach((t) =>
      uniqueMap.set(t.id, t as unknown as TransferRow),
    );

    const canSeeAccount = (
      join: TransferAccountJoin | TransferAccountJoin[] | null,
    ) => {
      const account = Array.isArray(join) ? join[0] : join;
      return (
        account?.user_id === user.id ||
        (partnerId &&
          account?.user_id === partnerId &&
          account.is_public === true)
      );
    };

    const visibleTransfers = Array.from(uniqueMap.values())
      .filter(
        (t) =>
          t.user_id === user.id ||
          t.recipient_user_id === user.id ||
          canSeeAccount(t.from_account) ||
          canSeeAccount(t.to_account),
      )
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

    return NextResponse.json(
      visibleTransfers.map((transfer) =>
        formatWalletTransfer(transfer, user.id),
      ),
      { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to fetch transfers" },
      { status: 500 },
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

  const parsed = createTransferSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success)
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  const { id = crypto.randomUUID(), actor_id, ...payload } = parsed.data;
  if (actor_id && actor_id !== user.id)
    return NextResponse.json(
      { error: "Sign in to the original Wallet" },
      { status: 403 },
    );
  return writeTransfer(supabase, user.id, id, id, "create", payload);
}
