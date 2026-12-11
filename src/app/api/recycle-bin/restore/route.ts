// src/app/api/recycle-bin/restore/route.ts
import { walletWriteError } from "@/lib/walletWriteError";
import { syncItemToGoogleCalendar } from "@/lib/gcal/sync";
import { getRecycleBinModule } from "@/lib/recycleBin/registry";
import { resolveScope } from "@/lib/recycleBin/scope";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const schema = z.object({
  module: z.string().min(1),
  id: z.string().min(1),
});

export async function POST(req: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const binModule = getRecycleBinModule(parsed.data.module);
  if (!binModule) {
    return NextResponse.json({ error: "Unknown module" }, { status: 400 });
  }

  if (binModule.table === "transactions") {
    const { error } = await supabase.rpc("wallet_change_transaction", {
      p_id: parsed.data.id, p_action: "restore", p_entry: { draft_only: parsed.data.module === "drafts" },
      p_operation_id: req.headers.get("Idempotency-Key") ?? crypto.randomUUID(),
    });
    if (error) return walletWriteError(error);
    return NextResponse.json({ ok: true, id: parsed.data.id });
  }

  const scope = await resolveScope(supabase, user.id, false);

  // Confirm the row is in scope and currently trashed.
  let fetchQuery = supabase
    .from(binModule.table)
    .select(binModule.selectColumns)
    .eq("id", parsed.data.id)
    .not(binModule.deletedAtColumn, "is", null);
  if (binModule.scope === "user") {
    fetchQuery = fetchQuery.in("user_id", scope.userIds);
  } else if (binModule.scope === "household" && scope.householdId) {
    fetchQuery = fetchQuery.eq("household_id", scope.householdId);
  }
  const { data: row, error: fetchErr } = await fetchQuery.maybeSingle();
  if (fetchErr)
    return NextResponse.json({ error: fetchErr.message }, { status: 500 });
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });

  if (binModule.table === "transfers") {
    const deletedAt = (row as unknown as {deleted_at: string}).deleted_at;
    const {error} = await supabase.rpc("wallet_write_transfer", {
      p_operation_id: crypto.randomUUID(), p_transfer_id: parsed.data.id,
      p_action: "restore", p_body: {expected_deleted_at:deletedAt},
    });
    if (error) {
      const status = error.code === "40001" || error.code === "23505" ? 409 : error.code === "P0002" ? 404 : 500;
      return NextResponse.json({error:status===500 ? "Restore failed" : error.message},{status});
    }
    return NextResponse.json({success:true});
  }

  // Compare-and-set: only the call that actually flips deleted_at proceeds to
  // the balance work below. Two concurrent restores (double tap, two phones)
  // would otherwise both re-apply the delta.
  const { data: restored, error: updateErr } = await supabase
    .from(binModule.table)
    .update({ [binModule.deletedAtColumn]: null })
    .eq("id", parsed.data.id)
    .not(binModule.deletedAtColumn, "is", null)
    .select("id");
  if (updateErr) {
    return NextResponse.json({ error: updateErr.message }, { status: 500 });
  }
  if (!restored?.length) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  if (binModule.onRestore) {
    try {
      await binModule.onRestore({
        row: row as never,
        supabase: supabase as never,
        admin: supabaseAdmin() as never,
        userId: user.id,
      });
    } catch (e) {
      console.error("[recycle-bin] onRestore failed", e);
    }
  }

  // A restored item is sync-eligible again — re-push its Google Calendar
  // event. Lives here (not in the registry's onRestore) because the registry
  // is imported by client code and the sync engine must stay server-only.
  if (binModule.table === "items") {
    // DELETE /api/items/[id] switched off every active alert so the cron stops
    // firing for a trashed item; restoring only cleared deleted_at, leaving the
    // item silently mute. Re-arm alerts that never fired, unless the item was
    // finished or archived (those cascades also switch alerts off).
    const { data: item } = await supabase
      .from("items")
      .select("status, archived_at")
      .eq("id", parsed.data.id)
      .maybeSingle();
    if (item && !item.archived_at && item.status !== "completed" && item.status !== "cancelled") {
      await supabase
        .from("item_alerts")
        .update({ active: true })
        .eq("item_id", parsed.data.id)
        .eq("active", false)
        .is("last_fired_at", null);
    }
    await syncItemToGoogleCalendar(supabase, parsed.data.id);
  }

  return NextResponse.json({ ok: true, id: parsed.data.id });
}
