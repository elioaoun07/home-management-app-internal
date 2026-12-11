"use client";
import { MessageSquare, RotateCcw, Wallet } from "lucide-react";
import styles from "./WalletChat.module.css";

export function WalletComposerActions({
  capture,
  pending,
  busy,
  onLog,
  onMessage,
  onRetry,
}: {
  capture: {
    action: "send_post" | "send_draft";
    amount: number;
    currency: string;
    account: string;
  } | null;
  pending: boolean;
  busy: boolean;
  onLog: () => void;
  onMessage: () => void;
  onRetry: () => void;
}) {
  if (!capture && !pending) return null;
  return (
    <div className={styles.composer}>
      {pending && (
        <button
          type="button"
          disabled={busy}
          className={styles.control}
          onClick={onRetry}
        >
          <RotateCcw size={16} aria-hidden /> Pending · Retry
        </button>
      )}
      {capture && (
        <>
          <button
            type="button"
            disabled={busy || pending}
            className={`${styles.control} wallet-primary ${styles.capture}`}
            onClick={onLog}
          >
            <Wallet size={18} className="shrink-0" aria-hidden />
            <span className={styles.captureText}>
              <strong>
                {capture.action === "send_post" ? "Log" : "Draft"}{" "}
                {capture.amount.toLocaleString()} {capture.currency}
              </strong>
              <span className={styles.account}>{capture.account}</span>
            </span>
          </button>
          <button
            type="button"
            disabled={busy}
            className={styles.control}
            onClick={onMessage}
          >
            <MessageSquare size={16} aria-hidden /> Send as message
          </button>
        </>
      )}
    </div>
  );
}
