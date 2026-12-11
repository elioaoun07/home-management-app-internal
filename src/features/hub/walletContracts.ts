import { z } from "zod";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const money = z.number().positive().finite();
const entry = z
  .object({
    account_id: uuid.optional(),
    category_id: uuid.nullable().optional(),
    subcategory_id: uuid.nullable().optional(),
    amount: money.optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .optional(),
    date: day.optional(),
    source_day: day.optional(),
    time_zone: z.string().min(1).max(64).optional(),
    description: z.string().trim().min(1).max(10_000).optional(),
    payer_id: uuid.optional(),
    transaction_id: uuid.optional(),
    scheduled_date: day.nullable().optional(),
    seen_check: z.string().datetime({ offset: true }).nullable().optional(),
  })
  .strict();
export const walletCommand = z
  .object({
    thread_id: uuid,
    message_id: uuid,
    operation_id: uuid,
    actor_id: uuid,
    version: z.number().int().nonnegative(),
    action: z.enum([
      "send_post",
      "send_draft",
      "assign",
      "convert_post",
      "convert_draft",
      "post",
      "link",
      "dismiss",
      "undo",
    ]),
    entry,
  })
  .strict();
export const walletSettings = z
  .object({ thread_id: uuid, account_id: uuid.nullable() })
  .strict();
export const walletRead = z.object({
  thread_id: uuid,
  messages: z.array(uuid).max(250),
});
export type WalletCommand = z.infer<typeof walletCommand>;
export type WalletReceipt = {
  message_id: string;
  payer_id: string;
  amount: number;
  currency: string;
  version: number;
  transaction_id: string | null;
  status: "review" | "draft" | "posted" | "linked" | "dismissed" | "undone";
  matches: { id: string; description: string; date: string }[];
};
export type WalletThreadView = {
  enabled: boolean;
  manualReady: boolean;
  account_id: string | null;
  receipts: WalletReceipt[];
};

export function walletPayerColor(
  payerId: string,
  viewerId: string,
  theme: string,
) {
  const pink = (payerId === viewerId) === (theme === "pink");
  return pink
    ? {
        tone: "pink",
        outline: "ring-1 ring-pink-400",
      }
    : {
        tone: "blue",
        outline: "ring-1 ring-blue-400",
      };
}
