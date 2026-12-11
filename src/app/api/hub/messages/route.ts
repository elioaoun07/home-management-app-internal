import { supabaseServer } from "@/lib/supabase/server";
import {
  countUnreadItemReplies,
  shouldNotifyPartner,
} from "@/features/hub/chatNotificationPolicy";
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { sendPushToUser } from "@/lib/pushSender";
import { MESSAGE_COLOR_KEYS } from "@/features/hub/messageColors";
import { z } from "zod";

export const dynamic = "force-dynamic";

type HubMessageActionRow = Record<string, unknown>;

const messageColorSchema = z.enum(
  MESSAGE_COLOR_KEYS as [string, ...string[]],
);

const sendMessageSchema = z.object({
  content: z.string().trim().min(1).max(10_000),
  thread_id: z.string().min(1),
  topic_id: z.string().min(1).optional(),
  item_quantity: z.string().max(120).optional(),
  shopping_group_id: z.string().min(1).optional(),
  parent_item_id: z.string().min(1).optional(),
  item_chat_photo_url: z.string().url().optional(),
  color: messageColorSchema.nullable().optional(),
});

const messageQuerySchema = z.object({
  thread_id: z.string().min(1),
  parent_item_id: z.string().min(1).optional(),
  mark_read: z.enum(["true", "false"]).optional(),
  include_archived: z.enum(["true", "false"]).optional(),
});

type VerifiedMessageRow = {
  sender_user_id: string;
  hub_chat_threads:
    | {
        household_id: string;
      }
    | Array<{
        household_id: string;
      }>;
};

function getVerifiedMessageHouseholdId(message: VerifiedMessageRow) {
  const thread = Array.isArray(message.hub_chat_threads)
    ? message.hub_chat_threads[0]
    : message.hub_chat_threads;

  return thread?.household_id ?? null;
}

// GET - Fetch chat messages for a specific thread
export async function GET(request: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Get thread_id from query params
  const { searchParams } = new URL(request.url);
  const parsedQuery = messageQuerySchema.safeParse({
    thread_id: searchParams.get("thread_id") || undefined,
    parent_item_id: searchParams.get("parent_item_id") || undefined,
    mark_read: searchParams.get("mark_read") || undefined,
    include_archived: searchParams.get("include_archived") || undefined,
  });
  if (!parsedQuery.success) {
    return NextResponse.json(
      { error: parsedQuery.error.flatten() },
      { status: 400 },
    );
  }
  const {
    thread_id: threadId,
    parent_item_id: parentItemId,
    mark_read: markRead,
    include_archived: includeArchivedParam,
  } = parsedQuery.data;
  const markAsRead = markRead !== "false"; // default true
  const includeArchived = includeArchivedParam === "true"; // default false

  // Verify user has access to this thread's household
  const { data: thread } = await supabase
    .from("hub_chat_threads")
    .select("id, household_id, purpose, is_private, created_by")
    .eq("id", threadId)
    .maybeSingle();

  if (!thread || (thread.is_private && thread.created_by !== user.id)) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  const { data: household } = await supabase
    .from("household_links")
    .select("id, owner_user_id, partner_user_id")
    .eq("id", thread.household_id)
    .or(`owner_user_id.eq.${user.id},partner_user_id.eq.${user.id}`)
    .eq("active", true)
    .maybeSingle();

  if (!household) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // Get partner user ID
  const partnerUserId =
    household.owner_user_id === user.id
      ? household.partner_user_id
      : household.owner_user_id;

  // Item chat sub-messages short-circuit the main archive/action flow, but
  // still use durable per-user receipts for unread state.
  if (parentItemId) {
    const { data: subMessages, error: subError } = await supabase
      .from("hub_messages")
      .select("*")
      .eq("thread_id", threadId)
      .eq("parent_item_id", parentItemId)
      .is("deleted_at", null)
      .order("created_at", { ascending: true });

    if (subError) {
      return NextResponse.json({ error: subError.message }, { status: 500 });
    }

    const itemMessages = subMessages || [];
    const otherUserMessageIds = itemMessages
      .filter((msg) => msg.sender_user_id !== user.id)
      .map((msg) => msg.id);
    const receiptStatusByMessage: Record<string, string> = {};

    if (otherUserMessageIds.length > 0) {
      const { data: receipts, error: receiptsError } = await supabase
        .from("hub_message_receipts")
        .select("message_id, status")
        .eq("user_id", user.id)
        .in("message_id", otherUserMessageIds);

      if (receiptsError) {
        return NextResponse.json(
          { error: receiptsError.message },
          { status: 500 },
        );
      }

      for (const receipt of receipts || []) {
        receiptStatusByMessage[receipt.message_id] = receipt.status;
      }
    }

    const unreadMessageIds = otherUserMessageIds.filter(
      (messageId) => receiptStatusByMessage[messageId] !== "read",
    );

    if (markAsRead && unreadMessageIds.length > 0) {
      const readAt = new Date().toISOString();
      const newReceiptIds = unreadMessageIds.filter(
        (messageId) => !receiptStatusByMessage[messageId],
      );
      const existingReceiptIds = unreadMessageIds.filter((messageId) =>
        Boolean(receiptStatusByMessage[messageId]),
      );

      if (newReceiptIds.length > 0) {
        const { error: insertError } = await supabase
          .from("hub_message_receipts")
          .insert(
            newReceiptIds.map((messageId) => ({
              message_id: messageId,
              user_id: user.id,
              status: "read",
              read_at: readAt,
            })),
          );
        if (insertError) {
          return NextResponse.json(
            { error: insertError.message },
            { status: 500 },
          );
        }
      }

      if (existingReceiptIds.length > 0) {
        const { error: updateError } = await supabase
          .from("hub_message_receipts")
          .update({ status: "read", read_at: readAt })
          .eq("user_id", user.id)
          .in("message_id", existingReceiptIds);
        if (updateError) {
          return NextResponse.json(
            { error: updateError.message },
            { status: 500 },
          );
        }
      }
    }

    return NextResponse.json({
      messages: itemMessages.map((msg) => ({
        ...msg,
        is_hidden_by_me: false,
        is_unread:
          msg.sender_user_id !== user.id &&
          receiptStatusByMessage[msg.id] !== "read" &&
          !markAsRead,
      })),
      current_user_id: user.id,
      unread_count: markAsRead ? 0 : unreadMessageIds.length,
      marked_as_read_ids: markAsRead ? unreadMessageIds : [],
    });
  }

  // Fetch messages for this thread
  // By default, exclude archived messages for performance
  let query = supabase
    .from("hub_messages")
    .select("*")
    .eq("thread_id", threadId)
    .is("deleted_at", null) // Exclude soft-deleted messages
    .is("parent_item_id", null) // Exclude item chat sub-messages from main thread
    .order("created_at", { ascending: true })
    .limit(200);

  // Only include archived if explicitly requested
  if (!includeArchived) {
    query = query.is("archived_at", null);
  }

  const { data: rawMessages, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  let messages = rawMessages || [];

  // ── Auto-archive stale messages for budget / reminder threads ──
  // Runs lazily on each GET so no cron job is required.
  // We do this BEFORE building the response so newly-archived messages
  // are excluded when includeArchived is false (the default).
  if (
    (thread.purpose === "budget" || thread.purpose === "reminder") &&
    !includeArchived
  ) {
    const activeMessages = messages.filter((m) => !m.archived_at);
    const activeIds = activeMessages.map((m) => m.id);

    if (activeIds.length > 0) {
      // Fetch actions for the active messages in this thread
      const { data: actions } = await supabase
        .from("hub_message_actions")
        .select("message_id, action_type, transaction_id, metadata, created_at")
        .in("message_id", activeIds);

      const idsToArchive: string[] = [];
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

      if (thread.purpose === "budget" && actions) {
        // Budget: archive messages that have a transaction action AND were
        // created before the start of the current month
        const txMsgIds = new Set(
          actions
            .filter((a) => a.action_type === "transaction")
            .map((a) => a.message_id),
        );
        for (const msg of activeMessages) {
          if (txMsgIds.has(msg.id) && new Date(msg.created_at) < startOfMonth) {
            idsToArchive.push(msg.id);
          }
        }
      }

      if (thread.purpose === "reminder" && actions) {
        // Reminder: archive messages that have a reminder action AND the
        // linked item's due_at has passed.
        // Fallback: if item_id is missing in metadata, check the message's
        // own alert_id / item_id fields, or fall back to the action's
        // created_at as best-effort.
        const allReminderActions = actions.filter(
          (a) => a.action_type === "reminder",
        );

        if (allReminderActions.length > 0) {
          // Split into actions WITH and WITHOUT item_id
          const withItemId = allReminderActions.filter(
            (a) => a.metadata?.item_id,
          );
          const withoutItemId = allReminderActions.filter(
            (a) => !a.metadata?.item_id,
          );

          // --- Path A: actions that have item_id → check item's due_at ---
          if (withItemId.length > 0) {
            const itemIds = withItemId.map((a) => a.metadata.item_id);
            const { data: items } = await supabase
              .from("items")
              .select("id, due_at, start_at")
              .in("id", itemIds);

            const pastItemIds = new Set(
              (items || [])
                .filter((item) => {
                  const dateStr = item.due_at || item.start_at;
                  return dateStr && new Date(dateStr) < now;
                })
                .map((item) => item.id),
            );

            // Also treat "item deleted" as past (item no longer exists)
            const foundIds = new Set((items || []).map((i) => i.id));
            for (const id of itemIds) {
              if (!foundIds.has(id)) pastItemIds.add(id);
            }

            for (const a of withItemId) {
              if (pastItemIds.has(a.metadata.item_id)) {
                idsToArchive.push(a.message_id);
              }
            }
          }

          // --- Path B: actions WITHOUT item_id → fallback to action created_at ---
          // If the action was created before start of current month, archive.
          for (const a of withoutItemId) {
            if (new Date(a.created_at) < startOfMonth) {
              idsToArchive.push(a.message_id);
            }
          }
        }
      }

      // Batch-archive in the background (fire-and-forget)
      if (idsToArchive.length > 0) {
        const reason =
          thread.purpose === "budget"
            ? "transaction_created"
            : "reminder_completed";

        supabase
          .from("hub_messages")
          .update({
            archived_at: new Date().toISOString(),
            archived_reason: reason,
          })
          .in("id", idsToArchive)
          .is("archived_at", null) // guard against double-archive
          .then(() => undefined);

        // Remove newly-archived messages from this response
        const archiveSet = new Set(idsToArchive);
        messages = messages.filter((m) => !archiveSet.has(m.id));
      }
    }
  }

  // CHANGED: Don't filter out hidden messages - include them so we can show undo button
  // Mark each message as hidden or visible for the current user
  const visibleMessages = messages.map((msg) => {
    const hiddenFor = msg.hidden_for || [];
    return {
      ...msg,
      is_hidden_by_me: hiddenFor.includes(user.id),
    };
  });

  // Get all message IDs from others (messages I need receipts for)
  const otherUserMessageIds = visibleMessages
    .filter((m) => m.sender_user_id !== user.id)
    .map((m) => m.id);

  // Get my receipts for these messages
  const myReceipts: Record<string, string> = {};
  if (otherUserMessageIds.length > 0) {
    const { data: receipts } = await supabase
      .from("hub_message_receipts")
      .select("message_id, status")
      .eq("user_id", user.id)
      .in("message_id", otherUserMessageIds);

    for (const r of receipts || []) {
      myReceipts[r.message_id] = r.status;
    }
  }

  // Find first unread message and count
  // Unread = messages from others where I don't have a 'read' receipt
  let firstUnreadMessageId: string | null = null;
  let unreadCount = 0;
  const unreadMessageIds: string[] = [];

  for (const msg of visibleMessages) {
    if (msg.sender_user_id !== user.id) {
      const myStatus = myReceipts[msg.id];
      if (myStatus !== "read") {
        if (!firstUnreadMessageId) {
          firstUnreadMessageId = msg.id;
        }
        unreadCount++;
        unreadMessageIds.push(msg.id);
      }
    }
  }

  // Mark messages as read by upserting receipts
  let markedAsReadIds: string[] = [];
  if (markAsRead && unreadMessageIds.length > 0) {
    markedAsReadIds = unreadMessageIds;
    const readAt = new Date().toISOString();

    // OPTIMIZED: Batch upsert all receipts at once instead of loop
    // Separate new receipts from updates
    const newReceiptIds = unreadMessageIds.filter(
      (msgId) => !myReceipts[msgId],
    );
    const updateReceiptIds = unreadMessageIds.filter(
      (msgId) => myReceipts[msgId] && myReceipts[msgId] !== "read",
    );

    // Batch insert new receipts
    if (newReceiptIds.length > 0) {
      const newReceipts = newReceiptIds.map((msgId) => ({
        message_id: msgId,
        user_id: user.id,
        status: "read",
        read_at: readAt,
      }));
      await supabase.from("hub_message_receipts").insert(newReceipts);
    }

    // Batch update existing receipts (update all at once using IN clause)
    if (updateReceiptIds.length > 0) {
      await supabase
        .from("hub_message_receipts")
        .update({
          status: "read",
          read_at: readAt,
        })
        .eq("user_id", user.id)
        .in("message_id", updateReceiptIds);
    }
  }

  // Get receipt statuses for messages I sent (to show sent/delivered/read to me)
  const myMessageIds = visibleMessages
    .filter((msg) => msg.sender_user_id === user.id)
    .map((msg) => msg.id);

  const receiptStatuses: Record<string, string> = {};

  if (myMessageIds.length > 0 && partnerUserId) {
    // Get partner's receipts for my messages
    const { data: partnerReceipts } = await supabase
      .from("hub_message_receipts")
      .select("message_id, status")
      .eq("user_id", partnerUserId)
      .in("message_id", myMessageIds);

    for (const r of partnerReceipts || []) {
      receiptStatuses[r.message_id] = r.status;
    }
  }

  // OPTIMIZED: Fetch message actions inline to avoid separate API call
  const allMessageIds = visibleMessages.map((msg) => msg.id);
  let messageActions: HubMessageActionRow[] = [];
  if (allMessageIds.length > 0) {
    const { data: actions } = await supabase
      .from("hub_message_actions")
      .select("*")
      .in("message_id", allMessageIds);
    messageActions = actions || [];
  }

  // Transform messages with proper status
  const transformedMessages = visibleMessages.map((msg) => {
    const isMine = msg.sender_user_id === user.id;

    return {
      ...msg,
      // For my messages: show receipt status (sent/delivered/read)
      // Default to "delivered" since message is saved on server
      status: isMine
        ? ((receiptStatuses[msg.id] || "delivered") as
            | "sent"
            | "delivered"
            | "read")
        : undefined,
      // For others' messages: mark as unread if no 'read' receipt
      is_unread: !isMine && myReceipts[msg.id] !== "read",
    };
  });

  // ── Reply counts for shopping threads ──
  // Attach total and unread reply counts so the shopping list dot means
  // "new partner replies", not merely "this item has a chat history".
  let finalMessages: typeof transformedMessages = transformedMessages;
  if (thread.purpose === "shopping" && transformedMessages.length > 0) {
    const messageIds = transformedMessages.map((m) => m.id);
    const { data: replies } = await supabase
      .from("hub_messages")
      .select("id, parent_item_id, sender_user_id")
      .in("parent_item_id", messageIds)
      .is("deleted_at", null);

    const replyCountMap: Record<string, number> = {};
    for (const r of replies || []) {
      if (r.parent_item_id) {
        replyCountMap[r.parent_item_id] =
          (replyCountMap[r.parent_item_id] || 0) + 1;
      }
    }

    const partnerReplyIds = (replies || [])
      .filter((reply) => reply.sender_user_id !== user.id)
      .map((reply) => reply.id);
    const readReplyIds = new Set<string>();
    if (partnerReplyIds.length > 0) {
      const { data: replyReceipts } = await supabase
        .from("hub_message_receipts")
        .select("message_id")
        .eq("user_id", user.id)
        .eq("status", "read")
        .in("message_id", partnerReplyIds);
      for (const receipt of replyReceipts || []) {
        readReplyIds.add(receipt.message_id);
      }
    }
    const unreadReplyCountMap = countUnreadItemReplies(
      replies || [],
      readReplyIds,
      user.id,
    );

    finalMessages = transformedMessages.map((m) => ({
      ...m,
      reply_count: replyCountMap[m.id] || 0,
      unread_reply_count: unreadReplyCountMap[m.id] || 0,
    }));
  }

  return NextResponse.json({
    messages: finalMessages,
    message_actions: messageActions, // Include actions in response
    thread_id: threadId,
    household_id: thread.household_id,
    current_user_id: user.id,
    first_unread_message_id: firstUnreadMessageId,
    unread_count: unreadCount,
    marked_as_read_ids: markedAsReadIds,
  });
}

// POST - Send a new message to a thread
export async function POST(request: NextRequest) {
  const supabase = await supabaseServer(await cookies());
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsed = sendMessageSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const {
    content,
    thread_id,
    topic_id,
    item_quantity,
    shopping_group_id,
    parent_item_id,
    item_chat_photo_url,
    color,
  } = parsed.data;

  // Get thread and verify access (include title and purpose for notification filtering)
  const { data: thread } = await supabase
    .from("hub_chat_threads")
    .select("id, household_id, title, purpose, is_private, created_by")
    .eq("id", thread_id)
    .maybeSingle();

  if (!thread || (thread.is_private && thread.created_by !== user.id)) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  const { data: household } = await supabase
    .from("household_links")
    .select("id, owner_user_id, partner_user_id")
    .eq("id", thread.household_id)
    .or(`owner_user_id.eq.${user.id},partner_user_id.eq.${user.id}`)
    .eq("active", true)
    .maybeSingle();

  if (!household) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // Get partner user ID
  const partnerUserId =
    household.owner_user_id === user.id
      ? household.partner_user_id
      : household.owner_user_id;

  // Insert message (with optional topic_id and item_quantity)
  const insertData: Record<string, unknown> = {
    household_id: thread.household_id,
    thread_id,
    sender_user_id: user.id,
    message_type: "text",
    content: content.trim(),
  };

  // Add topic_id if provided
  if (topic_id) {
    insertData.topic_id = topic_id;
  }

  // Add item_quantity if provided (for shopping lists)
  if (item_quantity) {
    insertData.item_quantity = item_quantity;
  }

  // Add shopping_group_id if provided (for shopping list grouping)
  if (shopping_group_id) {
    insertData.shopping_group_id = shopping_group_id;
  }

  // Add parent_item_id if provided (for item-level chat sub-messages)
  if (parent_item_id) {
    insertData.parent_item_id = parent_item_id;
  }

  // Add item_chat_photo_url if provided
  if (item_chat_photo_url) {
    insertData.item_chat_photo_url = item_chat_photo_url;
  }

  // Add color if provided (the active compose color, HUB-11)
  if (color) {
    insertData.color = color;
  }

  const { data: message, error } = await supabase
    .from("hub_messages")
    .insert(insertData)
    .select()
    .single();

  if (error) {
    return NextResponse.json(
      { error: error.message, details: error },
      { status: 500 },
    );
  }

  // Public threads notify the partner; private threads never leave the owner.
  const shouldSendPush = shouldNotifyPartner(thread.is_private);

  // The database trigger (create_message_receipts) auto-creates the receipt
  // with push_status='pending'.
  // We fetch the receipt to check if user already read it (WhatsApp-style behavior).
  let receiptId: string | null = null;
  let receiptStatus: string | null = null;
  if (partnerUserId && shouldSendPush) {
    // Small delay to allow realtime to mark as read if user is in chat
    await new Promise((resolve) => setTimeout(resolve, 100));

    const { data: receipt } = await supabase
      .from("hub_message_receipts")
      .select("id, status")
      .eq("message_id", message.id)
      .eq("user_id", partnerUserId)
      .single();

    receiptId = receipt?.id || null;
    receiptStatus = receipt?.status || null;
  }

  // WhatsApp-style: Skip push if user already read the message (they're in the chat)
  const userAlreadyRead = receiptStatus === "read";

  // Send immediate push notification to the partner for public threads.
  // Skip if user already read the message (WhatsApp-style: they're in the chat)
  if (shouldSendPush && partnerUserId && !userAlreadyRead) {
    try {
      // Get sender's display name
      const { data: senderProfile } = await supabase
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .maybeSingle();

      const senderName =
        senderProfile?.full_name || user.email?.split("@")[0] || "Partner";

      const payload = JSON.stringify({
        title: thread?.title || "New Message",
        body: `${senderName}: ${content.trim().substring(0, 100)}${content.length > 100 ? "..." : ""}`,
        icon: "/appicon-192.png",
        badge: "/appicon-192.png",
        tag: `chat-${thread_id}`,
        data: {
          type: "chat_message",
          thread_id,
          message_id: message.id,
          parent_item_id: parent_item_id || null,
          url: `/chat?thread=${thread_id}`,
        },
      });

      const pushResult = await sendPushToUser(supabase, partnerUserId, payload);

      // Update receipt push status
      if (receiptId) {
        await supabase
          .from("hub_message_receipts")
          .update({
            push_status: pushResult.sent > 0 ? "sent" : "failed",
            push_sent_at: new Date().toISOString(),
            push_error:
              pushResult.sent > 0
                ? null
                : "No active subscriptions or delivery failed",
          })
          .eq("id", receiptId);
      }
    } catch (pushError) {
      // Update receipt with error
      if (receiptId) {
        await supabase
          .from("hub_message_receipts")
          .update({
            push_status: "failed",
            push_sent_at: new Date().toISOString(),
            push_error:
              pushError instanceof Error ? pushError.message : "Unknown error",
          })
          .eq("id", receiptId);
      }
    }
  } else if (shouldSendPush && receiptId && userAlreadyRead) {
    // User already read the message (they're in the chat) - skip push notification
    await supabase
      .from("hub_message_receipts")
      .update({
        push_status: "skipped",
        push_sent_at: new Date().toISOString(),
        push_error: null,
      })
      .eq("id", receiptId);
  } else if (shouldSendPush && receiptId) {
    // VAPID keys not configured - mark as failed
    await supabase
      .from("hub_message_receipts")
      .update({
        push_status: "failed",
        push_sent_at: new Date().toISOString(),
        push_error: "Push notifications not configured (missing VAPID keys)",
      })
      .eq("id", receiptId);
  }

  // Update thread's last_message_at
  await supabase
    .from("hub_chat_threads")
    .update({ last_message_at: new Date().toISOString() })
    .eq("id", thread_id);

  // Message successfully saved = delivered status
  return NextResponse.json({
    broadcast_public: thread.is_private === false,
    message: {
      ...message,
      status: "delivered",
    },
  });
}

/**
 * DELETE - Soft delete messages for everyone (mark as deleted)
 * Body: { messageIds: string[] }
 * Only message owners can delete their own messages for everyone
 */
export async function DELETE(request: NextRequest) {
  try {
    const supabase = await supabaseServer(await cookies());

    // Get authenticated user
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { messageIds } = body;

    if (!messageIds || !Array.isArray(messageIds) || messageIds.length === 0) {
      return NextResponse.json(
        { error: "messageIds array is required" },
        { status: 400 },
      );
    }

    // Optimized: Single query to verify ownership and delete
    // Only allow users to delete their own messages
    const { data: deletedMessages, error: deleteError } = await supabase
      .from("hub_messages")
      .update({
        deleted_at: new Date().toISOString(),
        deleted_by: user.id,
      })
      .in("id", messageIds)
      .eq("sender_user_id", user.id) // Only delete own messages
      .select("id, thread_id");

    if (deleteError) {
      return NextResponse.json(
        { error: "Failed to delete messages" },
        { status: 500 },
      );
    }

    if (!deletedMessages || deletedMessages.length === 0) {
      return NextResponse.json(
        { error: "No messages found or unauthorized" },
        { status: 404 },
      );
    }

    return NextResponse.json({
      success: true,
      deletedCount: deletedMessages.length,
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

/**
 * PATCH - Handle message actions
 *
 * For hide/unhide/undo actions:
 *   Body: { messageIds: string[], action: 'hide' | 'unhide' | 'undo' }
 *
 * For shopping/archiving actions:
 *   Body: { action: 'toggle_check' | 'clear_checked' | 'archive' | 'unarchive', message_id?: string, thread_id?: string }
 *
 * Actions:
 * - 'hide': Adds the current user's ID to the hidden_for array
 * - 'unhide': Removes the current user's ID from the hidden_for array
 * - 'undo': Removes deleted_at/deleted_by for message owners
 * - 'toggle_check': Toggle check state for shopping items
 * - 'clear_checked': Archive all checked items in a thread
 * - 'archive': Archive specific messages
 * - 'unarchive': Restore archived messages
 */
export async function PATCH(request: NextRequest) {
  try {
    const supabase = await supabaseServer(await cookies());

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { action, messageIds, message_id, message_ids, thread_id, reason } =
      body;

    if (!action) {
      return NextResponse.json(
        { error: "action is required" },
        { status: 400 },
      );
    }

    // Handle shopping/archiving actions first (they use different parameters)
    if (
      [
        "toggle_check",
        "toggle_pin",
        "clear_checked",
        "archive",
        "unarchive",
        "set_item_url",
        "set_quantity",
        "update_content",
        "assign_item",
        "set_color",
      ].includes(action)
    ) {
      switch (action) {
        case "set_quantity": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { quantity } = body;

          // Update item quantity
          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              item_quantity: quantity || null,
            })
            .eq("id", message_id);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to set quantity" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            message_id,
            quantity: quantity || null,
          });
        }

        case "set_item_url": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { item_url } = body;

          // Validate URL if provided (allow null to clear)
          if (item_url !== null && item_url !== undefined && item_url !== "") {
            try {
              new URL(item_url);
            } catch {
              return NextResponse.json(
                { error: "Invalid URL format" },
                { status: 400 },
              );
            }
          }

          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              item_url: item_url || null,
            })
            .eq("id", message_id);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to set item URL" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            message_id,
            item_url: item_url || null,
          });
        }

        case "toggle_pin": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { data: message, error: fetchError } = await supabase
            .from("hub_messages")
            .select("pinned_at, thread_id")
            .eq("id", message_id)
            .single();

          if (fetchError || !message) {
            return NextResponse.json(
              { error: "Message not found" },
              { status: 404 },
            );
          }

          const isCurrentlyPinned = !!message.pinned_at;
          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              pinned_at: isCurrentlyPinned ? null : new Date().toISOString(),
            })
            .eq("id", message_id);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to toggle pin" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            pinned: !isCurrentlyPinned,
            message_id,
          });
        }

        case "toggle_check": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { data: message, error: fetchError } = await supabase
            .from("hub_messages")
            .select("checked_at, thread_id")
            .eq("id", message_id)
            .single();

          if (fetchError || !message) {
            return NextResponse.json(
              { error: "Message not found" },
              { status: 404 },
            );
          }

          const isCurrentlyChecked = !!message.checked_at;
          const newCheckedAt = isCurrentlyChecked
            ? null
            : new Date().toISOString();
          const newCheckedBy = isCurrentlyChecked ? null : user.id;

          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              checked_at: newCheckedAt,
              checked_by: newCheckedBy,
            })
            .eq("id", message_id);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to toggle check" },
              { status: 500 },
            );
          }

          // Broadcast the item check update to other users in the thread
          const threadChannelName = `thread-${message.thread_id}`;
          const realtimeChannel = supabase.channel(threadChannelName);

          await realtimeChannel.subscribe();
          await realtimeChannel.send({
            type: "broadcast",
            event: "item-check-update",
            payload: {
              message_id,
              thread_id: message.thread_id,
              checked_at: newCheckedAt,
              checked_by: newCheckedBy,
              updated_by: user.id,
            },
          });
          await supabase.removeChannel(realtimeChannel);

          return NextResponse.json({
            success: true,
            checked: !isCurrentlyChecked,
            message_id,
          });
        }

        case "update_content": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { content } = body;
          if (typeof content !== "string") {
            return NextResponse.json(
              { error: "content must be a string" },
              { status: 400 },
            );
          }

          // Verify the message exists and user can edit it
          const { data: message, error: fetchError } = await supabase
            .from("hub_messages")
            .select("sender_user_id, thread_id")
            .eq("id", message_id)
            .single();

          if (fetchError || !message) {
            return NextResponse.json(
              { error: "Message not found" },
              { status: 404 },
            );
          }

          // Only allow editing own messages
          if (message.sender_user_id !== user.id) {
            return NextResponse.json(
              { error: "Can only edit your own messages" },
              { status: 403 },
            );
          }

          // Update content only (don't include edited_at as column may not exist)
          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({ content: content.trim() })
            .eq("id", message_id);

          if (updateError) {
            return NextResponse.json(
              {
                error: "Failed to update message",
                details: updateError.message || String(updateError),
              },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            message_id,
          });
        }

        case "assign_item": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const { assigned_to } = body;

          // Fetch thread_id for realtime broadcast
          const { data: assignMsg } = await supabase
            .from("hub_messages")
            .select("thread_id")
            .eq("id", message_id)
            .single();

          // assigned_to can be a user UUID or null (to unassign)
          const { error: assignError } = await supabase
            .from("hub_messages")
            .update({ assigned_to: assigned_to || null })
            .eq("id", message_id);

          if (assignError) {
            return NextResponse.json(
              { error: "Failed to assign item" },
              { status: 500 },
            );
          }

          // Broadcast assignment update for realtime sync
          if (assignMsg?.thread_id) {
            const assignChannel = supabase.channel(
              `thread-${assignMsg.thread_id}`,
            );
            await assignChannel.subscribe();
            await assignChannel.send({
              type: "broadcast",
              event: "item-assign-update",
              payload: {
                message_id,
                assigned_to: assigned_to || null,
                updated_by: user.id,
              },
            });
            await supabase.removeChannel(assignChannel);
          }

          return NextResponse.json({
            success: true,
            message_id,
            assigned_to: assigned_to || null,
          });
        }

        case "set_color": {
          if (!message_id) {
            return NextResponse.json(
              { error: "message_id is required" },
              { status: 400 },
            );
          }

          const colorParse = messageColorSchema
            .nullable()
            .safeParse(body.color ?? null);
          if (!colorParse.success) {
            return NextResponse.json(
              { error: "Invalid color" },
              { status: 400 },
            );
          }
          const newColor = colorParse.data;

          // Fetch thread_id for realtime broadcast + verify the message
          // belongs to a thread the caller can reach (household check below).
          const { data: colorMsg, error: colorFetchError } = await supabase
            .from("hub_messages")
            .select(
              `
              thread_id,
              hub_chat_threads!inner ( household_id )
            `,
            )
            .eq("id", message_id)
            .single();

          if (colorFetchError || !colorMsg) {
            return NextResponse.json(
              { error: "Message not found" },
              { status: 404 },
            );
          }

          const colorHouseholdId = getVerifiedMessageHouseholdId({
            sender_user_id: user.id,
            hub_chat_threads: colorMsg.hub_chat_threads,
          } as VerifiedMessageRow);

          if (colorHouseholdId) {
            const { data: colorHousehold } = await supabase
              .from("household_links")
              .select("id")
              .eq("id", colorHouseholdId)
              .or(`owner_user_id.eq.${user.id},partner_user_id.eq.${user.id}`)
              .eq("active", true)
              .maybeSingle();

            if (!colorHousehold) {
              return NextResponse.json(
                { error: "Unauthorized" },
                { status: 403 },
              );
            }
          }

          const { error: colorUpdateError } = await supabase
            .from("hub_messages")
            .update({ color: newColor })
            .eq("id", message_id);

          if (colorUpdateError) {
            return NextResponse.json(
              { error: "Failed to set color" },
              { status: 500 },
            );
          }

          // Broadcast so the partner's open thread updates live too.
          const colorChannel = supabase.channel(
            `thread-${colorMsg.thread_id}`,
          );
          await colorChannel.subscribe();
          await colorChannel.send({
            type: "broadcast",
            event: "message-color-update",
            payload: {
              message_id,
              thread_id: colorMsg.thread_id,
              color: newColor,
              updated_by: user.id,
            },
          });
          await supabase.removeChannel(colorChannel);

          return NextResponse.json({
            success: true,
            message_id,
            color: newColor,
          });
        }

        case "bulk_check": {
          const { message_ids: bulkIds, checked } = body;
          if (!Array.isArray(bulkIds) || bulkIds.length === 0) {
            return NextResponse.json(
              { error: "message_ids required" },
              { status: 400 },
            );
          }
          const now = new Date().toISOString();
          const { error: bulkError } = await supabase
            .from("hub_messages")
            .update({
              checked_at: checked ? now : null,
              checked_by: checked ? user.id : null,
            })
            .in("id", bulkIds);

          if (bulkError) {
            return NextResponse.json(
              { error: "Failed to bulk check items" },
              { status: 500 },
            );
          }
          return NextResponse.json({ success: true, updated: bulkIds.length });
        }

        case "reorder_items": {
          const { items: itemOrders } = body;
          if (!Array.isArray(itemOrders) || itemOrders.length === 0) {
            return NextResponse.json(
              { error: "items required" },
              { status: 400 },
            );
          }
          // Batch update sort orders
          await Promise.all(
            itemOrders.map(
              ({
                id,
                item_sort_order,
              }: {
                id: string;
                item_sort_order: number;
              }) =>
                supabase
                  .from("hub_messages")
                  .update({ item_sort_order })
                  .eq("id", id),
            ),
          );
          return NextResponse.json({ success: true });
        }

        case "clear_checked": {
          if (!thread_id) {
            return NextResponse.json(
              { error: "thread_id is required" },
              { status: 400 },
            );
          }

          const { data: updated, error: updateError } = await supabase
            .from("hub_messages")
            .update({
              archived_at: new Date().toISOString(),
              archived_reason: "shopping_cleared",
            })
            .eq("thread_id", thread_id)
            .not("checked_at", "is", null)
            .is("archived_at", null)
            .select("id");

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to clear items" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            archivedCount: updated?.length || 0,
          });
        }

        case "archive": {
          const ids = message_ids || (message_id ? [message_id] : []);
          if (ids.length === 0) {
            return NextResponse.json(
              { error: "message_id(s) required" },
              { status: 400 },
            );
          }

          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              archived_at: new Date().toISOString(),
              archived_reason: reason || "manual",
            })
            .in("id", ids);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to archive" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            archivedCount: ids.length,
          });
        }

        case "unarchive": {
          const ids = message_ids || (message_id ? [message_id] : []);
          if (ids.length === 0) {
            return NextResponse.json(
              { error: "message_id(s) required" },
              { status: 400 },
            );
          }

          const { error: updateError } = await supabase
            .from("hub_messages")
            .update({
              archived_at: null,
              archived_reason: null,
            })
            .in("id", ids);

          if (updateError) {
            return NextResponse.json(
              { error: "Failed to unarchive" },
              { status: 500 },
            );
          }

          return NextResponse.json({
            success: true,
            restoredCount: ids.length,
          });
        }
      }
    }

    // Handle hide/unhide/undo actions (require messageIds array)
    if (!messageIds || !Array.isArray(messageIds) || messageIds.length === 0) {
      return NextResponse.json(
        { error: "messageIds array is required for hide/unhide/undo actions" },
        { status: 400 },
      );
    }

    if (!["hide", "unhide", "undo"].includes(action)) {
      return NextResponse.json({ error: "Invalid action" }, { status: 400 });
    }

    // Verify user has access to all messages
    const { data: messages, error: verifyError } = await supabase
      .from("hub_messages")
      .select(
        `
        id,
        sender_user_id,
        hub_chat_threads!inner (
          id,
          household_id
        )
      `,
      )
      .in("id", messageIds);

    if (verifyError) {
      return NextResponse.json(
        { error: "Failed to verify messages" },
        { status: 500 },
      );
    }

    if (!messages || messages.length === 0) {
      return NextResponse.json({ error: "No messages found" }, { status: 404 });
    }

    // Check household membership
    const verifiedMessages = messages as unknown as VerifiedMessageRow[];
    const householdIds = [
      ...new Set(
        verifiedMessages
          .map(getVerifiedMessageHouseholdId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];

    for (const householdId of householdIds) {
      const { data: link } = await supabase
        .from("household_links")
        .select("id, owner_user_id, partner_user_id")
        .eq("id", householdId)
        .or(`owner_user_id.eq.${user.id},partner_user_id.eq.${user.id}`)
        .eq("active", true)
        .maybeSingle();

      if (!link) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
      }
    }

    // Handle undo action
    if (action === "undo") {
      // Only allow users to undo their own deletions
      const unauthorizedMessages = verifiedMessages.filter(
        (m) => m.sender_user_id !== user.id,
      );

      if (unauthorizedMessages.length > 0) {
        return NextResponse.json(
          { error: "You can only undo your own deletions" },
          { status: 403 },
        );
      }

      // Remove deletion markers
      const { error: undoError } = await supabase
        .from("hub_messages")
        .update({
          deleted_at: null,
          deleted_by: null,
        })
        .in("id", messageIds);

      if (undoError) {
        return NextResponse.json(
          { error: "Failed to undo deletion" },
          { status: 500 },
        );
      }

      return NextResponse.json({
        success: true,
        undoCount: messageIds.length,
      });
    }

    // Handle unhide action
    if (action === "unhide") {
      // Remove user ID from hidden_for array for each message
      for (const messageId of messageIds) {
        const { data: currentMessage } = await supabase
          .from("hub_messages")
          .select("hidden_for")
          .eq("id", messageId)
          .single();

        const currentHiddenFor = currentMessage?.hidden_for || [];

        // Remove user ID from the array
        const updatedHiddenFor = currentHiddenFor.filter(
          (id: string) => id !== user.id,
        );

        const { error: updateError } = await supabase
          .from("hub_messages")
          .update({ hidden_for: updatedHiddenFor })
          .eq("id", messageId);

        if (updateError) {
          return NextResponse.json(
            { error: "Failed to unhide message" },
            { status: 500 },
          );
        }
      }

      return NextResponse.json({
        success: true,
        unhiddenCount: messageIds.length,
      });
    }

    // Handle hide action
    // Add user ID to hidden_for array for each message
    // This allows both household users to hide messages ("delete for me")
    for (const messageId of messageIds) {
      // First get the current hidden_for array
      const { data: currentMessage } = await supabase
        .from("hub_messages")
        .select("hidden_for")
        .eq("id", messageId)
        .single();

      const currentHiddenFor = currentMessage?.hidden_for || [];

      // Add user ID if not already in the array
      if (!currentHiddenFor.includes(user.id)) {
        const updatedHiddenFor = [...currentHiddenFor, user.id];

        const { error: updateError } = await supabase
          .from("hub_messages")
          .update({ hidden_for: updatedHiddenFor })
          .eq("id", messageId);

        if (updateError) {
          return NextResponse.json(
            { error: "Failed to hide message" },
            { status: 500 },
          );
        }
      }
    }

    return NextResponse.json({
      success: true,
      hiddenCount: messageIds.length,
    });
  } catch {
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
