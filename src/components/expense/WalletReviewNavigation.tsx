"use client";

import { useTabSafe } from "@/contexts/TabContext";
import { useUser } from "@/contexts/UserContext";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { useViewMode } from "@/hooks/useViewMode";
import { cn } from "@/lib/utils";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";

export type ExpenseHomePath = "/expense" | "/quick-expense";

type ReviewOrigin = {
  href: string;
  link: HTMLAnchorElement;
  destination: string;
  viewerId?: string;
  preview?: ReactNode;
};

const Navigation = createContext<{
  homePath: ExpenseHomePath;
  origin: { current: ReviewOrigin | null };
  opening: boolean;
  openReview: (from: ReviewOrigin) => void;
  cancelOpen: () => void;
} | null>(null);

export function useWalletReviewOpening() {
  return useContext(Navigation)?.opening ?? false;
}

export function WalletGapLink({ accountId, className, preview, children }: {
  accountId: string;
  className?: string;
  preview?: ReactNode;
  children: ReactNode;
}) {
  const navigation = useContext(Navigation);
  const viewer = useUser();
  const link = useRef<HTMLAnchorElement>(null);
  const homePath = navigation?.homePath ?? "/expense";
  const href = `${homePath}/wallet/${encodeURIComponent(accountId)}`;
  return (
    <Link
      ref={link}
      href={href}
      prefetch
      scroll={false}
      className={className}
      data-wallet-gap-link={accountId}
      onNavigate={event => {
        if (navigation && link.current) {
          event.preventDefault();
          navigation.openReview({
            href: window.location.pathname + window.location.search + window.location.hash,
            link: link.current,
            destination: href,
            preview,
            viewerId: viewer?.id,
          });
        }
      }}
    >
      {children}
    </Link>
  );
}

export function WalletReviewLayout({ homePath, home, children }: {
  homePath: ExpenseHomePath;
  home: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const reviewing = !!pathname?.startsWith(homePath + "/wallet/");
  const [visitedHome, setVisitedHome] = useState(!reviewing);
  const [transitioning, startOpening] = useTransition();
  const [wantsReview, setWantsReview] = useState(false);
  const opening = wantsReview && transitioning && !reviewing;
  const showingReview = opening || reviewing;
  const origin = useRef<ReviewOrigin | null>(null);
  const wasReviewing = useRef(showingReview);
  useEffect(() => {
    const returned = !showingReview && wasReviewing.current;
    wasReviewing.current = showingReview;
    if (!showingReview) setVisitedHome(true);
    const from = origin.current;
    if (!returned || !from) return;
    from.preview = undefined;
    const frame = requestAnimationFrame(() => {
      const link = from.link.isConnected ? from.link : Array.from(
        document.querySelectorAll<HTMLAnchorElement>("[data-wallet-gap-link]"),
      ).find(candidate => candidate.dataset.walletGapLink === from.link.dataset.walletGapLink);
      link?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [showingReview]);

  useEffect(() => {
    if (!opening) return;
    const cancel = () => setWantsReview(false);
    window.addEventListener("popstate", cancel);
    return () => window.removeEventListener("popstate", cancel);
  }, [opening]);

  const openReview = (from: ReviewOrigin) => {
    origin.current = from;
    // Before the first route response, device Back must return to this entry.
    // Replace the reserved history slot when Next commits the actual review.
    window.history.pushState(null, "", from.href);
    setWantsReview(true);
    startOpening(() => router.replace(from.destination, { scroll: false }));
  };
  const cancelOpen = () => {
    setWantsReview(false);
    router.back();
  };

  return (
    <Navigation.Provider value={{ homePath, origin, opening, openReview, cancelOpen }}>
      {(!showingReview || visitedHome) && <div hidden={showingReview} inert={showingReview}>{home}</div>}
      {opening ? <WalletReviewLoading homePath={homePath} /> : reviewing && children}
    </Navigation.Provider>
  );
}

export function WalletReviewLoading({ homePath }: { homePath: ExpenseHomePath }) {
  const navigation = useContext(Navigation);
  const viewer = useUser();
  const pathname = usePathname();
  const theme = useThemeClasses();
  const from = navigation?.origin.current;
  const preview = viewer?.id && viewer.id === from?.viewerId &&
    (navigation?.opening || pathname === from.destination) ? from.preview : null;
  return (
    <WalletReviewScreen homePath={homePath} loading>
      {preview}
      <p role="status" className={cn("px-1 py-3 text-sm", theme.text)}>Loading Wallet…</p>
    </WalletReviewScreen>
  );
}

export function WalletReviewScreen({ homePath, children, loading = false }: {
  homePath: ExpenseHomePath;
  children: ReactNode;
  loading?: boolean;
}) {
  const navigation = useContext(Navigation);
  const router = useRouter();
  const tabs = useTabSafe();
  const { viewMode } = useViewMode();
  const theme = useThemeClasses();
  const title = useRef<HTMLHeadingElement>(null);
  const origin = navigation?.origin;
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
    if (!loading && origin?.current) origin.current.preview = undefined;
  }, [loading, origin]);

  return (
    <main className={cn("wallet-review-page mx-auto w-full max-w-xl px-3 pb-[calc(6rem+env(safe-area-inset-bottom))]", viewMode === "mobile" ? "pt-16 [--wallet-header-offset:4rem]" : "pt-3 [--wallet-header-offset:0px]")}>
      <header className="flex min-h-16 items-center gap-2">
        <Link
          href={navigation?.origin.current?.href ?? homePath}
          replace
          prefetch={false}
          scroll={false}
          aria-label="Back to expense"
          title="Back to expense"
          className={cn("inline-flex size-11 items-center justify-center rounded-lg focus-visible:outline-2", theme.text, theme.bgHover)}
          onNavigate={event => {
            if (navigation?.opening) {
              event.preventDefault();
              navigation.cancelOpen();
            } else if (navigation?.origin.current) {
              event.preventDefault();
              router.back();
            } else if (homePath === "/expense") {
              tabs?.setActiveTab("expense");
            }
          }}
        >
          <ArrowLeft size={19} aria-hidden />
        </Link>
        <h1 ref={title} tabIndex={-1} className={cn("text-lg font-semibold outline-none", theme.textHighlight)}>Wallet review</h1>
      </header>
      {children}
    </main>
  );
}
