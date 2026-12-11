import {
  formatTransferRequest,
  DECLINED_VISIBLE_MS,
  requestColumns,
  requestSetupResponse,
  visibleRequests,
  writeTransferRequest,
  type TransferRequestRow,
} from "./requestWrite";
import { getActiveHouseholdPartnerId } from "@/lib/accountAccess";
import { sendPushToUser } from "@/lib/pushSender";
import { supabaseServer } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const createRequestSchema = z.object({
  // Client-generated idempotency key: a retry returns the request that committed.
  id: z.string().uuid(),
  actor_id: z.string().uuid().optional(),
  from_account_id: z.string().uuid(),
  to_account_id: z.string().uuid(),
  amount: z.coerce.number().positive().finite(),
  description: z.string().trim().max(500).optional(),
});

export async function GET() {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const partnerId = await getActiveHouseholdPartnerId(supabase, user.id);
  if (!partnerId) return NextResponse.json([]);

  const since = new Date(Date.now() - DECLINED_VISIBLE_MS).toISOString();
  // RLS limits rows to the two parties; visibleRequests() narrows to this partner.
  const { data, error } = await supabase
    .from("transfer_requests")
    .select(requestColumns)
    .in("status", ["pending", "declined"])
    .or(`status.eq.pending,answered_at.gte.${since}`)
    .order("created_at", { ascending: true })
    .limit(50);
  if (error) {
    const unavailable = requestSetupResponse(error);
    if (unavailable) return unavailable;
    console.error("transfer requests GET failed", error);
    return NextResponse.json(
      { error: "Failed to fetch requests" },
      { status: 500 },
    );
  }

  return NextResponse.json(
    visibleRequests(
      (data ?? []) as unknown as TransferRequestRow[],
      user.id,
      partnerId,
    ).map((row) => formatTransferRequest(row, user.id)),
    { headers: { "Cache-Control": "private, no-store", Vary: "Cookie" } },
  );
}

export async function POST(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = createRequestSchema.safeParse(
    await req.json().catch(() => null),
  );
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { id, actor_id, ...body } = parsed.data;
  if (actor_id && actor_id !== user.id) {
    return NextResponse.json(
      { error: "Sign in to the original Wallet" },
      { status: 403 },
    );
  }

  const result = await writeTransferRequest(
    supabase,
    user.id,
    id,
    "create",
    body,
  );
  const request = result.request;
  if (request?.status === "pending") {
    // Best effort, after the answer. The tag collapses a retry's second push on the device.
    after(async () => {
      try {
        const { data: profile } = await supabase
          .from("profiles")
          .select("full_name")
          .eq("id", user.id)
          .maybeSingle();
        const name =
          profile?.full_name || user.email?.split("@")[0] || "Partner";
        await sendPushToUser(
          supabase,
          request.payer_user_id,
          JSON.stringify({
            title: "Money request",
            body: `${name} · ${Number(request.amount).toFixed(2)} ${request.currency}`,
            icon: "/appicon-192.png",
            badge: "/appicon-192.png",
            tag: `transfer-request-${request.id}`,
            data: {
              type: "transfer_request",
              request_id: request.id,
              url: "/expense",
            },
          }),
        );
      } catch (error) {
        console.error("transfer request push failed", error);
      }
    });
  }
  return result.response;
}
