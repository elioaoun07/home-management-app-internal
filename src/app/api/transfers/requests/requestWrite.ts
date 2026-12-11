import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { transferRequestSetup } from "@/lib/transferRequestSetup";
import { formatWalletTransfer, type TransferRow } from "@/lib/walletEvents";

export type TransferRequestAction =
  | "create"
  | "cancel"
  | "decline"
  | "approve"
  | "reopen";

export interface TransferRequestRow {
  id: string;
  requester_user_id: string;
  payer_user_id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number | string;
  currency: string;
  description: string;
  status: "pending" | "approved" | "declined" | "cancelled";
  transfer_id: string | null;
  answered_at: string | null;
  created_at: string;
}

export const requestColumns =
  "id,requester_user_id,payer_user_id,from_account_id,to_account_id,amount,currency,description,status,transfer_id,answered_at,created_at";

/** The shape both phones read: amounts as numbers, the viewer's side named. */
export function formatTransferRequest(row: TransferRequestRow, viewerId: string) {
  return {
    id: row.id,
    requester_user_id: row.requester_user_id,
    payer_user_id: row.payer_user_id,
    from_account_id: row.from_account_id,
    to_account_id: row.to_account_id,
    amount: Number(row.amount),
    currency: row.currency,
    description: row.description ?? "",
    status: row.status,
    transfer_id: row.transfer_id,
    // Passed back verbatim as expected_answered_at by Undo: never re-format it.
    answered_at: row.answered_at,
    created_at: row.created_at,
    direction:
      row.requester_user_id === viewerId
        ? ("outgoing" as const)
        : ("incoming" as const),
  };
}

const STATUS_BY_CODE: Record<string, number> = {
  P0002: 404,
  "23505": 409,
  "40001": 409,
  "22023": 400,
  "22007": 400,
  "22008": 400,
  "22P02": 400,
  "42501": 403,
};

/** PostgREST reports missing schema-cache objects separately from denied access. */
export function requestSetupResponse(error: { code: string; message: string }) {
  const missingTable = ["PGRST205", "42P01"].includes(error.code) && /\btransfer_requests\b/i.test(error.message);
  const missingCommand = ["PGRST202", "42883"].includes(error.code) && /\bwallet_transfer_request\b/i.test(error.message);
  if (missingTable || missingCommand) {
    return NextResponse.json(transferRequestSetup, {
      status: 503,
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie" },
    });
  }
}

/** One call into wallet_transfer_request(); the database owns every rule. */
export async function writeTransferRequest(
  supabase: SupabaseClient,
  viewerId: string,
  requestId: string,
  action: TransferRequestAction,
  body: Record<string, unknown>,
) {
  const { data, error } = await supabase.rpc("wallet_transfer_request", {
    p_request_id: requestId,
    p_action: action,
    p_body: body,
  });
  if (error) {
    const unavailable = requestSetupResponse(error);
    if (unavailable) return { response: unavailable };
    const status = STATUS_BY_CODE[error.code] ?? 500;
    if (status === 500) console.error("wallet_transfer_request failed", error);
    return {
      response: NextResponse.json(
        {
          error:
            status === 500 ? "Request could not be completed" : error.message,
        },
        { status },
      ),
    };
  }
  const result = data as {
    request: TransferRequestRow;
    transfer: TransferRow | null;
  };
  return {
    request: result.request,
    response: NextResponse.json(
      {
        request: formatTransferRequest(result.request, viewerId),
        transfer: result.transfer
          ? formatWalletTransfer(result.transfer, viewerId)
          : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    ),
  };
}

/** How long the requester keeps seeing a decline. */
export const DECLINED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;

/** Open requests between the viewer and the active partner, plus the viewer's recent declines. */
export function visibleRequests(
  rows: TransferRequestRow[],
  viewerId: string,
  partnerId: string,
  now = Date.now(),
) {
  return rows.filter((row) => {
    const parties = [row.requester_user_id, row.payer_user_id];
    if (!parties.includes(viewerId) || !parties.includes(partnerId))
      return false;
    if (row.status === "pending") return true;
    return (
      row.status === "declined" &&
      row.requester_user_id === viewerId &&
      !!row.answered_at &&
      now - new Date(row.answered_at).getTime() <= DECLINED_VISIBLE_MS
    );
  });
}
