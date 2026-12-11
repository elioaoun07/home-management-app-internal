import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  walletCommand,
  walletRead,
  walletSettings,
} from "@/features/hub/walletContracts";
import { supabaseServer } from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { classifyWalletCapture } from "@/lib/nlp/walletCapture";

export const dynamic = "force-dynamic";
const enabled = () => process.env.WALLET_CHAT_POSTING === "true";
const sharedEnabled = () =>
  enabled() && process.env.WALLET_SHARED_PAYER_POSTING === "true";
function fail(code: string) {
  if (code === "42501")
    return NextResponse.json({ error: "Wallet unavailable" }, { status: 403 });
  if (["23505", "40001", "P0001"].includes(code))
    return NextResponse.json(
      { error: "Review the current receipt" },
      { status: 409 },
    );
  return NextResponse.json(
    { error: "Wallet capture unavailable" },
    { status: 503 },
  );
}

export async function GET(req: NextRequest) {
  const client = await supabaseServer();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const query = req.nextUrl.searchParams;
  if (query.has("transaction")) {
    const id = z.string().uuid().safeParse(query.get("transaction"));
    if (!id.success)
      return NextResponse.json({ source: null }, { status: 400 });
    const { data, error } = await client.rpc("hub_wallet_source", {
      p_transaction: id.data,
    });
    if (error && !["PGRST202", "42883"].includes(error.code))
      return fail(error.code);
    return NextResponse.json(
      { source: data ?? null },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const parsed = walletRead.safeParse({
    thread_id: query.get("thread"),
    messages: (query.get("messages") || "").split(",").filter(Boolean),
  });
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid thread" }, { status: 400 });
  const { data, error } = await client.rpc("hub_wallet_view", {
    p_thread: parsed.data.thread_id,
    p_messages: parsed.data.messages,
  });
  if (error) {
    if (!enabled() && ["PGRST202", "42883"].includes(error.code))
      return NextResponse.json({
        enabled: false,
        manualReady: false,
        account_id: null,
        receipts: [],
      });
    return fail(error.code);
  }
  return NextResponse.json(
    {
      ...data,
      enabled: data.is_private ? enabled() : sharedEnabled(),
      manualReady: true,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function PATCH(req: NextRequest) {
  if (!enabled()) return fail("closed");
  const client = await supabaseServer();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = walletSettings.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid Wallet" }, { status: 400 });
  const { data: thread } = await client
    .from("hub_chat_threads")
    .select("is_private")
    .eq("id", parsed.data.thread_id)
    .maybeSingle();
  if (!thread || (!thread.is_private && !sharedEnabled()))
    return fail("closed");
  const { error } = await client.rpc("hub_wallet_settings", {
    p_thread: parsed.data.thread_id,
    p_account: parsed.data.account_id,
  });
  return error ? fail(error.code) : NextResponse.json({ saved: true });
}

export async function POST(req: NextRequest) {
  const client = await supabaseServer();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const parsed = walletCommand.safeParse(await req.json());
  if (!parsed.success)
    return NextResponse.json({ error: "Invalid receipt" }, { status: 400 });
  const op = parsed.data;
  if (user.id !== op.actor_id) return fail("42501");
  if (req.headers.get("x-wallet-replay") === "1") {
    const { data, error } = await client.rpc("hub_wallet_replay", {
      p_thread: op.thread_id, p_message: op.message_id, p_operation: op.operation_id,
      p_action: op.action, p_entry: op.entry,
    });
    if (error) return fail(error.code);
    if (data) return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (
    !enabled() &&
    !["convert_post", "convert_draft", "undo"].includes(op.action)
  )
    return fail("closed");
  if (
    !sharedEnabled() &&
    ["assign", "post", "link", "dismiss"].includes(op.action)
  ) {
    if (op.action === "assign" || op.action === "link") return fail("closed");
    const { data: thread } = await client
      .from("hub_chat_threads")
      .select("is_private")
      .eq("id", op.thread_id)
      .maybeSingle();
    if (!thread?.is_private) return fail("closed");
  }
  let observedText: string | undefined;
  if (op.action === "assign" || op.action.startsWith("send_")) {
    const e = op.entry;
    if (!e.currency || !e.time_zone) return fail("40001");
    let format: Intl.DateTimeFormat;
    try {
      format = new Intl.DateTimeFormat("en-CA", {
        timeZone: e.time_zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      return fail("40001");
    }
    let text = e.description;
    let today = e.source_day;
    let categories: { id: string; name: string; parent_id: string | null }[] =
      [];
    if (op.action === "assign") {
      const { data: message } = await client
        .from("hub_messages")
        .select("content,created_at")
        .eq("id", op.message_id)
        .eq("thread_id", op.thread_id)
        .maybeSingle();
      if (!message) return fail("42501");
      text = message.content;
      observedText = text;
      today = format.format(new Date(message.created_at));
    } else {
      if (!e.account_id) return fail("40001");
      const { data, error } = await client
        .from("user_categories")
        .select("id,name,parent_id")
        .eq("user_id", user.id)
        .eq("account_id", e.account_id)
        .eq("visible", true);
      if (error) return fail(error.code);
      categories = data ?? [];
    }
    if (!today || !text || today > format.format(new Date()))
      return fail("40001");
    let lastCorrection = e.seen_check;
    if (lastCorrection && e.account_id) {
      const { data: state, error } = await client.rpc("wallet_observation_state", { p_account_id: e.account_id });
      if (error || !state) return fail(error?.code ?? "closed");
      if (state.uses_observations) lastCorrection = null;
    }
    const expected = classifyWalletCapture(text, {
      sharedPayer: op.action === "assign",
      today,
      categories,
      wallet: { id: e.account_id ?? "unassigned", currency: e.currency },
      lastCheckDate: lastCorrection
        ? format.format(new Date(lastCorrection))
        : null,
    });
    if (
      !["post", "draft"].includes(expected.outcome) ||
      expected.currency !== e.currency ||
      expected.amount !== e.amount ||
      expected.date !== e.date ||
      (op.action !== "assign" &&
        (op.action !== "send_" + expected.outcome ||
          (e.category_id ?? null) !== expected.categoryId ||
          (e.subcategory_id ?? null) !== expected.subcategoryId))
    )
      return fail("40001");
  }
  // The private SQL entry point enforces the same thread, active pair, bound
  // accounts, payer, source identity and version for every money action.
  const { data, error } = await supabaseAdmin().rpc(
    "hub_wallet_authorized_command",
    {
      p_actor: user.id,
      p_thread: op.thread_id,
      p_message: op.message_id,
      p_operation: op.operation_id,
      p_version: op.version,
      p_action: op.action,
      p_entry:
        observedText === undefined
          ? op.entry
          : { ...op.entry, verified_text: observedText },
    },
  );
  return error
    ? fail(error.code)
    : NextResponse.json(data, {
        headers: { "Cache-Control": "private, no-store" },
      });
}
