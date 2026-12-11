"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronRight, ReceiptText } from "lucide-react";
import styles from "./WalletChat.module.css";
import { classifyWalletCapture } from "@/lib/nlp/walletCapture";
import { extractAmount } from "@/lib/nlp/amount";
import { yyyyMmDd } from "@/lib/utils/date";
import type { Account, Category } from "@/types/domain";
import type { HubMessage } from "@/features/hub/hooks";
import type { WalletThread } from "@/features/hub/useWalletThread";
import {
  walletPayerColor,
  type WalletCommand,
  type WalletReceipt,
} from "@/features/hub/walletContracts";
import { ToastIcons } from "@/lib/toastIcons";

const receiptLabel: Record<WalletReceipt["status"], string> = {
  review: "Review",
  draft: "Draft",
  posted: "Posted",
  linked: "Already logged",
  dismissed: "Dismissed",
  undone: "Undone",
};

export function WalletMessageReceipt({
  message,
  wallet,
  actor,
  partner,
  partnerName,
  theme,
  shared,
  account,
  categories,
}: {
  message: HubMessage;
  wallet: WalletThread;
  actor: string;
  partner: string | undefined;
  partnerName: string;
  theme: string;
  shared: boolean;
  account: Account | undefined;
  categories: Category[];
}) {
  const [open, setOpen] = useState(false);
  const [match, setMatch] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [retag, setRetag] = useState(false);
  const [category, setCategory] = useState("");
  const [swiped, setSwiped] = useState<"me" | "partner" | null>(null);
  const receiptElement = useRef<HTMLDivElement>(null);
  const receipt = wallet.view?.receipts.find(
    (r) => r.message_id === message.id,
  );
  const text = message.content || "";
  const sourceDate = yyyyMmDd(new Date(message.created_at));
  const marked = extractAmount(text);
  const preview = classifyWalletCapture(text, {
    sharedPayer: shared,
    wallet: marked?.currency
      ? { id: "preview", currency: marked.currency }
      : null,
    categories: [],
    today: sourceDate,
  });
  const eligible =
    !!marked?.currency &&
    (preview.outcome === "post" || preview.outcome === "draft");
  const canTag =
    !!wallet.view?.enabled &&
    shared &&
    eligible &&
    (!receipt || ["draft", "review"].includes(receipt.status));
  useEffect(() => {
    const bubble = receiptElement.current?.parentElement;
    if (!bubble || !canTag) return;
    let origin: Touch | null = null;
    const start = (e: TouchEvent) => {
      const t = e.touches[0];
      origin = t && e.touches.length === 1 && t.clientX > 28 ? t : null;
    };
    const end = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (
        origin &&
        t &&
        Math.abs(t.clientX - origin.clientX) > 56 &&
        Math.abs(t.clientY - origin.clientY) < 24
      ) {
        setSwiped(t.clientX > origin.clientX ? "me" : "partner");
        setOpen(true);
      }
      origin = null;
    };
    bubble.addEventListener("touchstart", start, { passive: true });
    bubble.addEventListener("touchend", end, { passive: true });
    return () => {
      bubble.removeEventListener("touchstart", start);
      bubble.removeEventListener("touchend", end);
    };
  }, [canTag]);
  if (
    message.deleted_at ||
    message.is_hidden_by_me ||
    !wallet.view ||
    (!receipt && (!shared || !wallet.view.enabled || !eligible))
  )
    return null;
  const payer = receipt?.payer_id === actor;
  const pending = receipt?.status === "review" || receipt?.status === "draft";
  async function act(
    action: WalletCommand["action"],
    entry: WalletCommand["entry"],
  ) {
    try {
      const result = await wallet.act(
        message.id,
        receipt?.version ?? 0,
        action,
        entry,
      );
      setOpen(false);
      setMatch(false);
      setSeparate(false);
      setRetag(false);
      if (result && ["assign", "post", "link", "dismiss"].includes(action)) {
        toast.success(receiptLabel[result.status], {
          icon: ToastIcons.update,
          duration: 4000,
          action: {
            label: "Undo",
            onClick: () => {
              void wallet
                .act(message.id, result.version, "undo", {})
                .catch((e) => toast.error(e.message));
            },
          },
        });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Review receipt");
    }
  }
  const assign = (payer_id: string) =>
    act("assign", {
      payer_id,
      amount: preview.amount!,
      currency: preview.currency!,
      date: preview.date,
      time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  const identity = receipt
    ? walletPayerColor(receipt.payer_id, actor, theme)
    : null;
  return (
    <div
      ref={receiptElement}
      className="mt-2 text-xs"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={() => {
          setSwiped(null);
          setOpen(!open);
        }}
        className={`${styles.control} ${styles.badge}`}
        data-payer={identity?.tone}
        aria-expanded={open}
      >
        <ReceiptText size={15} className="shrink-0" aria-hidden />
        {receipt
          ? `${payer ? "You" : partnerName} · ${receiptLabel[receipt.status]}`
          : "Who paid?"}
        <ChevronDown
          size={15}
          className={open ? "shrink-0 rotate-180" : "shrink-0"}
          aria-hidden
        />
      </button>
      {open && (
        <div className={styles.actions}>
          {receipt && (
            <span className={`${styles.wide} ${styles.amount}`}>
              {receipt.amount.toLocaleString()} {receipt.currency}
            </span>
          )}
          {canTag && (!receipt || swiped || retag) && (
            <>
              {swiped !== "partner" && (
                <button
                  type="button"
                  className={styles.control}
                  disabled={wallet.busy}
                  onClick={() => void assign(actor)}
                >
                  Paid by me
                </button>
              )}
              {partner && swiped !== "me" && (
                <button
                  type="button"
                  className={styles.control}
                  disabled={wallet.busy}
                  onClick={() => void assign(partner)}
                >
                  Paid by {partnerName}
                </button>
              )}
            </>
          )}
          {payer && pending && wallet.view.enabled && (
            <>
              {!!receipt.matches?.length && (
                <>
                  <button
                    type="button"
                    className={`${styles.control} wallet-primary`}
                    aria-expanded={match}
                    onClick={() => {
                      setMatch(!match);
                      setSeparate(false);
                    }}
                  >
                    Already logged
                  </button>
                  <button
                    type="button"
                    className={styles.control}
                    aria-expanded={separate}
                    onClick={() => {
                      setSeparate(!separate);
                      setMatch(false);
                    }}
                  >
                    Separate expense
                  </button>
                </>
              )}
              {(!receipt.matches?.length || separate) && (
                <>
                  <select
                    aria-label="Expense category"
                    className={`${styles.control} ${styles.category} ${styles.wide}`}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                  >
                    <option value="">Category</option>
                    {categories
                      .filter((c) => !c.parent_id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    className={`${styles.control} wallet-primary`}
                    disabled={!category || !account || wallet.busy}
                    onClick={() => void act("post", { category_id: category })}
                  >
                    Post
                  </button>
                </>
              )}
              {match &&
                receipt.matches.map((tx) => (
                  <button
                    type="button"
                    className={`${styles.control} ${styles.row} ${styles.wide}`}
                    key={tx.id}
                    disabled={wallet.busy}
                    onClick={() => void act("link", { transaction_id: tx.id })}
                  >
                    <span className="min-w-0">
                      <strong className="block">
                        {tx.description || "Expense"}
                      </strong>
                      <span className="text-xs font-normal">
                        {tx.date} · {receipt.amount} {receipt.currency}
                      </span>
                    </span>
                    <ChevronRight size={16} className="shrink-0" aria-hidden />
                  </button>
                ))}
            </>
          )}
          {canTag && receipt && !swiped && (
            <button
              type="button"
              aria-expanded={retag}
              className={`${styles.control} ${styles.quiet}`}
              onClick={() => setRetag(!retag)}
            >
              Change payer
            </button>
          )}
          {payer && pending && wallet.view.enabled && (
            <button
              type="button"
              className={`${styles.control} ${styles.quiet}`}
              disabled={wallet.busy}
              onClick={() => void act("dismiss", {})}
            >
              Dismiss
            </button>
          )}
          {payer &&
            receipt.transaction_id &&
            (receipt.status === "posted" || receipt.status === "linked") && (
              <a
                className={styles.control}
                href={`/dashboard?openId=${encodeURIComponent(receipt.transaction_id)}`}
              >
                View expense
              </a>
            )}
          {payer &&
            wallet.view.manualReady &&
            (receipt.status === "posted" || receipt.status === "linked") && (
              <button
                type="button"
                className={`${styles.control} ${styles.quiet}`}
                disabled={wallet.busy}
                onClick={() => void act("undo", {})}
              >
                {receipt.status === "linked" ? "Unlink" : "Undo"}
              </button>
            )}
        </div>
      )}
    </div>
  );
}
