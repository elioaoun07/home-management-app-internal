import { supabaseServer } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { z } from "zod";

const original = z.object({
  actor_id: z.string().uuid(),
  id: z.string().uuid(),
  account_id: z.string().uuid(),
  amount: z.union([z.number(), z.string().trim().min(1)]).pipe(
    z.coerce
      .number<string | number>()
      .finite()
      .refine((n) => n !== 0),
  ),
  date: z.string().date(),
  entry_timezone: z.string().max(100).optional(),
});
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function POST(req: Request) {
  const db = await supabaseServer();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers },
    );
  const body = original.safeParse(await req.json().catch(() => null));
  if (!body.success)
    return NextResponse.json(
      { error: "Invalid request" },
      { status: 400, headers },
    );
  const entry = body.data;
  if (entry.actor_id !== user.id)
    return NextResponse.json(
      { error: "Wrong Wallet" },
      { status: 403, headers },
    );
  const { data, error } = await db.rpc("wallet_review_form_entry", {
    p_id: entry.id,
    p_entry: entry,
    p_timezone: entry.entry_timezone ?? "UTC",
  });
  if (error)
    return NextResponse.json(
      { error: "Receipt unavailable" },
      { status: error.code === "42501" ? 403 : 503, headers },
    );
  return NextResponse.json(data, { headers });
}
