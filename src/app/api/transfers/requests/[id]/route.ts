import { writeTransferRequest } from "../requestWrite";
import { supabaseServer } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const answerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("cancel"), actor_id: uuid.optional() }),
  z.object({ action: z.literal("decline"), actor_id: uuid.optional() }),
  z.object({
    action: z.literal("approve"),
    actor_id: uuid.optional(),
    // Becomes the transfer's id: a retry of this approval replays, a second one is refused.
    operation_id: uuid,
    from_account_id: uuid.optional(),
    to_account_id: uuid.optional(),
    date: z.string().date().optional(),
  }),
  z.object({
    action: z.literal("reopen"),
    actor_id: uuid.optional(),
    expected_answered_at: z.string().datetime({ offset: true }),
    operation_id: uuid.optional(),
  }),
]);

// POST /api/transfers/requests/[id] — answer a request, or Undo the last answer.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  if (!uuid.safeParse(id).success) {
    return NextResponse.json({ error: "Request not found" }, { status: 404 });
  }
  const parsed = answerSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { action, actor_id, ...body } = parsed.data;
  if (actor_id && actor_id !== user.id) {
    return NextResponse.json(
      { error: "Sign in to the original Wallet" },
      { status: 403 },
    );
  }

  return (await writeTransferRequest(supabase, user.id, id, action, body))
    .response;
}
