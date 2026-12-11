import { getAccessibleAccount, getActiveHouseholdPartnerId } from "@/lib/accountAccess";
import { walletExpenseEdit } from "@/lib/walletExpenseInput";
import { walletWriteError } from "@/lib/walletWriteError";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";
import { canAccessTrip } from "@/lib/tripAccess";
import { canRemoveSplit } from "@/lib/utils/splitBill";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const splitUpdateSchema = z.object({
  split_requested: z.boolean(),
  // Undo may restore only the same, still-active household partner.
  collaborator_id: z.string().uuid().optional(),
}).strict();

type SplitUpdate = z.infer<typeof splitUpdateSchema>;

async function updateSplit(
  supabase: Awaited<ReturnType<typeof supabaseServer>>,
  userId: string,
  id: string,
  input: SplitUpdate,
) {
  const { data: transaction, error: readError } = await supabase
    .from("transactions").select("*")
    .eq("id", id).eq("user_id", userId).is("deleted_at", null).maybeSingle();
  if (readError) return NextResponse.json({ error: "Failed to read transaction" }, { status: 500 });
  if (!transaction) return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
  if (transaction.split_completed_at || transaction.is_draft) {
    return NextResponse.json({ error: "Split cannot be changed" }, { status: 409 });
  }
  if (!input.split_requested && transaction.split_requested && !canRemoveSplit(transaction)) {
    return NextResponse.json({ error: "Split cannot be removed" }, { status: 409 });
  }

  let collaboratorId = transaction.collaborator_id as string | null;
  if (!input.split_requested && !collaboratorId && input.collaborator_id) {
    // A retry after the row saved but notification dismissal failed still has
    // the original recipient. Authorize it again rather than accepting a UUID.
    const partnerId = await getActiveHouseholdPartnerId(supabase, userId);
    if (input.collaborator_id !== partnerId) {
      return NextResponse.json({ error: "Split partner changed" }, { status: 409 });
    }
    collaboratorId = partnerId;
  }
  if (input.split_requested) {
    const partnerId = await getActiveHouseholdPartnerId(supabase, userId);
    if (!partnerId || (input.collaborator_id && input.collaborator_id !== partnerId) ||
      (transaction.split_requested && collaboratorId !== partnerId)) {
      return NextResponse.json({ error: "Split requires the active household partner" }, { status: 409 });
    }
    collaboratorId = partnerId;
  }

  // Split metadata only: never enter the amount/account balance update path.
  // The predicate is checked again by the DB after a concurrent completion.
  const update = supabase.from("transactions")
    .update({
      split_requested: input.split_requested,
      collaborator_id: input.split_requested ? collaboratorId : null,
      collaborator_amount: null,
      collaborator_description: null,
      collaborator_account_id: null,
    })
    .eq("id", id).eq("user_id", userId).is("deleted_at", null)
    .is("split_completed_at", null);
  const { data: updated, error } = await (transaction.split_requested == null
    ? update.is("split_requested", null)
    : update.eq("split_requested", transaction.split_requested))
    .select().maybeSingle();
  if (error) return NextResponse.json({ error: "Failed to update split" }, { status: error.code === "23505" ? 409 : 500 });
  if (!updated) return NextResponse.json({ error: "Split changed; reopen the transaction" }, { status: 409 });

  // The recipient owns these notifications. Narrow admin authority to the
  // authenticated owner's transaction and its verified collaborator only.
  if (collaboratorId) {
    const admin = supabaseAdmin();
    let notificationError;
    if (!input.split_requested) {
      ({ error: notificationError } = await admin.from("notifications")
        .update({ is_dismissed: true, action_taken: true })
        .eq("transaction_id", id).eq("user_id", collaboratorId)
        .eq("notification_type", "transaction_pending"));
    } else {
      // Reuse an old request (including its full-bill hint) for retries/Undo.
      const { data: existing, error: lookupError } = await admin.from("notifications")
        .select("id").eq("transaction_id", id).eq("user_id", collaboratorId)
        .eq("notification_type", "transaction_pending")
        .order("created_at", { ascending: false }).limit(1).maybeSingle();
      notificationError = lookupError;
      if (!lookupError && existing) {
        ({ error: notificationError } = await admin.from("notifications")
          .update({ is_dismissed: false, action_taken: false, is_read: false })
          .eq("id", existing.id).eq("user_id", collaboratorId).eq("transaction_id", id));
      } else if (!lookupError) {
        ({ error: notificationError } = await admin.from("notifications").insert({
          user_id: collaboratorId,
          title: "Split Bill Request",
          message: "Add your portion",
          icon: "split",
          notification_type: "transaction_pending",
          severity: "action",
          source: "transaction",
          priority: "high",
          action_type: "log_transaction",
          transaction_id: id,
          action_data: {
            transaction_id: id,
            owner_amount: updated.amount,
            owner_description: updated.description,
          },
        }));
      }
    }
    if (notificationError) {
      return NextResponse.json({ error: "Split saved; notification update failed", transaction: updated }, { status: 502 });
    }
  }
  return NextResponse.json({ ...updated, is_owner: true });
}

// GET - Fetch a single transaction by ID
export async function GET(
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

  try {
    const { id } = await params;

    if (new URL(req.url).searchParams.get("receipts") === "wallet") {
      if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid receipt" }, { status: 400 });
      const { data, error } = await supabase.rpc("wallet_expense_links", { p_transaction: id });
      const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
      if (error) return NextResponse.json({ error: "Receipts unavailable" }, { status: 503, headers });
      return NextResponse.json(data, { headers });
    }

    // Fetch the transaction - either owned by user or shared via household
    const { data: transaction, error } = await supabase
      .from("transactions")
      .select(
        `
        *,
        category:user_categories!transactions_category_fk(id, name, color),
        subcategory:user_categories!transactions_subcategory_fk(id, name, color),
        account:accounts!transactions_account_id_fkey(id, name, user_id, is_public)
      `,
      )
      .eq("id", id)
      .single();

    if (error || !transaction) {
      return NextResponse.json(
        { error: "Transaction not found" },
        { status: 404 },
      );
    }

    // Check if user has access (owner or via a public household account)
    const isOwner = transaction.user_id === user.id;

    if (!isOwner) {
      const accountAccess = await getAccessibleAccount(
        supabase,
        user.id,
        transaction.account_id,
      );
      if (!accountAccess || transaction.is_private === true) {
        return NextResponse.json(
          { error: "Transaction not found" },
          { status: 404 },
        );
      }
    }

    // Format response
    return NextResponse.json({
      transaction: {
        id: transaction.id,
        date: transaction.date,
        amount: transaction.amount,
        description: transaction.description,
        account_id: transaction.account_id,
        account_name: transaction.account?.name || null,
        category: transaction.category?.name || null,
        category_id: transaction.category_id,
        category_color: transaction.category?.color ?? null,
        subcategory: transaction.subcategory?.name || null,
        subcategory_id: transaction.subcategory_id,
        subcategory_color: transaction.subcategory?.color ?? null,
        exchange_rate: transaction.exchange_rate ?? null,
        receipt_url: transaction.receipt_url ?? null,
        inserted_at: transaction.inserted_at,
        user_id: transaction.user_id,
        is_private: transaction.is_private,
        is_owner: isOwner,
        split_requested: transaction.split_requested,
        split_completed_at: transaction.split_completed_at,
        collaborator_id: transaction.collaborator_id,
        trip_id: transaction.trip_id ?? null,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function PATCH(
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

  try {
    const { id } = await params;
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({error:"Invalid expense edit"},{status:400});

    if (Object.prototype.hasOwnProperty.call(body, "split_requested")) {
      const parsed = splitUpdateSchema.safeParse(body);
      if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
      return await updateSplit(supabase, user.id, id, parsed.data);
    }

    const parsed = walletExpenseEdit.safeParse(body);
    if (!parsed.success) return NextResponse.json({ error:"Invalid expense edit" }, {status:400});
    const updateData = parsed.data;
    if (updateData.trip_id && !await canAccessTrip(supabase,user.id,updateData.trip_id)) {
      return NextResponse.json({ error:"Invalid trip_id" }, {status:400});
    }
    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { error: "No fields to update" },
        { status: 400 },
      );
    }

    const operationId = req.headers.get("Idempotency-Key") ?? crypto.randomUUID();
    const undoOf = req.headers.get("Wallet-Undo-Of");
    const { data: updated, error } = await supabase.rpc("wallet_change_transaction", {
      p_id: id, p_action: "edit", p_entry: { ...updateData, ...(undoOf && {undo_of:undoOf}) },
      p_operation_id: operationId,
    });
    if (error) return walletWriteError(error);

    // Fetch category and subcategory names for complete response
    let categoryName: string | null = null;
    let categoryColor: string | null = null;
    let subcategoryName: string | null = null;
    let subcategoryColor: string | null = null;
    let accountName: string | null = null;

    if (updated.category_id) {
      const { data: categoryData } = await supabase
        .from("user_categories")
        .select("name, color")
        .eq("id", updated.category_id)
        .single();
      if (categoryData) {
        categoryName = categoryData.name;
        categoryColor = categoryData.color;
      }
    }

    if (updated.subcategory_id) {
      const { data: subcategoryData } = await supabase
        .from("user_categories")
        .select("name, color")
        .eq("id", updated.subcategory_id)
        .single();
      if (subcategoryData) {
        subcategoryName = subcategoryData.name;
        subcategoryColor = subcategoryData.color;
      }
    }

    if (updated.account_id) {
      const { data: accountData } = await supabase
        .from("accounts")
        .select("name")
        .eq("id", updated.account_id)
        .single();
      if (accountData) {
        accountName = accountData.name;
      }
    }

    // Return complete transaction object (icon derived from category name via getCategoryIcon)
    return NextResponse.json({
      ...updated, operation_id: operationId,
      category: categoryName,
      subcategory: subcategoryName,
      account_name: accountName,
      category_color: categoryColor || "#38bdf8",
      subcategory_color: subcategoryColor || "#38bdf8",
      is_owner: true,
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { id } = await params;

    const { error } = await supabase.rpc("wallet_change_transaction", {
      p_id: id, p_action: "delete", p_entry: {},
      p_operation_id: _req.headers.get("Idempotency-Key") ?? crypto.randomUUID(),
    });
    if (error) return walletWriteError(error);
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: "Could not delete entry" }, { status: 500 });
  }
}
