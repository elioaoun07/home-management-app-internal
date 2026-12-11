import { WalletGapForm } from "@/components/expense/AccountBalance";
import { WalletReviewScreen, type ExpenseHomePath } from "@/components/expense/WalletReviewNavigation";
import { supabaseServerRSC } from "@/lib/supabase/server";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

export type WalletReviewRouteProps = {
  params: Promise<{ accountId: string }>;
  searchParams?: Promise<{ tab?: string | string[] }>;
};

export async function WalletReviewPage({ accountId, homePath, searchParams }: {
  accountId: string;
  homePath: ExpenseHomePath;
  searchParams?: WalletReviewRouteProps["searchParams"];
}) {
  const supabase = await supabaseServerRSC();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) {
    const path = `${homePath}/wallet/${encodeURIComponent(accountId)}`;
    const tab = (await searchParams)?.tab;
    const destination = tab === "drafts" ? path + "?tab=drafts" : path;
    redirect(`/login?redirect=${encodeURIComponent(destination)}`);
  }
  if (!z.string().uuid().safeParse(accountId).success) notFound();
  return (
    <WalletReviewScreen homePath={homePath}>
      <WalletGapForm accountId={accountId} />
    </WalletReviewScreen>
  );
}
