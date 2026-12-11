import { supabaseServer } from "@/lib/supabase/server";
import { NextResponse } from "next/server";
import { z } from "zod";

const money = z.number().finite().min(-1e12).max(1e12).multipleOf(0.01);
const localDate = z.string().date();

export const saveCheckInput = z
  .object({
    check_id: z.string().uuid(),
    mode: z.enum(["observe", "match", "correct", "count"]),
    observation_id: z.string().uuid().optional(),
    counted: money.optional(),
    seen_posted: money,
    seen_expected: money,
    seen_revision: z.string().regex(/^\d+$/).optional(),
    note: z.string().trim().max(200).optional(),
    local_date: localDate,
    observed_at: z.string().datetime().optional(),
  })
  .refine((v) => v.mode === "match" || v.counted !== undefined, {
    message: "Enter the counted amount",
  });

export const undoCheckInput = z.object({ check_id: z.string().uuid() });
const explanation = z.object({
  operation_id: z.string().uuid(),
  before_count: z.literal(true),
  allow_partial: z.boolean().optional(),
});

export const explainInput = z.discriminatedUnion("kind", [
  explanation.extend({
    kind: z.literal("new_expense"),
    date: localDate,
    amount: money.positive(),
    category_id: z.string().uuid().optional(),
    description: z.string().trim().min(1).max(500),
    subcategory_id: z.string().uuid().nullish(),
    is_private: z.boolean().optional(),
    trip_id: z.string().uuid().nullish(),
    lbp_change_received: z.number().finite().nullish(),
    split_requested: z.boolean().optional(),
    total_bill_amount: z.number().finite().nullish(),
  }),
  explanation.extend({
    kind: z.literal("existing_expense"),
    source_id: z.string().uuid(),
  }),
  explanation.extend({
    kind: z.literal("transfer"),
    source_id: z.string().uuid(),
  }),
]);

export const undoExplanationInput = z.object({
  operation_id: z.string().uuid(),
});

const noStore = { "Cache-Control": "private, no-store" };

export async function walletCountRoute(
  req: Request,
  ids: { id: string; checkId?: string },
  command: "state" | "check" | "undoCheck" | "explain" | "undoExplain",
) {
  const db = await supabaseServer();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const params = z
    .object({ id: z.string().uuid(), checkId: z.string().uuid().optional() })
    .safeParse(ids);
  if (!params.success)
    return NextResponse.json(
      { error: "Invalid Wallet or count" },
      { status: 400 },
    );

  const args: Record<string, unknown> = { p_account_id: ids.id };
  if (ids.checkId) args.p_check_id = ids.checkId;
  const isCheck = command === "check" || command === "undoCheck";
  const rpc =
    command === "state"
      ? "wallet_observation_state"
      : isCheck
        ? "wallet_save_observation"
        : "wallet_explain_count";
  if (command !== "state") {
    const schema = {
      check: saveCheckInput,
      undoCheck: undoCheckInput,
      explain: explainInput,
      undoExplain: undoExplanationInput,
    }[command];
    const body = schema.safeParse(await req.json().catch(() => null));
    if (!body.success)
      return NextResponse.json(
        { error: body.error.flatten() },
        { status: 400 },
      );
    args.p_request = body.data;
    args.p_undo = command === "undoCheck" || command === "undoExplain";
  }
  // Only a historical monetary correction can take the legacy compensation
  // path. The versioned read also fails closed before this migration is live.
  const legacyCommand = command === "explain" || command === "undoExplain";
  const detail = legacyCommand
    ? await db.rpc("wallet_observation_state", {
        p_account_id: ids.id,
        p_check_id: ids.checkId,
      })
    : undefined;
  const priorExplanation = detail?.data?.links?.some(
    (link: { operation_id: string }) =>
      link.operation_id ===
      (args.p_request as { operation_id?: string }).operation_id,
  );
  if (
    detail &&
    !detail.error &&
    (detail.data?.count?.kind !== "legacy" ||
      (command === "explain" &&
        !priorExplanation &&
        (detail.data.count.closed || detail.data.count.undone)))
  ) {
    return NextResponse.json(
      { error: "Legacy correction unavailable" },
      { status: 409, headers: noStore },
    );
  }
  const { data, error } = detail?.error ? detail : await db.rpc(rpc, args);
  if (error) {
    const statusByCode: Record<string, number> = {
      PT400: 400,
      "22023": 400,
      "22007": 400,
      PT404: 404,
      P0002: 404,
      "42501": 403,
      PT409: 409,
      "23505": 409,
      "40P01": 503,
      "40001": 503,
      PGRST202: 503,
    };
    const status = statusByCode[error.code] ?? 500;
    const message =
      error.code === "PGRST202"
        ? "Wallet update required"
        : error.code.startsWith("PT")
          ? error.message
          : status === 409
            ? "Receipt changed"
            : status === 403 || status === 404
              ? "Wallet unavailable"
              : "Wallet request failed";
    return NextResponse.json({ error: message }, { status, headers: noStore });
  }
  return NextResponse.json(data, {
    status: data?.code === "changed" ? 409 : 200,
    headers: noStore,
  });
}
