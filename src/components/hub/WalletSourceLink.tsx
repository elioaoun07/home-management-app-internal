"use client";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { useUser } from "@/contexts/UserContext";
import { qk } from "@/lib/queryKeys";
import { ChevronRight, MessageSquare } from "lucide-react";
import styles from "./WalletChat.module.css";

type Source = {
  thread_id: string;
  message_id: string;
  content: string | null;
  created_at: string;
};
function useSource(id: string | null) {
  const viewer = useUser()?.id;
  return useQuery<Source | null>({
    queryKey: qk.walletSource(viewer, id),
    enabled: !!id && !!viewer,
    queryFn: async () => {
      const res = await fetch(
        "/api/hub/wallet?transaction=" + encodeURIComponent(id!),
      );
      if (!res.ok) throw new Error("Source unavailable");
      return (await res.json()).source;
    },
    staleTime: 0,
    refetchOnMount: "always",
    gcTime: 0,
  });
}
export function WalletSourceLink({ transactionId }: { transactionId: string }) {
  const { data } = useSource(transactionId);
  if (!data) return null;
  const query = new URLSearchParams({
    thread: data.thread_id,
    source: transactionId,
  });
  return (
    <a className={`${styles.control} ${styles.row}`} href={"/chat?" + query}>
      <span className="flex items-center gap-2">
        <MessageSquare size={16} aria-hidden />
        View source message
      </span>
      <ChevronRight size={16} className="shrink-0" aria-hidden />
    </a>
  );
}
export function WalletSourceFocus({
  transactionId,
  threadId,
  listed,
}: {
  transactionId: string | null;
  threadId: string;
  listed: string[];
}) {
  const { data, isLoading } = useSource(transactionId);
  const target = data?.thread_id === threadId ? data : null;
  const onScreen = !!target && listed.includes(target.message_id);
  useEffect(() => {
    if (target && onScreen)
      document
        .getElementById("chat-message-" + target.message_id)
        ?.scrollIntoView({ block: "center" });
  }, [target, onScreen]);
  if (!transactionId || isLoading || onScreen) return null;
  if (!target)
    return (
      <p role="status" className={styles.source}>
        Source message unavailable
      </p>
    );
  return (
    <blockquote className={styles.source} aria-label="Source message">
      {target.content}
    </blockquote>
  );
}
