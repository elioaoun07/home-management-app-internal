import ExpenseForm from "@/components/expense/ExpenseForm";
import { WalletReviewLayout } from "@/components/expense/WalletReviewNavigation";
import type { ReactNode } from "react";

export default function QuickExpenseLayout({ children }: { children: ReactNode }) {
  const home = (
    <div className="container mx-auto max-w-2xl py-6">
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">Quick Expense</h1>
      <ExpenseForm />
    </div>
  );
  return <WalletReviewLayout homePath="/quick-expense" home={home}>{children}</WalletReviewLayout>;
}
