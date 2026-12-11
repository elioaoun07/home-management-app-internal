import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { formatWalletTransfer, type TransferRow } from "@/lib/walletEvents";

export const transferSelect = `
  id,user_id,from_account_id,to_account_id,amount,to_amount,exchange_rate,description,date,
  transfer_type,recipient_user_id,fee_amount,returned_amount,household_link_id,return_of,last_operation_id,
  created_at,updated_at,
  from_account:accounts!transfers_from_account_id_fkey(id,name,type,user_id,is_public,currency),
  to_account:accounts!transfers_to_account_id_fkey(id,name,type,user_id,is_public,currency)
`;

export async function writeTransfer(
  supabase: SupabaseClient,
  viewerId: string,
  transferId: string,
  operationId: string,
  action: "create" | "edit" | "delete" | "undo",
  body: Record<string, unknown>,
) {
  const { data, error } = await supabase.rpc("wallet_write_transfer", {
    p_transfer_id: transferId,
    p_operation_id: operationId,
    p_action: action,
    p_body: body,
  });
  if (error) {
    const status =
      (
        {
          P0002: 404,
          "23505": 409,
          "40001": 409,
          "22023": 400,
          "22007": 400,
          "22008": 400,
          "22P02": 400,
          "42501": 403,
        } as Record<string, number>
      )[error.code] ?? 500;
    return NextResponse.json(
      {
        error:
          status === 500 ? "Transfer could not be completed" : error.message,
      },
      { status },
    );
  }
  if (data.alreadyDeleted)
    return NextResponse.json({ success: true, alreadyDeleted: true });
  if (data.deleted_at)
    return NextResponse.json({
      success: true,
      id: data.id,
      last_operation_id: data.last_operation_id,
    });
  return NextResponse.json(formatWalletTransfer(data as TransferRow, viewerId));
}
