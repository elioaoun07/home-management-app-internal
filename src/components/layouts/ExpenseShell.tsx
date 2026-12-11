"use client";

import TabContainer from "@/components/layouts/TabContainer";
import { WalletReviewLayout } from "@/components/expense/WalletReviewNavigation";
import React from "react";

export default function ExpenseShell({
  children,
}: {
  children: React.ReactNode;
}) {
  return <WalletReviewLayout homePath="/expense" home={<TabContainer />}>{children}</WalletReviewLayout>;
}
