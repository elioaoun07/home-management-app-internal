import { WalletReviewPage, type WalletReviewRouteProps } from "@/components/expense/WalletReviewPage";

export const metadata = { title: "Wallet review" };

export default async function Page({ params, searchParams }: WalletReviewRouteProps) {
  const { accountId } = await params;
  return <WalletReviewPage accountId={accountId} homePath="/quick-expense" searchParams={searchParams} />;
}
