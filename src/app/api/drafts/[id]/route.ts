import { createHash } from "node:crypto";
import { walletWriteError } from "@/lib/walletWriteError";
import { supabaseServer } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const confirm = z.object({
  operation_id: z.string().uuid().optional(),
  amount: z.union([z.number(), z.string().trim().min(1)]).transform(Number).pipe(z.number().finite().refine(n => n !== 0)),
  account_id: z.string().uuid(),
  category_id: z.string().uuid(),
  subcategory_id: z.union([z.string().uuid(), z.literal("")]).nullish(),
  date: z.string().date(),
  description: z.string().optional(),
});
const undo = z.object({ undo: z.literal(true), operation_id: z.string().uuid() });

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const body = z.union([undo, confirm]).safeParse(await request.json().catch(() => null));
  if (!body.success || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid confirmation" }, { status: 400 });
  }
  const { operation_id, ...entry } = body.data;
  // Older clients identify only the draft. Its create command already owns id.
  const hash = createHash("sha256").update("draft-confirm:" + user.id + ":" + id).digest("hex");
  const ticket = operation_id ?? [hash.slice(0,8),hash.slice(8,12),"4"+hash.slice(13,16),"8"+hash.slice(17,20),hash.slice(20,32)].join("-");
  const { data, error } = await supabase.rpc("wallet_confirm_draft", {
    p_id: id, p_operation_id: ticket, p_entry: entry, p_undo: "undo" in entry,
  });
  if (error) {
    const status = error.code === "23505" ? 409 : ["42501", "P0002"].includes(error.code) ? 404 : error.code === "22023" ? 400 : 503;
    return NextResponse.json({ error: status === 503 ? "Confirmation unavailable" : error.message }, { status });
  }
  return NextResponse.json({ transaction: data, operation_id: ticket });
}

// DELETE - Delete a draft transaction
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  const { error } = await supabase.rpc("wallet_change_transaction", {
    p_id: id, p_action: "delete", p_entry: { draft_only: true },
    p_operation_id: request.headers.get("Idempotency-Key") ?? crypto.randomUUID(),
  });
  if (error) return walletWriteError(error);
  return NextResponse.json({ success: true });
}
