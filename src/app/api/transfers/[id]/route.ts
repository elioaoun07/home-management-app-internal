import { getAccessibleAccount } from "@/lib/accountAccess";
import { formatWalletTransfer } from "@/lib/walletEvents";
import { writeTransfer, transferSelect } from "../transferWrite";
import { supabaseServer } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

export const dynamic = "force-dynamic";

const nonNegative = z.coerce.number().min(0);
const updateTransferSchema = z.object({
  actor_id: z.string().uuid().optional(),
  operation_id: z.string().uuid().optional(),
  expected_updated_at: z.string().datetime({ offset: true }).optional(),
  reverses_operation: z.string().uuid().optional(),
  amount: z.coerce.number().positive().optional(),
  // Undo replays the cached row, where legacy transfers can carry null
  description: z
    .string()
    .max(500)
    .nullish()
    .transform((value) => (value === null ? "" : value)),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => !isNaN(Date.parse(value)), "Invalid date format")
    .optional(),
  fee_amount: nonNegative.optional(),
  returned_amount: nonNegative.optional(),
  to_amount: z.coerce.number().positive().optional(),
});

// GET /api/transfers/[id] - Get a specific transfer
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

  const { id } = await params;

  const query = new URL(req.url).searchParams;
  if (query.has("handoff")) {
    const until = query.get("before");
    if (until && !z.string().date().safeParse(until).success) return NextResponse.json({error:"Invalid date"},{status:400});
    const {data,error} = await supabase.rpc("wallet_handoff_purchases", {p_transfer_id:id,p_before:until});
    return handoffResponse(data,error);
  }

  const { data: transfer, error } = await supabase
    .from("transfers")
    .select(transferSelect)
    .eq("id", id)
    .is("deleted_at", null)
    .single();

  if (error) {
    return NextResponse.json({ error: "Transfer not found" }, { status: 404 });
  }

  const fromAccess = await getAccessibleAccount(
    supabase,
    user.id,
    transfer.from_account_id,
  );
  const toAccess = await getAccessibleAccount(
    supabase,
    user.id,
    transfer.to_account_id,
  );
  const canRead =
    transfer.user_id === user.id ||
    transfer.recipient_user_id === user.id ||
    !!fromAccess ||
    !!toAccess;

  if (!canRead) {
    return NextResponse.json({ error: "Transfer not found" }, { status: 404 });
  }

  return NextResponse.json(formatWalletTransfer(transfer, user.id), { headers: {"Cache-Control":"private, no-store",Vary:"Cookie"} });
}

async function mutate(req: NextRequest, id: string, deleting: boolean) {
  const supabase = await supabaseServer(await cookies());
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const raw = await req.text();
  let input;
  try { input = raw ? JSON.parse(raw) : {}; }
  catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }); }
  const parsed = updateTransferSchema.safeParse(input);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const { operation_id = crypto.randomUUID(), actor_id, ...body } = parsed.data;
  if (actor_id && actor_id !== user.id) return NextResponse.json({ error: "Sign in to the original Wallet" }, { status: 403 });
  const action = deleting ? "delete" : body.reverses_operation ? "undo" : "edit";
  if (action === "edit" && !Object.keys(body).some(key => key !== "expected_updated_at")) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }
  return writeTransfer(supabase, user.id, id, operation_id, action, body);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return mutate(req, (await params).id, true);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return mutate(req, (await params).id, false);
}

const purchaseRequest = z.object({
  id:z.string().uuid(), actor_id:z.string().uuid(), undo:z.boolean().optional(),
  entry:z.union([
    z.object({transaction_id:z.string().uuid()}),
    z.object({amount:z.coerce.number().finite().positive(),category_id:z.string().uuid(),date:z.string().date(),description:z.string().max(500)}),
  ]).optional(),
});
function handoffResponse(data: unknown,error: {code:string;message:string} | null) {
  const status = error ? ({P0002:404,"42501":403,"23505":409,"40001":409,"22023":400} as Record<string,number>)[error.code] ?? 500 : 200;
  return NextResponse.json(error ? {error:status===500 ? "Receipt unavailable" : error.message} : data,
    {status,headers:{"Cache-Control":"private, no-store",Vary:"Cookie"}});
}
export async function POST(req: NextRequest,{params}:{params:Promise<{id:string}>}) {
  const supabase=await supabaseServer(await cookies());
  const {data:{user}}=await supabase.auth.getUser();
  if (!user) return NextResponse.json({error:"Unauthorized"},{status:401});
  const parsed=purchaseRequest.safeParse(await req.json().catch(()=>null));
  if (!parsed.success || (!parsed.data.entry && !parsed.data.undo)) return NextResponse.json({error:"Invalid receipt"},{status:400});
  if (parsed.data.actor_id!==user.id) return NextResponse.json({error:"Sign in to the original Wallet"},{status:403});
  const {data,error}=await supabase.rpc("wallet_handoff_purchase",{p_transfer_id:(await params).id,p_id:parsed.data.id,
    p_entry:parsed.data.entry??{},p_undo:!!parsed.data.undo});
  return handoffResponse(data,error);
}
