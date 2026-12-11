"use client";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { WalletDrafts } from "./DraftsDrawer";

export function WalletReviewTabs({ accountId, accountPicker, children }: {
  accountId: string;
  accountPicker: ReactNode;
  children: ReactNode;
}) {
  const tc = useThemeClasses();
  const tab = useSearchParams()?.get("tab") === "drafts" ? "drafts" : "balance";
  const [visitedDrafts, setVisitedDrafts] = useState(tab === "drafts");

  const selectTab = (next: string) => {
    if (next === tab) return;
    const url = new URL(window.location.href);
    if (next === "drafts") {
      setVisitedDrafts(true);
      url.searchParams.set("tab", "drafts");
    } else {
      url.searchParams.delete("tab");
    }
    window.history.replaceState(null, "", url);
  };

  const trigger = cn(
    "min-h-11 rounded-none border-0 border-b-2 border-transparent text-sm shadow-none",
    "data-[state=active]:border-current data-[state=active]:bg-transparent data-[state=active]:font-semibold data-[state=active]:text-inherit data-[state=active]:shadow-none",
    "dark:data-[state=active]:border-current dark:data-[state=active]:bg-transparent dark:data-[state=active]:text-inherit",
    tc.text,
  );
  return (
    <Tabs value={tab} onValueChange={selectTab} className="min-w-0 gap-4">
      <TabsList aria-label="Wallet review" className={cn("grid h-auto w-full grid-cols-2 rounded-none border-b bg-transparent p-0", tc.border, tc.textHighlight)}>
        <TabsTrigger value="balance" className={trigger}>Balance</TabsTrigger>
        <TabsTrigger value="drafts" className={trigger}>Drafts</TabsTrigger>
      </TabsList>
      <TabsContent value="balance">{children}</TabsContent>
      <TabsContent value="drafts" forceMount hidden={tab !== "drafts"}>
        {(visitedDrafts || tab === "drafts") && (
          <div className="space-y-3">
            {accountPicker}
            <WalletDrafts accountId={accountId} active={tab === "drafts"} />
          </div>
        )}
      </TabsContent>
    </Tabs>
  );
}
