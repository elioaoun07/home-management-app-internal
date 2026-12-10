"use client";

import InteractiveWorldMap, {
  TripDetailsPanel,
} from "@/components/charts/InteractiveWorldMap";
import {
  ComparisonBar,
  DonutChart,
  MiniBarChart,
  MiniLineChart,
  Sparkline,
} from "@/components/charts/MiniCharts";
import AnalyticsDashboard from "@/components/dashboard-v2/AnalyticsDashboard";
import ReviewDashboard from "@/components/dashboard-v2/ReviewDashboard";
import ReviewV2Dashboard from "@/components/dashboard-v2/ReviewV2Dashboard";
import ReviewV3Dashboard from "@/components/dashboard-v2/ReviewV3Dashboard";
import CategoryDetailView from "@/components/dashboard/CategoryDetailView";
import TransactionDetailModal from "@/components/dashboard/TransactionDetailModal";
import {
  AnimatedNumber,
  AnimatedPercentage,
} from "@/components/ui/animated-number";
import { Card } from "@/components/ui/card";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { usePrivacyBlur } from "@/contexts/PrivacyBlurContext";
import { useTheme } from "@/contexts/ThemeContext";
import { useHouseholdAccounts } from "@/features/accounts/hooks";
import { useDeleteTransaction } from "@/features/transactions/useDashboardTransactions";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { toUsd } from "@/lib/balance-utils";
import { cn } from "@/lib/utils";
import {
  getCurrentSeasonComparison,
  getDailySpending,
  getMonthlySpending,
  getMonthOverMonth,
  getSameMonthLastYear,
  getSeasonalAnalysis,
  getSpendingByCountry,
  getTripTimeline,
  getYearOverYear,
} from "@/lib/utils/comparisonAnalytics";
import { getCategoryIcon } from "@/lib/utils/getCategoryIcon";
import {
  calculateIncomeExpenseSummary,
  getExpenseTransactions,
} from "@/lib/utils/incomeExpense";
import { getTransactionDisplayAmount } from "@/lib/utils/splitBill";
import { useQueryClient } from "@tanstack/react-query";
import { differenceInDays, format, getDay, parseISO, subYears } from "date-fns";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  CalendarDays,
  ChevronDown,
  DollarSign,
  Eye,
  EyeOff,
  Filter,
  Heart,
  Layers,
  Leaf,
  LineChart,
  Mail,
  Pencil,
  PiggyBank,
  Receipt,
  RefreshCw,
  Snowflake,
  Sun,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  User,
  Users,
  Wallet,
  Wind,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type Transaction = {
  id: string;
  date: string;
  category: string | null;
  subcategory: string | null;
  amount: number;
  description: string | null;
  account_id: string;
  inserted_at: string;
  account_name?: string;
  category_color?: string;
  subcategory_color?: string;
  user_theme?: string;
  user_id?: string;
  is_owner?: boolean;
  /** True when this is the partner's private transaction: content is masked
   *  server-side and the amount is blurred, but it still counts in totals. */
  is_masked?: boolean;
  /** True if current user is the collaborator on a completed split transaction */
  is_collaborator?: boolean;
  // Split bill fields
  split_requested?: boolean;
  collaborator_id?: string;
  collaborator_amount?: number;
  collaborator_description?: string;
  split_completed_at?: string;
  total_amount?: number;
  /** Frozen USD value of 1 unit of the account's currency, stamped at insert
   *  time. null/undefined = pre-migration row or USD account; treat as 1. */
  exchange_rate?: number | null;
};

type Props = {
  transactions: Transaction[];
  startDate: string;
  endDate: string;
  currentUserId?: string;
  onDateRangeChange?: (start: string, end: string) => void;
  isRefetching?: boolean;
  monthStartDay?: number;
};

type OwnershipFilter = "all" | "mine" | "partner";
type AccountTypeFilter = "all" | "expense" | "income";
type SortField = "recent" | "date" | "amount" | "category";
type SortOrder = "asc" | "desc";

const getDayName = (dayIndex: number) => {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return days[dayIndex];
};

/** Multi-select dropdown with a fully opaque (non-glass) panel — required per Hard Rule #18 */
function MultiFilterDropdown({
  values,
  onChange,
  options,
  placeholder,
  icon,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  options: string[];
  placeholder: string;
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const tc = useThemeClasses();

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const toggle = (v: string) =>
    onChange(
      values.includes(v) ? values.filter((x) => x !== v) : [...values, v],
    );

  const hasSelection = values.length > 0;
  const label =
    values.length === 0
      ? placeholder
      : values.length === 1
        ? values[0]
        : `${values.length} selected`;

  return (
    <div ref={ref} className="relative flex-1">
      <button
        onClick={() => setOpen(!open)}
        className={cn(
          "w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all",
          hasSelection
            ? `${tc.bgActive} ${tc.textActive}`
            : `neo-card neo-border ${tc.text} hover:bg-white/5`,
        )}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {icon}
          <span className="truncate">{label}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {hasSelection && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onChange([]);
              }}
              className="w-3.5 h-3.5 flex items-center justify-center rounded-full opacity-60 hover:opacity-100 leading-none"
            >
              ×
            </span>
          )}
          <ChevronDown
            className={cn(
              "w-3 h-3 transition-transform duration-200",
              open && "rotate-180",
            )}
          />
        </div>
      </button>

      {open && (
        /* IMPORTANT: solid bgPage — no glass/backdrop-blur on floating panels (Hard Rule #18) */
        <div
          className={cn(
            "absolute top-full left-0 right-0 mt-1 z-50 rounded-xl border shadow-2xl shadow-black/50",
            "overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150",
            tc.bgPage,
            tc.border,
          )}
        >
          <div className="px-3 py-1.5 border-b border-white/8">
            <p className="text-[10px] text-white/35 uppercase tracking-widest">
              {placeholder}
            </p>
          </div>
          <div className="max-h-52 overflow-y-auto py-0.5">
            {options.map((opt) => {
              const isSelected = values.includes(opt);
              return (
                <button
                  key={opt || "unknown"}
                  onClick={() => toggle(opt)}
                  className={cn(
                    "w-full px-3 py-1.5 text-left text-xs transition-colors flex items-center gap-2.5",
                    isSelected
                      ? `${tc.textActive} font-semibold bg-white/5`
                      : "text-white/70 hover:text-white/90 hover:bg-white/5",
                  )}
                >
                  <div
                    className={cn(
                      "w-3.5 h-3.5 rounded border flex items-center justify-center flex-shrink-0 transition-all",
                      isSelected
                        ? `${tc.bgActive} border-transparent`
                        : "border-white/20 bg-transparent",
                    )}
                  >
                    {isSelected && (
                      <span className="text-white text-[8px] font-bold leading-none">
                        ✓
                      </span>
                    )}
                  </div>
                  <span className="truncate">{opt}</span>
                </button>
              );
            })}
          </div>
          {hasSelection && (
            <>
              <div className="h-px bg-white/8" />
              <button
                onClick={() => {
                  onChange([]);
                  setOpen(false);
                }}
                className="w-full px-3 py-1.5 text-left text-[10px] text-white/40 hover:text-white/60 hover:bg-white/5 transition-colors"
              >
                Clear all
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Single-select dropdown — also solid panel per Hard Rule #18 */
function SingleFilterDropdown({
  value,
  onChange,
  options,
  placeholder,
  icon,
}: {
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder: string;
  icon?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const tc = useThemeClasses();

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node))
        setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  return (
    <div ref={ref} className="relative flex-1">
      <button
        onClick={() => setOpen(!open)}
        className={cn(
          "w-full flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all",
          value
            ? `${tc.bgActive} ${tc.textActive}`
            : `neo-card neo-border ${tc.text} hover:bg-white/5`,
        )}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {icon}
          <span className="truncate">{value || placeholder}</span>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {value && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onChange("");
              }}
              className="w-3.5 h-3.5 flex items-center justify-center rounded-full opacity-60 hover:opacity-100 leading-none"
            >
              ×
            </span>
          )}
          <ChevronDown
            className={cn(
              "w-3 h-3 transition-transform duration-200",
              open && "rotate-180",
            )}
          />
        </div>
      </button>

      {open && (
        /* IMPORTANT: solid bgPage — no glass on floating panels (Hard Rule #18) */
        <div
          className={cn(
            "absolute top-full left-0 right-0 mt-1 z-50 rounded-xl border shadow-2xl shadow-black/50",
            "overflow-hidden animate-in fade-in slide-in-from-top-2 duration-150",
            tc.bgPage,
            tc.border,
          )}
        >
          <div className="px-3 py-1.5 border-b border-white/8">
            <p className="text-[10px] text-white/35 uppercase tracking-widest">
              {placeholder}
            </p>
          </div>
          <div className="max-h-52 overflow-y-auto py-0.5">
            <button
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className={cn(
                "w-full px-3 py-1.5 text-left text-xs transition-colors",
                !value
                  ? `${tc.textActive} font-semibold bg-white/5`
                  : "text-white/40 hover:text-white/60 hover:bg-white/5",
              )}
            >
              All
            </button>
            {options.map((opt) => (
              <button
                key={opt || "unknown"}
                onClick={() => {
                  onChange(opt || "");
                  setOpen(false);
                }}
                className={cn(
                  "w-full px-3 py-1.5 text-left text-xs transition-colors flex items-center justify-between gap-2",
                  value === opt
                    ? `${tc.textActive} font-semibold bg-white/5`
                    : "text-white/70 hover:text-white/90 hover:bg-white/5",
                )}
              >
                <span className="truncate">{opt}</span>
                {value === opt && (
                  <span
                    className={cn(
                      "w-1.5 h-1.5 rounded-full flex-shrink-0",
                      tc.bgActive,
                    )}
                  />
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const WebDashboard = memo(function WebDashboard({
  transactions,
  startDate,
  endDate,
  currentUserId,
  onDateRangeChange,
  isRefetching = false,
  monthStartDay,
}: Props) {
  const { theme: currentUserTheme } = useTheme();
  const themeClasses = useThemeClasses();
  const { isBlurred: hideNumbers, toggleBlur: toggleHideNumbers } =
    usePrivacyBlur();
  const queryClient = useQueryClient();
  const deleteMutation = useDeleteTransaction();
  const { data: accounts } = useHouseholdAccounts();

  const [ownershipFilter, setOwnershipFilter] =
    useState<OwnershipFilter>("all");
  const [accountTypeFilter, setAccountTypeFilter] =
    useState<AccountTypeFilter>("expense");
  const [filterCategories, setFilterCategories] = useState<string[]>([]);
  const [filterAccount, setFilterAccount] = useState<string>("");
  const [filterMinAmount, setFilterMinAmount] = useState<number>(0);
  const [filterMaxAmount, setFilterMaxAmount] = useState<number>(0);
  const [filterDescription, setFilterDescription] = useState<string>("");
  const [sortField, setSortField] = useState<SortField>("recent");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const [showFilters, setShowFilters] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedTransaction, setSelectedTransaction] =
    useState<Transaction | null>(null);

  // Deep-link open (Activity card, etc.) — reuse the already-loaded page of
  // transactions when the row is on it; otherwise fetch it directly rather
  // than requiring the caller to know which date range holds it.
  const searchParams = useSearchParams();
  const openId = searchParams.get("openId");
  const openIdConsumedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!openId || openIdConsumedRef.current === openId) return;

    const fromPage = transactions.find((t) => t.id === openId);
    if (fromPage) {
      openIdConsumedRef.current = openId;
      setSelectedTransaction(fromPage);
      return;
    }

    let cancelled = false;
    fetch(`/api/transactions/${openId}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        // GET /api/transactions/[id] answers { transaction: {...} }.
        const t = data?.transaction;
        if (cancelled || !t || openIdConsumedRef.current === openId) return;
        openIdConsumedRef.current = openId;
        setSelectedTransaction({
          id: t.id,
          date: t.date,
          category: t.category ?? null,
          subcategory: t.subcategory ?? null,
          amount: t.amount,
          description: t.description,
          account_id: t.account_id,
          inserted_at: t.inserted_at,
          category_color: t.category_color ?? undefined,
          subcategory_color: t.subcategory_color ?? undefined,
          exchange_rate: t.exchange_rate ?? null,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [openId, transactions]);
  const [categoryDetail, setCategoryDetail] = useState<string | null>(null);
  const [hoveredTransaction, setHoveredTransaction] = useState<string | null>(
    null,
  );
  const [dashboardView, setDashboardView] = useState<
    "overview" | "analytics" | "review" | "review-v2" | "review-v3"
  >("overview");

  // Ref for controlling map zoom from external components
  const zoomToCountryRef = useRef<{
    zoomToCountry: (code: string) => void;
    zoomOut: () => void;
  } | null>(null);

  const hasPendingTransactions = useMemo(
    () => transactions.some((t) => (t as any)._isPending),
    [transactions],
  );

  // Convert every transaction's amount to its frozen USD equivalent using the
  // rate stamped on it at insert time (see accounts.exchange_rate /
  // transactions.exchange_rate). USD accounts and pre-migration rows have no
  // rate and pass through unchanged (toUsd treats null/undefined as 1).
  const usdTransactions = useMemo(
    () =>
      transactions.map((t) =>
        t.exchange_rate != null && t.exchange_rate !== 1
          ? {
              ...t,
              amount: toUsd(t.amount, t.exchange_rate),
              collaborator_amount:
                t.collaborator_amount != null
                  ? toUsd(t.collaborator_amount, t.exchange_rate)
                  : t.collaborator_amount,
            }
          : t,
      ),
    [transactions],
  );

  // ==================== OWNERSHIP FILTERED TRANSACTIONS ====================
  // Apply ownership filter FIRST before any other processing
  // For split bills: "mine" includes transactions where user is owner OR collaborator
  // "partner" shows transactions where user is neither owner nor collaborator
  const ownershipFilteredTransactions = useMemo(() => {
    if (ownershipFilter === "all") return usdTransactions;
    if (ownershipFilter === "mine")
      return usdTransactions.filter(
        (t) => t.is_owner === true || t.is_collaborator === true,
      );
    // Partner filter should include:
    // 1. Transactions owned by partner (!is_owner)
    // 2. Transactions owned by me but split with partner (is_owner && split_completed_at)
    return usdTransactions.filter(
      (t) =>
        t.is_owner === false || (t.is_owner === true && !!t.split_completed_at),
    );
  }, [usdTransactions, ownershipFilter]);

  // ==================== INCOME VS EXPENSE ====================
  const incomeExpenseSummary = useMemo(() => {
    // Map transactions to use the correct display amount for the summary calculation
    const mappedTxs = ownershipFilteredTransactions.map((t) => ({
      ...t,
      amount: getTransactionDisplayAmount(t, ownershipFilter),
    }));

    return calculateIncomeExpenseSummary(mappedTxs, accounts);
  }, [ownershipFilteredTransactions, accounts, ownershipFilter]);

  const savingsRate = useMemo(() => {
    if (incomeExpenseSummary.totalIncome === 0) return 0;
    return (
      (incomeExpenseSummary.netBalance / incomeExpenseSummary.totalIncome) * 100
    );
  }, [incomeExpenseSummary]);

  // Filter transactions based on account type (AFTER ownership filter)
  const typeFilteredTransactions = useMemo(() => {
    if (accountTypeFilter === "all") return ownershipFilteredTransactions;
    return (
      accountTypeFilter === "expense"
        ? getExpenseTransactions(ownershipFilteredTransactions, accounts)
        : incomeExpenseSummary.incomeTransactions
    ) as Transaction[];
  }, [
    ownershipFilteredTransactions,
    accountTypeFilter,
    accounts,
    incomeExpenseSummary.incomeTransactions,
  ]);

  // ==================== END INCOME VS EXPENSE ====================

  const categories = useMemo(() => {
    return Array.from(
      new Set(typeFilteredTransactions.map((t) => t.category).filter(Boolean)),
    );
  }, [typeFilteredTransactions]);

  const categoriesWithColors = useMemo(() => {
    const seen = new Map<string, string>();
    typeFilteredTransactions.forEach((t) => {
      if (t.category && !seen.has(t.category)) {
        seen.set(t.category, t.category_color || "#94a3b8");
      }
    });
    return Array.from(seen.entries())
      .map(([name, color]) => ({ name, color }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [typeFilteredTransactions]);

  const dateChips = useMemo(() => {
    const today = new Date();
    const dow = today.getDay();
    const diff = dow === 0 ? 6 : dow - 1;
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - diff);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    const lastWeekStart = new Date(weekStart);
    lastWeekStart.setDate(weekStart.getDate() - 7);
    const lastWeekEnd = new Date(lastWeekStart);
    lastWeekEnd.setDate(lastWeekStart.getDate() + 6);
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const lastMonthStart = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const lastMonthEnd = new Date(today.getFullYear(), today.getMonth(), 0);
    const yearStart = new Date(today.getFullYear(), 0, 1);
    const yearEnd = new Date(today.getFullYear(), 11, 31);
    const fmt = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return [
      { label: "This Month", start: fmt(monthStart), end: fmt(monthEnd) },
      { label: "Last Month", start: fmt(lastMonthStart), end: fmt(lastMonthEnd) },
      { label: "This Week", start: fmt(weekStart), end: fmt(weekEnd) },
      { label: "Last Week", start: fmt(lastWeekStart), end: fmt(lastWeekEnd) },
      { label: "This Year", start: fmt(yearStart), end: fmt(yearEnd) },
      { label: "All Time", start: "", end: "" },
    ];
  }, []);

  const accountsList = useMemo(() => {
    return Array.from(
      new Set(
        typeFilteredTransactions.map((t) => t.account_name).filter(Boolean),
      ),
    );
  }, [typeFilteredTransactions]);

  // Apply additional filters (category, account) and sorting
  // Note: ownership filter is already applied in ownershipFilteredTransactions
  const filteredTransactions = useMemo(() => {
    let filtered = [...typeFilteredTransactions];

    // Category, account, amount, and description filters
    if (filterCategories.length > 0)
      filtered = filtered.filter((t) =>
        filterCategories.includes(t.category ?? ""),
      );
    if (filterAccount)
      filtered = filtered.filter((t) => t.account_name === filterAccount);
    if (filterMinAmount > 0)
      filtered = filtered.filter((t) => Math.abs(t.amount) >= filterMinAmount);
    if (filterMaxAmount > 0)
      filtered = filtered.filter((t) => Math.abs(t.amount) <= filterMaxAmount);
    if (filterDescription) {
      const search = filterDescription.toLowerCase();
      filtered = filtered.filter((t) =>
        (t.description ?? "").toLowerCase().includes(search),
      );
    }

    filtered.sort((a, b) => {
      let comparison = 0;
      if (sortField === "recent")
        comparison =
          new Date(a.inserted_at).getTime() - new Date(b.inserted_at).getTime();
      else if (sortField === "date")
        comparison = new Date(a.date).getTime() - new Date(b.date).getTime();
      else if (sortField === "amount") {
        const amountA = getTransactionDisplayAmount(a, ownershipFilter);
        const amountB = getTransactionDisplayAmount(b, ownershipFilter);
        comparison = amountA - amountB;
      } else if (sortField === "category")
        comparison = (a.category || "").localeCompare(b.category || "");
      return sortOrder === "asc" ? comparison : -comparison;
    });
    return filtered;
  }, [
    typeFilteredTransactions,
    filterCategories,
    filterAccount,
    filterMinAmount,
    filterMaxAmount,
    filterDescription,
    sortField,
    sortOrder,
    ownershipFilter,
  ]);

  // Map transactions to use display amount for analytics that rely on t.amount
  const mappedFilteredTransactions = useMemo(() => {
    return filteredTransactions.map((t) => ({
      ...t,
      amount: getTransactionDisplayAmount(t, ownershipFilter),
    }));
  }, [filteredTransactions, ownershipFilter]);

  // ==================== ADVANCED ANALYTICS ====================

  // Helper function to get the correct display amount for a transaction based on filter
  // Now imported from @/lib/utils/splitBill
  // const getTransactionDisplayAmount = (t: Transaction, filter: OwnershipFilter): number => { ... }

  const stats = useMemo(() => {
    const total = filteredTransactions.reduce(
      (sum, t) => sum + getTransactionDisplayAmount(t, ownershipFilter),
      0,
    );
    const defaultColor = themeClasses.defaultAccentColor;
    const byCategory = filteredTransactions.reduce(
      (acc, t) => {
        const cat = t.category || "Uncategorized";
        const displayAmount = getTransactionDisplayAmount(t, ownershipFilter);
        acc[cat] = {
          amount: (acc[cat]?.amount || 0) + displayAmount,
          color: t.category_color || defaultColor,
          count: (acc[cat]?.count || 0) + 1,
        };
        return acc;
      },
      {} as Record<string, { amount: number; color: string; count: number }>,
    );

    const topCategory = Object.entries(byCategory).sort(
      (a, b) => b[1].amount - a[1].amount,
    )[0];
    let daysDiff = 1;
    if (startDate && endDate) {
      daysDiff = Math.max(
        1,
        differenceInDays(new Date(endDate), new Date(startDate)) + 1,
      );
    } else if (filteredTransactions.length > 0) {
      const dates = filteredTransactions.map((t) => new Date(t.date).getTime());
      daysDiff = Math.max(
        1,
        Math.round((Math.max(...dates) - Math.min(...dates)) / 86400000) + 1,
      );
    }
    const dailyAvg = total / daysDiff;

    return {
      total,
      count: filteredTransactions.length,
      dailyAvg,
      daysDiff,
      topCategory: topCategory
        ? {
            name: topCategory[0],
            amount: topCategory[1].amount,
            color: topCategory[1].color,
          }
        : null,
      byCategory,
    };
  }, [
    filteredTransactions,
    startDate,
    endDate,
    themeClasses.defaultAccentColor,
    ownershipFilter,
  ]);

  // SPENDING VELOCITY & BURN RATE
  const spendingVelocity = useMemo(() => {
    const today = new Date();
    const hasDateRange = !!startDate && !!endDate;
    const start = hasDateRange
      ? parseISO(startDate)
      : (() => {
          if (filteredTransactions.length === 0) return today;
          const dates = filteredTransactions.map((t) =>
            new Date(t.date).getTime(),
          );
          return new Date(Math.min(...dates));
        })();
    const end = hasDateRange ? parseISO(endDate) : today;
    const daysElapsed = Math.max(1, differenceInDays(today, start) + 1);
    const totalDays = Math.max(1, differenceInDays(end, start) + 1);
    const daysRemaining = Math.max(0, differenceInDays(end, today));

    const dailyBurnRate = stats.total / daysElapsed;
    const projectedTotal = dailyBurnRate * totalDays;

    const last7Days = filteredTransactions.filter((t) => {
      const date = parseISO(t.date);
      return (
        differenceInDays(today, date) <= 7 && differenceInDays(today, date) >= 0
      );
    });
    const prev7Days = filteredTransactions.filter((t) => {
      const date = parseISO(t.date);
      return (
        differenceInDays(today, date) > 7 && differenceInDays(today, date) <= 14
      );
    });

    const last7Total = last7Days.reduce(
      (sum, t) => sum + getTransactionDisplayAmount(t, ownershipFilter),
      0,
    );
    const prev7Total = prev7Days.reduce(
      (sum, t) => sum + getTransactionDisplayAmount(t, ownershipFilter),
      0,
    );
    const weekOverWeekChange =
      prev7Total > 0 ? ((last7Total - prev7Total) / prev7Total) * 100 : 0;

    return {
      dailyBurnRate,
      projectedTotal,
      daysRemaining,
      daysElapsed,
      last7Total,
      prev7Total,
      weekOverWeekChange,
    };
  }, [filteredTransactions, stats.total, startDate, endDate, ownershipFilter]);

  // DAY OF WEEK PATTERN
  const dayOfWeekPattern = useMemo(() => {
    const byDay: Record<number, { total: number; count: number }> = {
      0: { total: 0, count: 0 },
      1: { total: 0, count: 0 },
      2: { total: 0, count: 0 },
      3: { total: 0, count: 0 },
      4: { total: 0, count: 0 },
      5: { total: 0, count: 0 },
      6: { total: 0, count: 0 },
    };
    filteredTransactions.forEach((t) => {
      const day = getDay(parseISO(t.date));
      byDay[day].total += getTransactionDisplayAmount(t, ownershipFilter);
      byDay[day].count += 1;
    });
    const maxTotal = Math.max(...Object.values(byDay).map((d) => d.total), 1);
    const peakDay = Object.entries(byDay).sort(
      (a, b) => b[1].total - a[1].total,
    )[0];
    const lowDay = Object.entries(byDay).sort(
      (a, b) => a[1].total - b[1].total,
    )[0];
    return {
      byDay,
      maxTotal,
      peakDay: { day: Number(peakDay[0]), ...peakDay[1] },
      lowDay: { day: Number(lowDay[0]), ...lowDay[1] },
    };
  }, [filteredTransactions, ownershipFilter]);

  // ANOMALIES
  const anomalies = useMemo(() => {
    const avgAmount = stats.total / Math.max(1, stats.count);
    const stdDev = Math.sqrt(
      filteredTransactions.reduce(
        (sum, t) =>
          sum +
          Math.pow(
            getTransactionDisplayAmount(t, ownershipFilter) - avgAmount,
            2,
          ),
        0,
      ) / Math.max(1, stats.count),
    );
    const threshold = avgAmount + stdDev * 2;
    const unusualTransactions = filteredTransactions
      .filter(
        (t) => getTransactionDisplayAmount(t, ownershipFilter) > threshold,
      )
      .sort(
        (a, b) =>
          getTransactionDisplayAmount(b, ownershipFilter) -
          getTransactionDisplayAmount(a, ownershipFilter),
      )
      .slice(0, 5);
    return { unusualTransactions, threshold, avgAmount };
  }, [filteredTransactions, stats, ownershipFilter]);

  // CATEGORY TRENDS
  const categoryTrends = useMemo(() => {
    const today = new Date();
    const midPoint = new Date(
      today.getTime() -
        (differenceInDays(today, parseISO(startDate)) / 2) *
          24 *
          60 *
          60 *
          1000,
    );
    const firstHalf: Record<string, number> = {};
    const secondHalf: Record<string, number> = {};
    filteredTransactions.forEach((t) => {
      const date = parseISO(t.date);
      const cat = t.category || "Uncategorized";
      const displayAmount = getTransactionDisplayAmount(t, ownershipFilter);
      if (date < midPoint)
        firstHalf[cat] = (firstHalf[cat] || 0) + displayAmount;
      else secondHalf[cat] = (secondHalf[cat] || 0) + displayAmount;
    });
    const trends = Object.keys(stats.byCategory).map((cat) => {
      const first = firstHalf[cat] || 0;
      const second = secondHalf[cat] || 0;
      const change =
        first > 0 ? ((second - first) / first) * 100 : second > 0 ? 100 : 0;
      return {
        category: cat,
        change,
        firstHalf: first,
        secondHalf: second,
        color: stats.byCategory[cat]?.color || "#888",
      };
    });
    const growing = trends
      .filter((t) => t.change > 10)
      .sort((a, b) => b.change - a.change);
    const shrinking = trends
      .filter((t) => t.change < -10)
      .sort((a, b) => a.change - b.change);
    return { growing, shrinking };
  }, [filteredTransactions, stats.byCategory, startDate]);

  // SMART INSIGHTS
  const insights = useMemo(() => {
    const items: {
      icon: any;
      text: string;
      type: "info" | "warning" | "success" | "tip";
    }[] = [];
    items.push({
      icon: CalendarDays,
      text: `Peak spending on ${getDayName(dayOfWeekPattern.peakDay.day)}s ($${dayOfWeekPattern.peakDay.total.toFixed(0)})`,
      type: "info",
    });
    if (Math.abs(spendingVelocity.weekOverWeekChange) > 15) {
      items.push({
        icon:
          spendingVelocity.weekOverWeekChange > 0 ? TrendingUp : TrendingDown,
        text: `${spendingVelocity.weekOverWeekChange > 0 ? "Up" : "Down"} ${Math.abs(spendingVelocity.weekOverWeekChange).toFixed(0)}% vs last week`,
        type: spendingVelocity.weekOverWeekChange > 15 ? "warning" : "success",
      });
    }
    if (spendingVelocity.projectedTotal > stats.total * 1.2) {
      items.push({
        icon: Target,
        text: `On track for $${spendingVelocity.projectedTotal.toFixed(0)} this period`,
        type: "warning",
      });
    }
    if (stats.topCategory && stats.topCategory.amount / stats.total > 0.4) {
      items.push({
        icon: Receipt,
        text: `${stats.topCategory.name} = ${((stats.topCategory.amount / stats.total) * 100).toFixed(0)}% of spending`,
        type: "tip",
      });
    }
    if (categoryTrends.growing.length > 0) {
      items.push({
        icon: TrendingUp,
        text: `${categoryTrends.growing[0].category} up ${categoryTrends.growing[0].change.toFixed(0)}%`,
        type: "warning",
      });
    }
    return items.slice(0, 5);
  }, [dayOfWeekPattern, spendingVelocity, stats, categoryTrends]);

  // ==================== PERIOD COMPARISONS ====================

  // Month over Month
  const monthOverMonth = useMemo(
    () => getMonthOverMonth(mappedFilteredTransactions),
    [mappedFilteredTransactions],
  );

  // Year over Year
  const yearOverYear = useMemo(
    () => getYearOverYear(mappedFilteredTransactions),
    [mappedFilteredTransactions],
  );

  // Same Month Last Year (Nov 2025 vs Nov 2024)
  const sameMonthLastYear = useMemo(
    () => getSameMonthLastYear(mappedFilteredTransactions),
    [mappedFilteredTransactions],
  );

  // Season comparison
  const seasonComparison = useMemo(
    () => getCurrentSeasonComparison(mappedFilteredTransactions),
    [mappedFilteredTransactions],
  );

  // Seasonal analysis
  const seasonalAnalysis = useMemo(
    () => getSeasonalAnalysis(mappedFilteredTransactions),
    [mappedFilteredTransactions],
  );

  // ==================== TIME SERIES DATA ====================

  // Daily spending for last 30 days
  const dailySpending = useMemo(
    () => getDailySpending(filteredTransactions, 30),
    [filteredTransactions],
  );

  // Monthly spending for last 12 months
  const monthlySpending = useMemo(
    () => getMonthlySpending(filteredTransactions, 12),
    [filteredTransactions],
  );

  // ==================== TRIP / TRAVEL ANALYTICS ====================

  // Spending by country (location comes from accounts)
  const countrySpending = useMemo(
    () => getSpendingByCountry(filteredTransactions, accounts),
    [filteredTransactions, accounts],
  );

  // Trip timeline (based on accounts with country_code)
  const tripTimeline = useMemo(
    () => getTripTimeline(filteredTransactions, accounts),
    [filteredTransactions, accounts],
  );

  // ==================== END ANALYTICS ====================

  const hasActiveFilters =
    filterCategories.length > 0 ||
    filterAccount ||
    filterMinAmount > 0 ||
    filterMaxAmount > 0 ||
    filterDescription.length > 0 ||
    ownershipFilter !== "all" ||
    accountTypeFilter !== "expense";

  const clearFilters = () => {
    setFilterCategories([]);
    setFilterAccount("");
    setFilterMinAmount(0);
    setFilterMaxAmount(0);
    setFilterDescription("");
    setOwnershipFilter("all");
    setAccountTypeFilter("expense");
  };

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["transactions"],
          refetchType: "active",
        }),
        queryClient.invalidateQueries({ queryKey: ["account-balance"] }),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleDelete = (id: string) => {
    deleteMutation.mutate(id, {
      onError: () => toast.error("Failed to delete transaction"),
    });
  };

  const handleCategoryClick = (categoryName: string) =>
    setCategoryDetail(categoryName);

  if (categoryDetail) {
    // Apply all filters to category detail view (ownership + account type + category)
    let categoryTxs = typeFilteredTransactions.filter(
      (t) => t.category === categoryDetail,
    );
    // Also apply ownership filter
    if (ownershipFilter === "mine") {
      categoryTxs = categoryTxs.filter(
        (t) => t.is_owner === true || t.is_collaborator === true,
      );
    } else if (ownershipFilter === "partner") {
      // Partner filter should include:
      // 1. Transactions owned by partner (!is_owner)
      // 2. Transactions owned by me but split with partner (is_owner && split_completed_at)
      categoryTxs = categoryTxs.filter(
        (t) =>
          t.is_owner === false ||
          (t.is_owner === true && !!t.split_completed_at),
      );
    }
    const totalAmount = categoryTxs.reduce(
      (sum, t) => sum + getTransactionDisplayAmount(t, ownershipFilter),
      0,
    );
    const categoryColor = categoryTxs.find(
      (t) => t.category_color,
    )?.category_color;
    return (
      <div className={`min-h-full ${themeClasses.pageBg}`}>
        <CategoryDetailView
          category={categoryDetail}
          categoryColor={categoryColor}
          transactions={categoryTxs}
          totalAmount={totalAmount}
          ownershipFilter={ownershipFilter}
          onBack={() => setCategoryDetail(null)}
          onTransactionClick={setSelectedTransaction}
        />
        {selectedTransaction && (
          <TransactionDetailModal
            transaction={selectedTransaction}
            onClose={() => setSelectedTransaction(null)}
            onSave={() => setSelectedTransaction(null)}
            onDelete={() => setSelectedTransaction(null)}
            currentUserId={currentUserId}
          />
        )}
      </div>
    );
  }

  return (
    <div
      className={`min-h-full ${themeClasses.pageBg}`}
      data-private={hideNumbers}
    >
      <style>{`
        [data-private="true"] .tabular-nums { filter: blur(8px); transition: filter 0.2s; user-select: none; }
        [data-private="false"] .tabular-nums { filter: none; transition: filter 0.2s; }
      `}</style>
      {/* Loading indicator - subtle animated bar at top */}
      {isRefetching && (
        <div className="fixed top-0 left-0 right-0 z-50 h-0.5 bg-slate-800 overflow-hidden">
          <div
            className="h-full w-1/3 bg-gradient-to-r from-cyan-500 to-emerald-500 animate-[loading_1s_ease-in-out_infinite]"
            style={{ animation: "loading 1s ease-in-out infinite" }}
          />
          <style>{`
            @keyframes loading {
              0% { transform: translateX(-100%); }
              100% { transform: translateX(400%); }
            }
          `}</style>
        </div>
      )}
      {/* Header */}
      <div
        className={`sticky top-0 z-20 ${themeClasses.headerGradient} backdrop-blur-xl border-b border-white/5`}
      >
        <div className="max-w-7xl mx-auto">
          {/* Ownership Filter Row */}
          <div className="flex items-center justify-center py-2 border-b border-white/5">
            <div className="flex items-center gap-1 p-1 rounded-xl neo-card">
              {[
                {
                  id: "mine" as const,
                  icon: User,
                  label: "Me",
                  colorKey: "me" as const,
                },
                {
                  id: "all" as const,
                  icon: Users,
                  label: "Both",
                  colorKey: "both" as const,
                },
                {
                  id: "partner" as const,
                  icon: Heart,
                  label: "Partner",
                  colorKey: "partner" as const,
                },
              ].map((item) => {
                const isActive = ownershipFilter === item.id;
                const meColor =
                  currentUserTheme === "pink"
                    ? "text-pink-400"
                    : "text-blue-400";
                const meBg =
                  currentUserTheme === "pink"
                    ? "bg-pink-500/15"
                    : "bg-blue-500/15";
                const pColor =
                  currentUserTheme === "pink"
                    ? "text-blue-400"
                    : "text-pink-400";
                const pBg =
                  currentUserTheme === "pink"
                    ? "bg-blue-500/15"
                    : "bg-pink-500/15";
                const activeClass =
                  item.colorKey === "me"
                    ? `${meBg} ${meColor}`
                    : item.colorKey === "partner"
                      ? `${pBg} ${pColor}`
                      : `${themeClasses.bgActive} ${themeClasses.textActive}`;
                return (
                  <button
                    key={item.id}
                    onClick={() => setOwnershipFilter(item.id)}
                    className={cn(
                      "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all",
                      isActive
                        ? activeClass
                        : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                    )}
                  >
                    <item.icon className="w-3.5 h-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Account Type Filter Row */}
          <div className="flex items-center justify-center py-2 border-b border-white/5">
            <div className="flex items-center gap-1 p-1 rounded-xl neo-card">
              {[
                {
                  id: "expense" as const,
                  icon: ArrowDownCircle,
                  label: "Expenses",
                  color: "text-red-400",
                },
                {
                  id: "all" as const,
                  icon: Wallet,
                  label: "All",
                  color: "text-slate-400",
                },
                {
                  id: "income" as const,
                  icon: ArrowUpCircle,
                  label: "Income",
                  color: "text-emerald-400",
                },
              ].map((item) => (
                <button
                  key={item.id}
                  onClick={() => setAccountTypeFilter(item.id)}
                  className={cn(
                    "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all",
                    accountTypeFilter === item.id
                      ? `${themeClasses.bgActive} ${item.color}`
                      : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                  )}
                >
                  <item.icon className="w-3.5 h-3.5" />
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between px-4 py-1.5">
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleRefresh}
                disabled={isRefreshing || hasPendingTransactions}
                className={cn(
                  "p-1.5 rounded-lg neo-card transition-all",
                  isRefreshing && "animate-spin",
                )}
              >
                <RefreshCw className={cn("w-3.5 h-3.5", themeClasses.text)} />
              </button>
              <button
                onClick={toggleHideNumbers}
                className={cn(
                  "p-1.5 rounded-lg neo-card transition-all",
                  hideNumbers && `${themeClasses.bgActive}`,
                )}
                title={hideNumbers ? "Show numbers" : "Hide numbers"}
              >
                {hideNumbers ? (
                  <EyeOff
                    className={cn("w-3.5 h-3.5", themeClasses.textActive)}
                  />
                ) : (
                  <Eye className={cn("w-3.5 h-3.5", themeClasses.text)} />
                )}
              </button>
            </div>

            {/* View Toggle */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg neo-card">
              <button
                onClick={() => setDashboardView("overview")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                  dashboardView === "overview"
                    ? "neo-gradient text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                )}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Overview
              </button>
              <button
                onClick={() => setDashboardView("analytics")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                  dashboardView === "analytics"
                    ? "neo-gradient text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                )}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                Analytics
              </button>
              <button
                onClick={() => setDashboardView("review")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                  dashboardView === "review"
                    ? "neo-gradient text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                )}
              >
                <LineChart className="w-3.5 h-3.5" />
                Review
              </button>
              <button
                onClick={() => setDashboardView("review-v2")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                  dashboardView === "review-v2"
                    ? "neo-gradient text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                )}
              >
                <Target className="w-3.5 h-3.5" />
                Review v2
              </button>
              <button
                onClick={() => setDashboardView("review-v3")}
                className={cn(
                  "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
                  dashboardView === "review-v3"
                    ? "neo-gradient text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-300 hover:bg-white/5",
                )}
              >
                <Layers className="w-3.5 h-3.5" />
                Review v3
              </button>
            </div>

            <button
              onClick={() => setShowFilters(!showFilters)}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-all",
                showFilters || filterMinAmount > 0 || filterMaxAmount > 0 || !!filterDescription || !!filterAccount
                  ? `${themeClasses.bgActive} ${themeClasses.textActive}`
                  : `neo-card ${themeClasses.text} hover:bg-white/5`,
              )}
            >
              <Filter className="w-3.5 h-3.5" />
              Filters
            </button>
          </div>

          {/* Date chips — always visible */}
          <div className="flex items-center gap-1.5 px-4 pb-2.5 pt-1 overflow-x-auto [&::-webkit-scrollbar]:hidden">
            {dateChips.map((chip) => {
              const isActive = startDate === chip.start && endDate === chip.end;
              return (
                <button
                  key={chip.label}
                  onClick={() => onDateRangeChange?.(chip.start, chip.end)}
                  className={cn(
                    "flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap",
                    isActive
                      ? "neo-gradient text-white"
                      : `neo-card ${themeClasses.text} hover:bg-white/5`,
                  )}
                >
                  {chip.label}
                </button>
              );
            })}
            {!dateChips.some((c) => c.start === startDate && c.end === endDate) && (
              <button
                className="flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium neo-gradient text-white whitespace-nowrap"
                onClick={() => setShowFilters(true)}
              >
                Custom
              </button>
            )}
          </div>

          {/* Category chips — always visible */}
          {categoriesWithColors.length > 0 && (
            <div className="flex items-center gap-1.5 px-4 pb-3 overflow-x-auto [&::-webkit-scrollbar]:hidden">
              <button
                onClick={() => setFilterCategories([])}
                className={cn(
                  "flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap",
                  filterCategories.length === 0
                    ? "neo-gradient text-white"
                    : `neo-card ${themeClasses.text} hover:bg-white/5`,
                )}
              >
                All
              </button>
              {categoriesWithColors.map(({ name, color }) => {
                const isSelected = filterCategories.includes(name);
                return (
                  <button
                    key={name}
                    onClick={() =>
                      setFilterCategories(
                        isSelected
                          ? filterCategories.filter((c) => c !== name)
                          : [...filterCategories, name],
                      )
                    }
                    className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition-colors whitespace-nowrap"
                    style={
                      isSelected
                        ? {
                            backgroundColor: `${color}20`,
                            color,
                            border: `1px solid ${color}45`,
                          }
                        : {
                            backgroundColor: "rgba(255,255,255,0.04)",
                            color: "rgba(255,255,255,0.45)",
                            border: "1px solid rgba(255,255,255,0.08)",
                          }
                    }
                  >
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{
                        backgroundColor: isSelected ? color : "rgba(255,255,255,0.25)",
                      }}
                    />
                    {name}
                  </button>
                );
              })}
            </div>
          )}

          {showFilters && (
            <div className="px-4 pb-3 space-y-3 animate-in slide-in-from-top-2 duration-200 border-t border-white/5">
              {/* Custom date range */}
              <div className="pt-3">
                <DateRangePicker
                  startDate={startDate}
                  endDate={endDate}
                  onDateRangeChange={(start, end) =>
                    onDateRangeChange?.(start, end)
                  }
                />
              </div>
              <div className="flex gap-2">
                <SingleFilterDropdown
                  value={filterAccount}
                  onChange={setFilterAccount}
                  options={accountsList as string[]}
                  placeholder="All Accounts"
                />
              </div>
              {/* Amount range filter */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-white/40 uppercase tracking-wider flex-shrink-0">
                  Amount
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  min={0}
                  step={10}
                  value={filterMinAmount || ""}
                  onChange={(e) =>
                    setFilterMinAmount(Number(e.target.value) || 0)
                  }
                  placeholder="Min"
                  className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 placeholder:text-white/20 focus:outline-none focus:border-white/20 transition-colors"
                />
                <span className="text-white/20 text-xs">–</span>
                <input
                  type="text"
                  inputMode="decimal"
                  min={0}
                  step={10}
                  value={filterMaxAmount || ""}
                  onChange={(e) =>
                    setFilterMaxAmount(Number(e.target.value) || 0)
                  }
                  placeholder="Max"
                  className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 placeholder:text-white/20 focus:outline-none focus:border-white/20 transition-colors"
                />
                {(filterMinAmount > 0 || filterMaxAmount > 0) && (
                  <button
                    onClick={() => {
                      setFilterMinAmount(0);
                      setFilterMaxAmount(0);
                    }}
                    className="text-[10px] text-white/40 hover:text-white/60 transition-colors flex-shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>
              {/* Description search */}
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-white/40 uppercase tracking-wider flex-shrink-0">
                  Search
                </span>
                <input
                  type="text"
                  value={filterDescription}
                  onChange={(e) => setFilterDescription(e.target.value)}
                  placeholder="Search descriptions…"
                  className="flex-1 px-2.5 py-1.5 rounded-lg text-xs bg-white/5 border border-white/10 text-white/80 placeholder:text-white/20 focus:outline-none focus:border-white/20 transition-colors"
                />
                {filterDescription && (
                  <button
                    onClick={() => setFilterDescription("")}
                    className="text-[10px] text-white/40 hover:text-white/60 transition-colors flex-shrink-0"
                  >
                    Clear
                  </button>
                )}
              </div>
              {/* Clear all */}
              {(filterMinAmount > 0 || filterMaxAmount > 0 || !!filterDescription || !!filterAccount) && (
                <button
                  onClick={() => {
                    setFilterMinAmount(0);
                    setFilterMaxAmount(0);
                    setFilterDescription("");
                    setFilterAccount("");
                  }}
                  className="w-full text-center text-[10px] text-white/30 hover:text-white/60 transition-colors py-1 uppercase tracking-wider"
                >
                  Clear All
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Analytics View */}
      {dashboardView === "analytics" && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          <AnalyticsDashboard
            ownershipFilter={ownershipFilter}
            accountTypeFilter={accountTypeFilter}
            startDate={startDate}
            endDate={endDate}
            transactions={filteredTransactions}
          />
        </div>
      )}

      {/* Review View */}
      {dashboardView === "review" && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          <ReviewDashboard
            transactions={ownershipFilteredTransactions}
            startDate={startDate}
            endDate={endDate}
            ownershipFilter={ownershipFilter}
            filterCategories={filterCategories}
            filterAccount={filterAccount}
            filterMinAmount={filterMinAmount}
            onCategoryClick={(cat) => {
              setFilterCategories((prev) =>
                prev.includes(cat)
                  ? prev.filter((c) => c !== cat)
                  : [...prev, cat],
              );
              setShowFilters(true);
            }}
          />
        </div>
      )}

      {/* Review v2 View */}
      {dashboardView === "review-v2" && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          <ReviewV2Dashboard
            transactions={ownershipFilteredTransactions}
            startDate={startDate}
            endDate={endDate}
            ownershipFilter={ownershipFilter}
            filterCategories={filterCategories}
            filterAccount={filterAccount}
            filterMinAmount={filterMinAmount}
            currentUserId={currentUserId}
            onDateRangeChange={onDateRangeChange}
            monthStartDay={monthStartDay}
            filtersOpen={showFilters}
            onCategoryClick={(cat) => {
              setFilterCategories((prev) =>
                prev.includes(cat)
                  ? prev.filter((c) => c !== cat)
                  : [...prev, cat],
              );
              setShowFilters(true);
            }}
          />
        </div>
      )}

      {/* Review v3 View (experimental — Insight · Monthly · Categories) */}
      {dashboardView === "review-v3" && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          <ReviewV3Dashboard
            transactions={ownershipFilteredTransactions}
            startDate={startDate}
            endDate={endDate}
            ownershipFilter={ownershipFilter}
            currentUserId={currentUserId}
            onDateRangeChange={onDateRangeChange}
            filtersOpen={showFilters}
            filterCategories={filterCategories}
          />
        </div>
      )}

      {/* Main Content */}
      {dashboardView === "overview" && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          {/* Row 1: Key Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <Card className="neo-card p-4 bg-gradient-to-br from-red-500/10 to-transparent">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-red-500/20">
                  <DollarSign className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <p className="text-xs text-red-300/70">Total Spent</p>
                  <p className="text-2xl font-bold text-red-400 tabular-nums">
                    <AnimatedNumber
                      value={stats.total}
                      prefix="$"
                      decimals={0}
                    />
                  </p>
                </div>
              </div>
            </Card>
            <Card className="neo-card p-4 bg-gradient-to-br from-emerald-500/10 to-transparent">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-emerald-500/20">
                  <PiggyBank className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <p className="text-xs text-emerald-300/70">Savings Rate</p>
                  <p
                    className={cn(
                      "text-2xl font-bold tabular-nums",
                      savingsRate >= 20
                        ? "text-emerald-400"
                        : savingsRate >= 10
                          ? "text-amber-400"
                          : "text-red-400",
                    )}
                  >
                    <AnimatedNumber
                      value={savingsRate}
                      suffix="%"
                      decimals={0}
                    />
                  </p>
                </div>
              </div>
            </Card>
            <Card className="neo-card p-4 bg-gradient-to-br from-violet-500/10 to-transparent">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-violet-500/20">
                  {spendingVelocity.weekOverWeekChange >= 0 ? (
                    <TrendingUp className="w-5 h-5 text-violet-400" />
                  ) : (
                    <TrendingDown className="w-5 h-5 text-violet-400" />
                  )}
                </div>
                <div>
                  <p className="text-xs text-violet-300/70">vs Last Week</p>
                  <p
                    className={cn(
                      "text-2xl font-bold tabular-nums",
                      spendingVelocity.weekOverWeekChange > 10
                        ? "text-red-400"
                        : spendingVelocity.weekOverWeekChange < -10
                          ? "text-emerald-400"
                          : "text-violet-400",
                    )}
                  >
                    <AnimatedPercentage
                      value={spendingVelocity.weekOverWeekChange}
                      showSign={true}
                    />
                  </p>
                </div>
              </div>
            </Card>
            <Card className="neo-card p-4 bg-gradient-to-br from-amber-500/10 to-transparent">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-amber-500/20">
                  <Target className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <p className="text-xs text-amber-300/70">Top Category</p>
                  <div className="flex items-baseline gap-2">
                    <p className="text-lg font-bold text-amber-400 truncate max-w-[100px]">
                      {stats.topCategory?.name || "N/A"}
                    </p>
                    <span className="text-sm text-amber-400/70 tabular-nums">
                      {stats.total > 0
                        ? Math.round(
                            ((stats.topCategory?.amount || 0) / stats.total) *
                              100,
                          )
                        : 0}
                      %
                    </span>
                  </div>
                </div>
              </div>
            </Card>
          </div>

          {/* Income vs Expense Widget */}
          <Card className="neo-card p-6 mb-4 bg-gradient-to-br from-[#0f1d2e] to-[#1a2942]">
            <h3
              className={`text-sm font-semibold mb-4 ${themeClasses.headerText} flex items-center gap-2`}
            >
              <PiggyBank className="w-4 h-4" />
              Income vs Expenses
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Income */}
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-xl bg-emerald-500/20">
                  <ArrowUpCircle className="w-6 h-6 text-emerald-400" />
                </div>
                <div>
                  <p className="text-xs text-emerald-300/70">Total Income</p>
                  <p className="text-2xl font-bold text-emerald-400 tabular-nums">
                    <AnimatedNumber
                      value={incomeExpenseSummary.totalIncome}
                      prefix="$"
                      decimals={0}
                    />
                  </p>
                  <p className="text-xs text-slate-400">
                    {incomeExpenseSummary.incomeTransactions.length}{" "}
                    transactions
                  </p>
                </div>
              </div>

              {/* Expenses */}
              <div className="flex items-center gap-3">
                <div className="p-3 rounded-xl bg-red-500/20">
                  <ArrowDownCircle className="w-6 h-6 text-red-400" />
                </div>
                <div>
                  <p className="text-xs text-red-300/70">Total Expenses</p>
                  <p className="text-2xl font-bold text-red-400 tabular-nums">
                    <AnimatedNumber
                      value={incomeExpenseSummary.totalExpense}
                      prefix="$"
                      decimals={0}
                    />
                  </p>
                  <p className="text-xs text-slate-400">
                    {incomeExpenseSummary.expenseTransactions.length}{" "}
                    transactions
                  </p>
                </div>
              </div>

              {/* Net Balance / Savings */}
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    "p-3 rounded-xl",
                    incomeExpenseSummary.netBalance >= 0
                      ? "bg-cyan-500/20"
                      : "bg-amber-500/20",
                  )}
                >
                  <PiggyBank
                    className={cn(
                      "w-6 h-6",
                      incomeExpenseSummary.netBalance >= 0
                        ? "text-cyan-400"
                        : "text-amber-400",
                    )}
                  />
                </div>
                <div>
                  <p
                    className={cn(
                      "text-xs",
                      incomeExpenseSummary.netBalance >= 0
                        ? "text-cyan-300/70"
                        : "text-amber-300/70",
                    )}
                  >
                    Net{" "}
                    {incomeExpenseSummary.netBalance >= 0
                      ? "Savings"
                      : "Deficit"}
                  </p>
                  <p
                    className={cn(
                      "text-2xl font-bold tabular-nums",
                      incomeExpenseSummary.netBalance >= 0
                        ? "text-cyan-400"
                        : "text-amber-400",
                    )}
                  >
                    <AnimatedNumber
                      value={Math.abs(incomeExpenseSummary.netBalance)}
                      prefix="$"
                      decimals={0}
                    />
                  </p>
                  <p className="text-xs text-slate-400 tabular-nums">
                    <AnimatedNumber
                      value={savingsRate >= 0 ? savingsRate : 0}
                      decimals={1}
                      suffix="% savings rate"
                    />
                  </p>
                </div>
              </div>
            </div>

            {/* Visual Bar */}
            <div className="mt-4">
              <div className="flex items-center gap-2 mb-1">
                <span className="text-xs text-emerald-400">Income</span>
                <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400"
                    style={{
                      width: `${incomeExpenseSummary.totalIncome > 0 ? 100 : 0}%`,
                    }}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-red-400">Expenses</span>
                <div className="flex-1 h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-red-500 to-red-400"
                    style={{
                      width: `${
                        incomeExpenseSummary.totalIncome > 0
                          ? (incomeExpenseSummary.totalExpense /
                              incomeExpenseSummary.totalIncome) *
                            100
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            </div>
          </Card>

          {/* Insights Bar */}
          {insights.length > 0 && (
            <div className="mb-4 flex gap-3 overflow-x-auto pb-2 scrollbar-thin">
              {insights.map((insight, i) => (
                <div
                  key={i}
                  className={cn(
                    "flex items-center gap-2 px-3 py-2 rounded-xl neo-card min-w-fit",
                    insight.type === "warning" && "border border-amber-500/30",
                    insight.type === "success" &&
                      "border border-emerald-500/30",
                    insight.type === "tip" && "border border-violet-500/30",
                  )}
                >
                  <insight.icon
                    className={cn(
                      "w-4 h-4 flex-shrink-0",
                      insight.type === "warning" && "text-amber-400",
                      insight.type === "success" && "text-emerald-400",
                      insight.type === "tip" && "text-violet-400",
                      insight.type === "info" && themeClasses.text,
                    )}
                  />
                  <span className="text-xs text-slate-300 whitespace-nowrap">
                    {insight.text}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Row 2: Analytics Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            {/* Categories */}
            <Card className="neo-card p-4 lg:col-span-1">
              <h3
                className={`text-sm font-semibold mb-3 ${themeClasses.headerText}`}
              >
                Spending by Category
              </h3>
              <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                {Object.entries(stats.byCategory)
                  .sort((a, b) => b[1].amount - a[1].amount)
                  .slice(0, 8)
                  .map(([cat, data]) => {
                    const percentage = (data.amount / stats.total) * 100;
                    return (
                      <button
                        key={cat}
                        onClick={() => handleCategoryClick(cat)}
                        className="w-full group hover:-translate-y-0.5 transition-transform duration-200"
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span
                            className="text-xs font-medium truncate"
                            style={{ color: data.color }}
                          >
                            {cat}
                          </span>
                          <span className="text-xs font-semibold text-slate-300 tabular-nums">
                            ${data.amount.toFixed(0)}
                          </span>
                        </div>
                        <div
                          className={`h-1.5 ${themeClasses.surfaceBgMuted} rounded-full overflow-hidden`}
                        >
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${percentage}%`,
                              backgroundColor: data.color,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
              </div>
            </Card>

            {/* Day of Week */}
            <Card className="neo-card p-4">
              <h3
                className={`text-sm font-semibold mb-3 ${themeClasses.headerText}`}
              >
                Spending by Day
              </h3>
              <div className="grid grid-cols-7 gap-1.5">
                {[0, 1, 2, 3, 4, 5, 6].map((day) => {
                  const data = dayOfWeekPattern.byDay[day];
                  const intensity = data.total / dayOfWeekPattern.maxTotal;
                  const isPeak = day === dayOfWeekPattern.peakDay.day;
                  return (
                    <div key={day} className="flex flex-col items-center">
                      <span className="text-[10px] text-slate-500 mb-1">
                        {getDayName(day)}
                      </span>
                      <div
                        className={cn(
                          "w-full aspect-square rounded-lg flex items-center justify-center text-xs font-medium",
                          isPeak && "ring-2 ring-amber-400/50",
                        )}
                        style={{
                          backgroundColor: `rgba(59, 130, 246, ${0.1 + intensity * 0.5})`,
                          color:
                            intensity > 0.5 ? "white" : "rgb(148, 163, 184)",
                        }}
                      >
                        ${data.total.toFixed(0)}
                      </div>
                      <span className="text-[10px] text-slate-500 mt-0.5">
                        {data.count}tx
                      </span>
                    </div>
                  );
                })}
              </div>
              <div className="mt-3 pt-2 border-t border-white/5 flex justify-between text-xs">
                <span className="text-slate-400">
                  Peak:{" "}
                  <span className="text-amber-400 font-medium">
                    {getDayName(dayOfWeekPattern.peakDay.day)}
                  </span>
                </span>
                <span className="text-slate-400">
                  Low:{" "}
                  <span className="text-emerald-400 font-medium">
                    {getDayName(dayOfWeekPattern.lowDay.day)}
                  </span>
                </span>
              </div>
            </Card>

            {/* Category Trends */}
            <Card className="neo-card p-4">
              <h3
                className={`text-sm font-semibold mb-3 ${themeClasses.headerText}`}
              >
                Category Trends
              </h3>
              <div className="space-y-3">
                {categoryTrends.growing.length > 0 && (
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <TrendingUp className="w-3.5 h-3.5 text-red-400" />
                      <span className="text-xs text-red-400 font-medium">
                        Growing
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {categoryTrends.growing.slice(0, 3).map((t) => (
                        <div
                          key={t.category}
                          className="flex items-center justify-between"
                        >
                          <span
                            className="text-xs truncate"
                            style={{ color: t.color }}
                          >
                            {t.category}
                          </span>
                          <span className="text-xs text-red-400 font-medium">
                            +{t.change.toFixed(0)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {categoryTrends.shrinking.length > 0 && (
                  <div>
                    <div className="flex items-center gap-1.5 mb-2">
                      <TrendingDown className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-xs text-emerald-400 font-medium">
                        Shrinking
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {categoryTrends.shrinking.slice(0, 3).map((t) => (
                        <div
                          key={t.category}
                          className="flex items-center justify-between"
                        >
                          <span
                            className="text-xs truncate"
                            style={{ color: t.color }}
                          >
                            {t.category}
                          </span>
                          <span className="text-xs text-emerald-400 font-medium">
                            {t.change.toFixed(0)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {categoryTrends.growing.length === 0 &&
                  categoryTrends.shrinking.length === 0 && (
                    <p className="text-xs text-slate-500 text-center py-4">
                      No significant trends
                    </p>
                  )}
              </div>
            </Card>
          </div>

          {/* Row 3: Projection & Anomalies */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
            <Card className="neo-card p-4">
              <h3
                className={`text-sm font-semibold mb-3 ${themeClasses.headerText}`}
              >
                Spending Projection
              </h3>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">Current Total</span>
                  <span className="text-lg font-bold text-red-400 tabular-nums">
                    <AnimatedNumber
                      value={stats.total}
                      prefix="$"
                      decimals={0}
                    />
                  </span>
                </div>
                <div className="h-3 bg-slate-800 rounded-full overflow-hidden relative">
                  <div
                    className="h-full bg-gradient-to-r from-red-500 to-red-400 rounded-full transition-all duration-500"
                    style={{
                      width: `${Math.min(100, (stats.total / spendingVelocity.projectedTotal) * 100)}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">
                    Projected Total
                  </span>
                  <span className="text-lg font-bold text-amber-400 tabular-nums">
                    <AnimatedNumber
                      value={spendingVelocity.projectedTotal}
                      prefix="$"
                      decimals={0}
                    />
                  </span>
                </div>
                <div className="pt-2 border-t border-white/5 grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-slate-500">Days Elapsed</p>
                    <p className="text-sm font-semibold text-slate-300 tabular-nums">
                      <AnimatedNumber
                        value={spendingVelocity.daysElapsed}
                        decimals={0}
                      />
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">Days Left</p>
                    <p className="text-sm font-semibold text-slate-300 tabular-nums">
                      <AnimatedNumber
                        value={spendingVelocity.daysRemaining}
                        decimals={0}
                      />
                    </p>
                  </div>
                </div>
              </div>
            </Card>

            <Card className="neo-card p-4">
              <h3
                className={`text-sm font-semibold mb-3 flex items-center gap-2 ${themeClasses.headerText}`}
              >
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                Unusual Transactions
              </h3>
              {anomalies.unusualTransactions.length > 0 ? (
                <div className="space-y-2">
                  {anomalies.unusualTransactions.slice(0, 4).map((tx) => (
                    <button
                      key={tx.id}
                      onClick={() => setSelectedTransaction(tx)}
                      className={cn(
                        "w-full flex items-center justify-between p-2 rounded-lg transition-all",
                        themeClasses.bgSurface,
                        themeClasses.bgHover,
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                        <span
                          className="text-xs truncate max-w-[120px]"
                          style={{ color: tx.category_color || "#e2e8f0" }}
                        >
                          {tx.category || "Uncategorized"}
                        </span>
                        <span className="text-xs text-slate-500">
                          {format(parseISO(tx.date), "MMM d")}
                        </span>
                      </div>
                      <span className="text-sm font-bold text-amber-400">
                        ${tx.amount.toFixed(0)}
                      </span>
                    </button>
                  ))}
                  <p className="text-xs text-slate-500 mt-2">
                    Above ${anomalies.threshold.toFixed(0)} threshold
                  </p>
                </div>
              ) : (
                <p className="text-xs text-slate-500 text-center py-6">
                  No unusual transactions 🎉
                </p>
              )}
            </Card>
          </div>

          {/* Row 4: Period Comparisons */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 mb-4">
            {/* Month over Month */}
            <Card className="neo-card p-4 bg-gradient-to-br from-blue-500/10 to-transparent">
              <div className="flex items-center gap-2 mb-3">
                <CalendarDays className="w-4 h-4 text-blue-400" />
                <h3 className="text-sm font-semibold text-white">
                  Month / Month
                </h3>
              </div>
              <ComparisonBar
                current={monthOverMonth.currentTotal}
                previous={monthOverMonth.previousTotal}
                currentLabel="This Month"
                previousLabel="Last Month"
                currentColor="#3b82f6"
              />
            </Card>

            {/* Same Month Last Year */}
            <Card className="neo-card p-4 bg-gradient-to-br from-purple-500/10 to-transparent">
              <div className="flex items-center gap-2 mb-3">
                <BarChart3 className="w-4 h-4 text-purple-400" />
                <h3 className="text-sm font-semibold text-white">
                  vs Last Year
                </h3>
              </div>
              <ComparisonBar
                current={sameMonthLastYear.currentTotal}
                previous={sameMonthLastYear.previousTotal}
                currentLabel={format(new Date(), "MMM yyyy")}
                previousLabel={format(subYears(new Date(), 1), "MMM yyyy")}
                currentColor="#a855f7"
              />
            </Card>

            {/* Year over Year */}
            <Card className="neo-card p-4 bg-gradient-to-br from-emerald-500/10 to-transparent">
              <div className="flex items-center gap-2 mb-3">
                <TrendingUp className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Year / Year
                </h3>
              </div>
              <ComparisonBar
                current={yearOverYear.currentTotal}
                previous={yearOverYear.previousTotal}
                currentLabel={format(new Date(), "yyyy")}
                previousLabel={format(subYears(new Date(), 1), "yyyy")}
                currentColor="#10b981"
              />
            </Card>

            {/* Season Comparison */}
            <Card className="neo-card p-4 bg-gradient-to-br from-amber-500/10 to-transparent">
              <div className="flex items-center gap-2 mb-3">
                {seasonComparison.season === "winter" && (
                  <Snowflake className="w-4 h-4 text-cyan-400" />
                )}
                {seasonComparison.season === "spring" && (
                  <Leaf className="w-4 h-4 text-green-400" />
                )}
                {seasonComparison.season === "summer" && (
                  <Sun className="w-4 h-4 text-amber-400" />
                )}
                {seasonComparison.season === "fall" && (
                  <Wind className="w-4 h-4 text-orange-400" />
                )}
                <h3 className="text-sm font-semibold text-white capitalize">
                  {seasonComparison.season} vs Last Year
                </h3>
              </div>
              <ComparisonBar
                current={seasonComparison.currentTotal}
                previous={seasonComparison.previousTotal}
                currentLabel={`${seasonComparison.season.charAt(0).toUpperCase() + seasonComparison.season.slice(1)} '${format(new Date(), "yy")}`}
                previousLabel={`${seasonComparison.season.charAt(0).toUpperCase() + seasonComparison.season.slice(1)} '${format(subYears(new Date(), 1), "yy")}`}
                currentColor="#f59e0b"
              />
            </Card>
          </div>

          {/* Row 5: Spending Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
            {/* Daily Spending Line Chart */}
            <Card className="neo-card p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <LineChart className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Daily Spending (30 Days)
                  </h3>
                </div>
                <Sparkline
                  values={dailySpending.map((d) => d.amount)}
                  color="#3b82f6"
                  width={60}
                  height={20}
                />
              </div>
              <MiniLineChart
                data={dailySpending.map((d) => ({
                  label: d.label,
                  value: d.amount,
                }))}
                height={140}
                color="#3b82f6"
                gradientId="dailyGrad"
                showLabels
              />
            </Card>

            {/* Monthly Spending Bar Chart */}
            <Card className="neo-card p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Monthly Spending (12 Months)
                  </h3>
                </div>
                <Sparkline
                  values={monthlySpending.map((d) => d.amount)}
                  color="#10b981"
                  width={60}
                  height={20}
                />
              </div>
              <MiniBarChart
                data={monthlySpending.map((d) => ({
                  label: d.label,
                  value: d.amount,
                  color: "#10b981",
                }))}
                height={140}
                defaultColor="#10b981"
              />
            </Card>
          </div>

          {/* Row 6: Category Distribution & Seasonal Analysis */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            {/* Category Donut Chart */}
            <Card className="neo-card p-4">
              <div className="flex items-center gap-2 mb-3">
                <Target className="w-4 h-4 text-violet-400" />
                <h3 className="text-sm font-semibold text-white">
                  Category Distribution
                </h3>
              </div>
              <div className="flex items-center justify-center">
                <DonutChart
                  data={Object.entries(stats.byCategory)
                    .sort((a, b) => b[1].amount - a[1].amount)
                    .slice(0, 6)
                    .map(([label, data]) => ({
                      label,
                      value: data.amount,
                      color: data.color,
                    }))}
                  size={150}
                  thickness={20}
                  centerLabel="Total"
                  centerValue={`$${stats.total.toFixed(0)}`}
                />
              </div>
            </Card>

            {/* Seasonal Spending */}
            <Card className="neo-card p-4 lg:col-span-2">
              <div className="flex items-center gap-2 mb-3">
                <Sun className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">
                  Seasonal Spending Pattern
                </h3>
              </div>
              <div className="grid grid-cols-4 gap-3">
                {seasonalAnalysis.map((season) => {
                  const SeasonIcon =
                    season.season === "winter"
                      ? Snowflake
                      : season.season === "spring"
                        ? Leaf
                        : season.season === "summer"
                          ? Sun
                          : Wind;
                  const iconColor =
                    season.season === "winter"
                      ? "text-cyan-400"
                      : season.season === "spring"
                        ? "text-green-400"
                        : season.season === "summer"
                          ? "text-amber-400"
                          : "text-orange-400";
                  const bgColor =
                    season.season === "winter"
                      ? "bg-cyan-500/10"
                      : season.season === "spring"
                        ? "bg-green-500/10"
                        : season.season === "summer"
                          ? "bg-amber-500/10"
                          : "bg-orange-500/10";

                  return (
                    <div
                      key={season.season}
                      className={cn("p-3 rounded-xl", bgColor)}
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <SeasonIcon className={cn("w-4 h-4", iconColor)} />
                        <span className="text-xs font-medium text-white capitalize">
                          {season.season}
                        </span>
                      </div>
                      <p className={cn("text-lg font-bold", iconColor)}>
                        ${season.total.toFixed(0)}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        ${season.avgPerMonth.toFixed(0)}/mo avg
                      </p>
                      {season.topCategories[0] && (
                        <p className="text-[10px] text-slate-500 mt-1 truncate">
                          Top: {season.topCategories[0].category}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>

          {/* Row 7: World Map & Trip Details */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-4">
            <Card className="neo-card p-4 lg:col-span-2">
              <InteractiveWorldMap
                spending={countrySpending}
                transactions={filteredTransactions}
                onCountryClick={(code) => console.log("Clicked country:", code)}
                zoomToCountryRef={zoomToCountryRef}
              />
            </Card>

            <Card className="neo-card p-4 h-[450px]">
              <TripDetailsPanel
                spending={countrySpending}
                transactions={filteredTransactions}
                onZoomToCountry={(code) =>
                  zoomToCountryRef.current?.zoomToCountry(code)
                }
                onZoomOut={() => zoomToCountryRef.current?.zoomOut()}
                className="h-full"
              />
            </Card>
          </div>

          {/* Transactions */}
          <Card
            className={`neo-card p-4 bg-gradient-to-br ${themeClasses.cardGradient}`}
          >
            <div className="flex items-center justify-between mb-3">
              <h3
                className={`text-sm font-semibold ${themeClasses.headerText}`}
              >
                Recent Transactions
              </h3>
              <span className="text-xs text-slate-400">
                {filteredTransactions.length} total
              </span>
            </div>
            <div className="space-y-2 max-h-[350px] overflow-y-auto pr-1 scrollbar-thin">
              {filteredTransactions.slice(0, 20).map((tx) => {
                const isPartnerTx = tx.is_owner === false;
                const isMasked = tx.is_masked === true;
                const isSplitCompleted =
                  tx.split_requested && tx.split_completed_at;
                const iconColor = isPartnerTx
                  ? themeClasses.isPink
                    ? "text-cyan-400"
                    : "text-pink-400"
                  : themeClasses.textFaint;
                const isHovered = hoveredTransaction === tx.id;

                // Partner transactions get opposite theme color border
                // If I'm blue theme: partner's transactions show pink border
                // If I'm pink theme: partner's transactions show cyan/blue border
                // Split completed transactions get a dual gradient border
                const partnerBorderStyle = isSplitCompleted
                  ? {
                      borderLeft: "3px solid transparent",
                      backgroundImage:
                        "linear-gradient(#1a2942, #1a2942), linear-gradient(to bottom, #3b82f6 0%, #3b82f6 50%, #ec4899 50%, #ec4899 100%)",
                      backgroundOrigin: "border-box",
                      backgroundClip: "padding-box, border-box",
                      boxShadow:
                        "0 0 8px rgba(59, 130, 246, 0.15), 0 0 8px rgba(236, 72, 153, 0.15)",
                    }
                  : isPartnerTx
                    ? {
                        border: `1px solid ${themeClasses.isPink ? "rgba(6, 182, 212, 0.5)" : "rgba(236, 72, 153, 0.5)"}`,
                        boxShadow: themeClasses.isPink
                          ? "0 0 8px rgba(6, 182, 212, 0.15)"
                          : "0 0 8px rgba(236, 72, 153, 0.15)",
                      }
                    : {};

                // Calculate display amount based on ownership filter
                const displayAmount =
                  isSplitCompleted && tx.collaborator_amount
                    ? ownershipFilter === "all"
                      ? tx.amount + tx.collaborator_amount // Show total for "all"
                      : ownershipFilter === "mine" && tx.is_owner
                        ? tx.amount // Show my amount for "mine"
                        : ownershipFilter === "partner" && !tx.is_owner
                          ? tx.collaborator_amount // Show partner's amount for "partner"
                          : tx.amount
                    : tx.amount;

                // Get display description based on ownership filter
                const getDisplayDescription = () => {
                  if (!isSplitCompleted) return tx.description;

                  if (ownershipFilter === "all") {
                    // Show both descriptions
                    const parts = [];
                    if (tx.description) parts.push(tx.description);
                    if (tx.collaborator_description)
                      parts.push(tx.collaborator_description);
                    return parts.join(" | ");
                  } else if (ownershipFilter === "mine" && tx.is_owner) {
                    return tx.description;
                  } else if (ownershipFilter === "partner" && !tx.is_owner) {
                    return tx.collaborator_description;
                  }
                  return tx.description;
                };

                const displayDescription = getDisplayDescription();

                return (
                  <div
                    key={tx.id}
                    className={cn(
                      "relative flex items-center gap-2 p-2 rounded-xl transition-all cursor-pointer",
                      themeClasses.bgSurface,
                      themeClasses.bgHover,
                      "hover:shadow-lg group",
                    )}
                    style={partnerBorderStyle}
                    onMouseEnter={() => setHoveredTransaction(tx.id)}
                    onMouseLeave={() => setHoveredTransaction(null)}
                    onClick={() => setSelectedTransaction(tx)}
                  >
                    {/* Pending split indicator */}
                    {tx.split_requested && !tx.split_completed_at && (
                      <div
                        className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse"
                        title="Awaiting partner's portion"
                      />
                    )}
                    {(() => {
                      const Icon = getCategoryIcon(tx.category || undefined);
                      return (
                        <div
                          className="p-1.5 rounded-lg"
                          style={{
                            backgroundColor:
                              `${tx.category_color}20` ||
                              "rgba(255,255,255,0.1)",
                          }}
                        >
                          <Icon className={`w-4 h-4 ${iconColor}`} />
                        </div>
                      );
                    })()}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1">
                        <p
                          className="text-xs font-medium truncate"
                          style={{ color: tx.category_color || "#e2e8f0" }}
                        >
                          {tx.category || "Uncategorized"}
                        </p>
                        {isMasked && (
                          <EyeOff
                            className="w-3 h-3 text-slate-500 flex-shrink-0"
                            aria-label="Private — hidden"
                          />
                        )}
                        {isSplitCompleted && (
                          <span className="text-[9px] px-1 py-0.5 rounded bg-emerald-500/20 text-emerald-400">
                            Split
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 truncate">
                        {format(parseISO(tx.date), "MMM d")}
                        {displayDescription && ` • ${displayDescription}`}
                      </p>
                    </div>
                    {isHovered && (
                      <div className="flex items-center gap-1 mr-1">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTransaction(tx);
                          }}
                          className="p-1 rounded bg-blue-500/20 text-blue-400 hover:bg-blue-500/30"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDelete(tx.id);
                          }}
                          className="p-1 rounded bg-red-500/20 text-red-400 hover:bg-red-500/30"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                    <div className="text-right">
                      <p
                        className={cn(
                          "text-sm font-bold tabular-nums",
                          themeClasses.text,
                          isMasked && "blur-[6px] select-none",
                        )}
                        title={isMasked ? "Private — hidden" : undefined}
                      >
                        ${displayAmount.toFixed(2)}
                      </p>
                      {/* Show split breakdown only when viewing "all" */}
                      {isSplitCompleted &&
                        tx.collaborator_amount &&
                        ownershipFilter === "all" && (
                          <p className="text-[9px] text-slate-500 tabular-nums">
                            <span className="text-blue-400">
                              ${tx.amount.toFixed(0)}
                            </span>
                            <span className="mx-0.5">+</span>
                            <span className="text-pink-400">
                              ${tx.collaborator_amount.toFixed(0)}
                            </span>
                          </p>
                        )}
                    </div>
                  </div>
                );
              })}
              {filteredTransactions.length === 0 && (
                <div className="text-center py-8">
                  <Mail className="w-12 h-12 text-slate-400/40 mb-2 mx-auto" />
                  <p className={themeClasses.textMuted}>
                    No transactions found
                  </p>
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {selectedTransaction && (
        <TransactionDetailModal
          transaction={selectedTransaction}
          onClose={() => setSelectedTransaction(null)}
          onSave={() => setSelectedTransaction(null)}
          onDelete={() => setSelectedTransaction(null)}
          currentUserId={currentUserId}
        />
      )}
    </div>
  );
});

export default WebDashboard;
