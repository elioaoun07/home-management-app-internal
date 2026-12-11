/**
 * Mobile-First Expense Entry Component
 * Optimized for thumb-zone interactions and quick entry
 */
"use client";

import { useEraHandoff } from "@/features/era/useEraHandoff";
import { useUser } from "@/contexts/UserContext";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/shared/Sheet";
import { WalletCountChoice, type OverlappingCount } from "@/lib/walletCountChoice";
import { pendingWalletOperation } from "@/lib/walletOperation";
import { invalidateAccountData } from "@/lib/queryInvalidation";
import { qk } from "@/lib/queryKeys";
import WalletCountReceipt, { type CountExpensePrefill } from "./WalletCountReceipt";
import {
  BillIcon,
  CalculatorIcon,
  CalendarIcon,
  CheckIcon,
  ChevronLeftIcon,
  PlusIcon,
  XIcon,
} from "@/components/icons/FuturisticIcons";
import { getErrorMessage } from "@/lib/errors";
import { getCurrencySymbol, getQuickAmounts } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { MOBILE_NAV_HEIGHT } from "@/constants/layout";
import {
  useDeleteAccount,
  useAccounts,
  useMyAccountsWithHidden,
  useReorderAccounts,
  useUpdateAccountSharing,
  useUnhideAccount,
} from "@/features/accounts/hooks";
import type { Account } from "@/types/domain";
import {
  useDeleteCategory,
  useReorderCategories,
  useUnhideCategory,
} from "@/features/categories/hooks";
import {
  useCategories,
  useCategoriesWithHidden,
} from "@/features/categories/useCategoriesQuery";
import {
  useCreateDebt,
  useCreateStandaloneDebt,
} from "@/features/debts/useDebts";
import { useLbpSettings } from "@/features/preferences/useLbpSettings";
import {
  useSectionOrder,
  type SectionKey,
} from "@/features/preferences/useSectionOrder";
import {
  useAddTransaction,
  useDeleteTransaction,
} from "@/features/transactions/useDashboardTransactions";
import { useMerchantMappings } from "@/hooks/useMerchantMappings";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { isReallyOnline } from "@/lib/connectivityManager";
import {
  matchMerchantMapping,
  resolveCategoryRef,
} from "@/lib/merchantMatch";
import { safeFetch } from "@/lib/safeFetch";
import { ToastIcons } from "@/lib/toastIcons";
import { cn } from "@/lib/utils";
import { getCategoryIcon } from "@/lib/utils/getCategoryIcon";
import { useQueryClient } from "@tanstack/react-query";
import { format, subDays } from "date-fns";
import { AnimatePresence, Reorder, motion } from "framer-motion";
import {
  Check,
  Coins,
  Eye,
  EyeOff,
  GripVertical,
  Lock,
  MinusCircle,
  Users,
  X,
} from "lucide-react";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { toast } from "sonner";
import AccountBalance from "./AccountBalance";
import {
  ExpenseFormProvider,
  useExpenseForm,
} from "./ExpenseFormContext";
import { TripTagRow } from "./TripTagRow";
import VoiceEntryButton from "./VoiceEntryButton";

// Lazy-load Calendar and drawers — never visible on initial render.
// Each adds 10-25KB to the critical JS bundle on 3G.
const Calendar = dynamic(
  () => import("@/components/ui/calendar").then((m) => m.Calendar),
  { ssr: false },
);
const CalculatorDialog = dynamic(() => import("./CalculatorDialog"), {
  ssr: false,
});
const NewAccountDrawer = dynamic(() => import("./NewAccountDrawer"), {
  ssr: false,
});
const AccountCurrencyDialog = dynamic(
  () => import("./AccountCurrencyDialog"),
  { ssr: false },
);
const NewCategoryDrawer = dynamic(() => import("./NewCategoryDrawer"), {
  ssr: false,
});
const NewSubcategoryDrawer = dynamic(() => import("./NewSubcategoryDrawer"), {
  ssr: false,
});
const ReceiptSheet = dynamic(() => import("./ReceiptSheet"), { ssr: false });

type Step = SectionKey | "confirm";

/**
 * Helper to determine if an account type uses positive balance logic
 * Income and Saving accounts: positive amounts increase balance
 * Expense accounts: positive amounts decrease balance
 */
function isPositiveBalanceType(type: string | undefined): boolean {
  return type === "income" || type === "saving";
}

/**
 * Get the display label for an account type
 */
function getTransactionLabel(type: string | undefined): string {
  if (type === "income") return "Income";
  if (type === "saving") return "Deposit";
  return "Expense";
}

// Delete confirmation state type
type DeleteConfirmState = {
  id: string;
  name: string;
  color?: string;
  type: "account" | "category" | "subcategory";
  step: "first" | "second";
} | null;

// Long press hook for edit mode.
// Must ignore swipes: (1) a swipe-back gesture that gets handed off to the
// browser/OS fires `touchcancel`, not `touchend` — without a touchcancel
// listener the timer keeps running and fires edit mode after the finger is
// already gone; (2) a slow swipe that stays on-screen past the threshold
// still needs cancelling once the finger has clearly moved, not just lifted.
const LONG_PRESS_MOVE_CANCEL_PX = 10;

function useLongPress(callback: () => void, threshold = 500) {
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);

  const clear = useCallback(() => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  const start = useCallback(
    (e: React.TouchEvent | React.MouseEvent) => {
      if ("touches" in e && e.touches.length > 0) {
        startPosRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
        };
      }
      timeoutRef.current = setTimeout(() => {
        callback();
      }, threshold);
    },
    [callback, threshold],
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      const origin = startPosRef.current;
      const touch = e.touches[0];
      if (!origin || !touch) return;
      const dx = touch.clientX - origin.x;
      const dy = touch.clientY - origin.y;
      if (Math.hypot(dx, dy) > LONG_PRESS_MOVE_CANCEL_PX) {
        clear();
      }
    },
    [clear],
  );

  return {
    onMouseDown: start,
    onMouseUp: clear,
    onMouseLeave: clear,
    onTouchStart: start,
    onTouchMove,
    onTouchEnd: clear,
    onTouchCancel: clear,
  };
}

/**
 * Free-text merchant/note input rendered in the SAME position (directly below
 * the tile grid/reorder list) on both the Category and Subcategory steps. It
 * binds to the transaction description and drives the merchant-map suggestion
 * glow. Module-level so it isn't remounted (and doesn't lose focus) on every
 * keystroke re-render of the form.
 */
function MerchantNoteInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const themeClasses = useThemeClasses();
  return (
    <Input
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="What's this for? e.g. Spinneys, Netflix, Uber"
      suppressHydrationWarning
      className={cn(
        "h-10 text-sm",
        themeClasses.formInput,
        themeClasses.placeholder,
      )}
    />
  );
}

function MobileExpenseFormContent() {
  const actor = useUser()?.id;
  const [savingDraft, setSavingDraft] = useState(false);
  const [reviewToday, setReviewToday] = useState(false);
  const [checkChoice, setCheckChoice] = useState<{
    counts: OverlappingCount[];
    canExplain: boolean;
    accountId: string;
    prefill: CountExpensePrefill;
    separate: () => void;
    complete: (sourceId: string) => void;
  } | null>(null);
  const [explainId, setExplainId] = useState<string | null>(null);
  const {
    step,
    setStep,
    amount,
    setAmount,
    selectedAccountId,
    setSelectedAccountId,
    selectedCategoryId,
    setSelectedCategoryId,
    selectedSubcategoryId,
    setSelectedSubcategoryId,
    description,
    setDescription,
    date,
    setDate,
    setIsEditMode,
    exitEditModeRef,
  } = useExpenseForm();

  // HUB-78 — ERA handoff: `/expense?era=<messageId>` opens this form
  // prefilled from the owner-bound proposal. Applied once, and never over
  // unsaved edits; a successful save consumes it (see useEraHandoff).
  const eraHandoff = useEraHandoff();
  const eraApplied = useRef(false);
  useEffect(() => {
    const h = eraHandoff.handoff;
    if (!h || eraApplied.current) return;
    eraApplied.current = true;
    if (amount || description) return;
    if (h.accountId) setSelectedAccountId(h.accountId);
    if (h.amount) setAmount(String(h.amount));
    if (h.description) setDescription(h.description);
    if (h.categoryId) setSelectedCategoryId(h.categoryId);
    if (h.subcategoryId) setSelectedSubcategoryId(h.subcategoryId);
    if (h.date) setDate(new Date(`${h.date}T12:00:00`));
    setStep(h.categoryId ? "confirm" : h.amount && h.accountId ? "category" : h.amount ? "account" : "amount");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- apply once per handoff
  }, [eraHandoff.handoff]);

  const { data: sectionOrder, isLoading: sectionOrderLoading } =
    useSectionOrder();

  // Valid steps that have UI rendering
  const VALID_STEPS: readonly Step[] = [
    "amount",
    "account",
    "category",
    "subcategory",
  ];

  const stepFlow = useMemo<Step[]>(() => {
    if (!sectionOrder || sectionOrder.length === 0) {
      return ["amount", "account", "category", "subcategory"];
    }
    // Filter to only include valid steps that have UI
    return sectionOrder.filter((s) => VALID_STEPS.includes(s));
  }, [sectionOrder]);

  const { data: accessibleAccounts = [], isLoading: accountsLoading } =
    useAccounts();
  const { data: ownAccountsWithHidden = [] } =
    useMyAccountsWithHidden();
  const accounts = useMemo(
    () => accessibleAccounts.filter((a: any) => a.visible !== false),
    [accessibleAccounts],
  );
  const defaultAccount = accounts.find((a: any) => a.is_default);

  const getFirstValidStep = (flow: Step[], hasDefault: boolean): Step => {
    for (const s of flow) {
      if (s === "account" && hasDefault) continue;
      return s;
    }
    return flow[0] || "amount";
  };

  const firstValidStep = useMemo(
    () => getFirstValidStep(stepFlow, !!defaultAccount),
    [stepFlow, defaultAccount],
  );

  const [isInitialized, setIsInitialized] = useState(false);
  const [showCalculator, setShowCalculator] = useState(false);
  const [isPrivate, setIsPrivate] = useState(false);
  const [tripId, setTripId] = useState<string | null>(null);
  const [isSplitBill, setIsSplitBill] = useState(false);
  const [splitBillTotal, setSplitBillTotal] = useState("");

  // HUB-79 / HUB-6 — a split handoff turns the Split toggle on with the whole
  // bill; the owner reviews and saves through the existing split-bill path.
  useEffect(() => {
    const h = eraHandoff.handoff;
    if (h?.kind !== "split" || !h.totalBill) return;
    setIsSplitBill(true);
    setSplitBillTotal(String(h.totalBill));
  }, [eraHandoff.handoff]);
  const [isDebt, setIsDebt] = useState(false);
  const [debtorName, setDebtorName] = useState("");
  const [debtAmount, setDebtAmount] = useState(""); // how much the friend owes (defaults to full amount)
  const [showNewAccountDrawer, setShowNewAccountDrawer] = useState(false);
  const [showNewCategoryDrawer, setShowNewCategoryDrawer] = useState(false);
  const [showNewSubcategoryDrawer, setShowNewSubcategoryDrawer] =
    useState(false);

  // LBP change tracking (Lebanon dual-currency)
  const [lbpChangeInput, setLbpChangeInput] = useState("");
  const { lbpRate, calculateActualValue } = useLbpSettings();

  // Edit mode states for each section
  const [editModeAccount, setEditModeAccount] = useState(false);
  const [editModeCategory, setEditModeCategory] = useState(false);
  const [editModeSubcategory, setEditModeSubcategory] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<DeleteConfirmState>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [currencyDialogAccount, setCurrencyDialogAccount] =
    useState<Account | null>(null);
  const [showReceiptSheet, setShowReceiptSheet] = useState(false);
  const [pendingReceiptFile, setPendingReceiptFile] = useState<File | null>(null);

  // Track if order has changed (to know whether to save on exit)
  const [accountsOrderChanged, setAccountsOrderChanged] = useState(false);
  const [categoriesOrderChanged, setCategoriesOrderChanged] = useState(false);
  const [subcategoriesOrderChanged, setSubcategoriesOrderChanged] =
    useState(false);

  // Track if save is in progress (to prevent sync from resetting during mutation)
  // These stay true until the NEXT time categories data changes from server
  const [accountsSaving, setAccountsSaving] = useState(false);
  const [categoriesSaving, setCategoriesSaving] = useState(false);
  const [subcategoriesSaving, setSubcategoriesSaving] = useState(false);

  // Track the last saved order to compare and know when server has caught up
  const lastSavedCategoriesRef = useRef<string | null>(null);
  const lastSavedSubcategoriesRef = useRef<string | null>(null);
  const lastSavedAccountsRef = useRef<string | null>(null);

  // Dynamic header height measurement (replaces hardcoded top-[205px]/top-[80px])
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerHeight, setHeaderHeight] = useState(80);

  // Amount input ref for programmatic focus
  const amountInputRef = useRef<HTMLInputElement>(null);

  // Touch tracking for swipe-back gesture
  const touchStartX = useRef<number>(0);

  // LBP change field collapsed/expanded state
  const [lbpExpanded, setLbpExpanded] = useState(false);

  const { data: categories = [], refetch: refetchCategories } =
    useCategories(selectedAccountId);
  // Also fetch categories with hidden ones for edit mode
  const { data: categoriesWithHidden = [] } =
    useCategoriesWithHidden(selectedAccountId);
  // Learned merchant -> category map (built by Statement Import), reused here
  // to auto-suggest a category while the user types a merchant/note.
  // household:true pulls the partner's mappings too — the suggestion works
  // cross-user and cross-account (categories resolved by slug/name below).
  const { data: merchantMappings = [] } = useMerchantMappings({
    household: true,
  });
  const addTransactionMutation = useAddTransaction();
  const createDebtMutation = useCreateDebt();
  const createStandaloneDebtMutation = useCreateStandaloneDebt();
  const deleteTransactionMutation = useDeleteTransaction();
  const queryClient = useQueryClient();
  const deleteAccountMutation = useDeleteAccount();
  const updateAccountSharingMutation = useUpdateAccountSharing();
  const deleteCategoryMutation = useDeleteCategory(selectedAccountId);
  const unhideAccountMutation = useUnhideAccount();
  const unhideCategoryMutation = useUnhideCategory(selectedAccountId);
  const reorderAccountsMutation = useReorderAccounts();
  const reorderCategoriesMutation = useReorderCategories(selectedAccountId);
  const themeClasses = useThemeClasses();

  // Ordered lists for drag-and-drop (local state synced with data)
  const [orderedAccounts, setOrderedAccounts] = useState<any[]>([]);
  const [orderedCategories, setOrderedCategories] = useState<any[]>([]);
  const [orderedSubcategories, setOrderedSubcategories] = useState<any[]>([]);

  // Sync accounts with ordered list (only when NOT in edit mode and NOT saving)
  useEffect(() => {
    if (editModeAccount) {
      // In edit mode, show all accounts including hidden ones
      if (ownAccountsWithHidden.length > 0 && !accountsSaving) {
        if (lastSavedAccountsRef.current) {
          lastSavedAccountsRef.current = null;
          return;
        }
        // Only update if content actually changed to prevent infinite loops
        setOrderedAccounts((prev) => {
          const prevIds = prev.map((a) => a.id).join(",");
          const newIds = ownAccountsWithHidden.map((a: any) => a.id).join(",");
          if (prevIds === newIds) return prev;
          return ownAccountsWithHidden;
        });
        setAccountsOrderChanged(false);
      }
    } else if (accounts.length > 0 && !accountsSaving) {
      // Skip sync if we just saved - keep our local order until next fresh fetch
      if (lastSavedAccountsRef.current) {
        lastSavedAccountsRef.current = null;
        return;
      }
      // Only update if content actually changed to prevent infinite loops
      setOrderedAccounts((prev) => {
        const prevIds = prev.map((a) => a.id).join(",");
        const newIds = accounts.map((a: any) => a.id).join(",");
        if (prevIds === newIds) return prev;
        return accounts;
      });
      setAccountsOrderChanged(false);
    }
  }, [accounts, ownAccountsWithHidden, editModeAccount, accountsSaving]);

  // Sync categories with ordered list (only when NOT in edit mode and NOT saving)
  useEffect(() => {
    if (!categoriesSaving) {
      const dataSource = editModeCategory ? categoriesWithHidden : categories;
      const rootCats = dataSource.filter((c: any) => !c.parent_id);
      if (rootCats.length > 0 || editModeCategory) {
        // Skip sync if we just saved - keep our local order until next fresh fetch
        if (lastSavedCategoriesRef.current && !editModeCategory) {
          // Just clear the flag, don't sync from stale server data
          lastSavedCategoriesRef.current = null;
          return;
        }
        // Only update if content actually changed to prevent infinite loops
        setOrderedCategories((prev) => {
          const prevIds = prev.map((c) => c.id).join(",");
          const newIds = rootCats.map((c: any) => c.id).join(",");
          if (prevIds === newIds) return prev;
          return rootCats;
        });
        setCategoriesOrderChanged(false);
      }
    }
  }, [categories, categoriesWithHidden, editModeCategory, categoriesSaving]);

  // Sync subcategories with ordered list when category changes (only when NOT in edit mode and NOT saving)
  useEffect(() => {
    if (!subcategoriesSaving) {
      if (selectedCategoryId) {
        const dataSource = editModeSubcategory
          ? categoriesWithHidden
          : categories;
        const subs = dataSource.filter(
          (c: any) => c.parent_id === selectedCategoryId,
        );
        const selectedCategoryData = dataSource.find(
          (c: any) => c.id === selectedCategoryId,
        );
        const nestedSubs = (selectedCategoryData as any)?.subcategories || [];
        const newSubs = [...subs, ...nestedSubs];

        // Skip sync if we just saved - keep our local order until next fresh fetch
        if (lastSavedSubcategoriesRef.current && !editModeSubcategory) {
          // Just clear the flag, don't sync from stale server data
          lastSavedSubcategoriesRef.current = null;
          return;
        }
        // Only update if content actually changed to prevent infinite loops
        setOrderedSubcategories((prev) => {
          const prevIds = prev.map((s) => s.id).join(",");
          const newIds = newSubs.map((s: any) => s.id).join(",");
          if (prevIds === newIds) return prev;
          return newSubs;
        });
        setSubcategoriesOrderChanged(false);
      } else {
        // Only clear if not already empty to avoid infinite loop
        setOrderedSubcategories((prev) => (prev.length > 0 ? [] : prev));
      }
    }
  }, [
    selectedCategoryId,
    categories,
    categoriesWithHidden,
    editModeSubcategory,
    subcategoriesSaving,
  ]);

  // Handle reorder - just update local state and mark as changed
  const handleAccountsReorder = (newOrder: any[]) => {
    setOrderedAccounts(newOrder);
    setAccountsOrderChanged(true);
  };

  const handleCategoriesReorder = (newOrder: any[]) => {
    setOrderedCategories(newOrder);
    setCategoriesOrderChanged(true);
  };

  const handleSubcategoriesReorder = (newOrder: any[]) => {
    setOrderedSubcategories(newOrder);
    setSubcategoriesOrderChanged(true);
  };

  // Save functions - called when exiting edit mode
  const saveAccountsOrder = useCallback(() => {
    if (accountsOrderChanged && orderedAccounts.length > 0) {
      setAccountsSaving(true);
      // Store the order we're saving so we don't reset to it later
      lastSavedAccountsRef.current = orderedAccounts.map((a) => a.id).join(",");
      const updates = orderedAccounts.map((account, index) => ({
        id: account.id,
        position: index,
      }));
      reorderAccountsMutation.mutate(updates, {
        onSuccess: () => {
          toast.success("Accounts reordered", { icon: ToastIcons.update });
          setAccountsSaving(false);
        },
        onError: () => {
          toast.error("Failed to save order", { icon: ToastIcons.error });
          lastSavedAccountsRef.current = null; // Clear on error to allow resync
          setAccountsSaving(false);
        },
      });
    }
    setAccountsOrderChanged(false);
  }, [accountsOrderChanged, orderedAccounts, reorderAccountsMutation]);

  const saveCategoriesOrder = useCallback(() => {
    if (categoriesOrderChanged && orderedCategories.length > 0) {
      setCategoriesSaving(true);
      // Store the order we're saving so we don't reset to it later
      lastSavedCategoriesRef.current = orderedCategories
        .map((c) => c.id)
        .join(",");
      const updates = orderedCategories.map((category, index) => ({
        id: category.id,
        position: index + 1, // API requires 1-based positions
      }));
      reorderCategoriesMutation.mutate(updates, {
        onSuccess: () => {
          toast.success("Categories reordered", { icon: ToastIcons.update });
          setCategoriesSaving(false);
        },
        onError: () => {
          toast.error("Failed to save order", { icon: ToastIcons.error });
          lastSavedCategoriesRef.current = null; // Clear on error to allow resync
          setCategoriesSaving(false);
        },
      });
    }
    setCategoriesOrderChanged(false);
  }, [categoriesOrderChanged, orderedCategories, reorderCategoriesMutation]);

  const saveSubcategoriesOrder = useCallback(() => {
    if (subcategoriesOrderChanged && orderedSubcategories.length > 0) {
      setSubcategoriesSaving(true);
      // Store the order we're saving so we don't reset to it later
      lastSavedSubcategoriesRef.current = orderedSubcategories
        .map((s) => s.id)
        .join(",");
      const updates = orderedSubcategories.map((sub, index) => ({
        id: sub.id,
        position: index + 1, // API requires 1-based positions
      }));
      reorderCategoriesMutation.mutate(updates, {
        onSuccess: () => {
          toast.success("Subcategories reordered", { icon: ToastIcons.update });
          setSubcategoriesSaving(false);
        },
        onError: () => {
          toast.error("Failed to save order", { icon: ToastIcons.error });
          lastSavedSubcategoriesRef.current = null; // Clear on error to allow resync
          setSubcategoriesSaving(false);
        },
      });
    }
    setSubcategoriesOrderChanged(false);
  }, [
    subcategoriesOrderChanged,
    orderedSubcategories,
    reorderCategoriesMutation,
  ]);

  // Check if any edit mode is active
  const isAnyEditMode =
    editModeAccount || editModeCategory || editModeSubcategory;

  // Exit edit mode and save changes if any
  const exitEditModeAccount = useCallback(() => {
    if (accountsOrderChanged) {
      saveAccountsOrder();
    }
    setEditModeAccount(false);
  }, [accountsOrderChanged, saveAccountsOrder]);

  const exitEditModeCategory = useCallback(() => {
    if (categoriesOrderChanged) {
      saveCategoriesOrder();
    }
    setEditModeCategory(false);
  }, [categoriesOrderChanged, saveCategoriesOrder]);

  const exitEditModeSubcategory = useCallback(() => {
    if (subcategoriesOrderChanged) {
      saveSubcategoriesOrder();
    }
    setEditModeSubcategory(false);
  }, [subcategoriesOrderChanged, saveSubcategoriesOrder]);

  // Exit all edit modes (called from floating button or backdrop)
  const exitAllEditModes = useCallback(() => {
    if (editModeAccount) exitEditModeAccount();
    if (editModeCategory) exitEditModeCategory();
    if (editModeSubcategory) exitEditModeSubcategory();
  }, [
    editModeAccount,
    editModeCategory,
    editModeSubcategory,
    exitEditModeAccount,
    exitEditModeCategory,
    exitEditModeSubcategory,
  ]);

  // Sync edit mode state to context (so floating button can be rendered at layout level)
  useEffect(() => {
    setIsEditMode(isAnyEditMode);
  }, [isAnyEditMode, setIsEditMode]);

  // Register the exit callback using ref (no re-renders, no infinite loops)
  // This runs on every render to keep the ref current
  exitEditModeRef.current = () => {
    if (editModeAccount) {
      if (accountsOrderChanged) saveAccountsOrder();
      setEditModeAccount(false);
    }
    if (editModeCategory) {
      if (categoriesOrderChanged) saveCategoriesOrder();
      setEditModeCategory(false);
    }
    if (editModeSubcategory) {
      if (subcategoriesOrderChanged) saveSubcategoriesOrder();
      setEditModeSubcategory(false);
    }
  };

  // Long press handlers for each section
  const accountLongPress = useLongPress(() => {
    setEditModeAccount(true);
    if (navigator.vibrate) navigator.vibrate(50);
  });

  const categoryLongPress = useLongPress(() => {
    setEditModeCategory(true);
    if (navigator.vibrate) navigator.vibrate(50);
  });

  const subcategoryLongPress = useLongPress(() => {
    setEditModeSubcategory(true);
    if (navigator.vibrate) navigator.vibrate(50);
  });

  // Handle delete confirmation
  const handleDeleteConfirm = async () => {
    if (!deleteConfirm) return;

    if (deleteConfirm.step === "first") {
      setDeleteConfirm({ ...deleteConfirm, step: "second" });
    } else {
      setIsDeleting(true);
      try {
        if (deleteConfirm.type === "account") {
          await deleteAccountMutation.mutateAsync(deleteConfirm.id);
          if (selectedAccountId === deleteConfirm.id) {
            setSelectedAccountId(undefined as any);
          }
          toast.success("Account hidden", { icon: ToastIcons.delete });
        } else {
          await deleteCategoryMutation.mutateAsync(deleteConfirm.id);
          if (
            deleteConfirm.type === "category" &&
            selectedCategoryId === deleteConfirm.id
          ) {
            setSelectedCategoryId(undefined as any);
          }
          if (
            deleteConfirm.type === "subcategory" &&
            selectedSubcategoryId === deleteConfirm.id
          ) {
            setSelectedSubcategoryId(undefined);
          }
          toast.success(
            `${deleteConfirm.type === "category" ? "Category" : "Subcategory"} hidden`,
            {
              icon: ToastIcons.delete,
            },
          );
        }
        setDeleteConfirm(null);
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, "Failed to hide"), {
          icon: ToastIcons.error,
        });
      } finally {
        setIsDeleting(false);
      }
    }
  };

  // Use a ref to ensure initialization happens exactly once
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    // INSTANT INIT - Wait for accounts to ACTUALLY LOAD (not just "not loading")
    // This ensures we skip the account step correctly when user has a default account.
    // When offline, the persisted cache may take a moment to restore —
    // we wait for real account data to be available, or for the query to settle with empty data online.
    // Only run ONCE after accounts are loaded - use ref to guarantee single execution
    if (
      stepFlow.length > 0 &&
      !hasInitializedRef.current &&
      !accountsLoading &&
      // Guard: don't initialize with empty accounts if we're still restoring cache
      // If online, empty accounts is legitimate (new user). If offline, wait for persisted cache.
      (accounts.length > 0 || isReallyOnline())
    ) {
      hasInitializedRef.current = true;
      setStep(firstValidStep);
      setIsInitialized(true);
    }
  }, [stepFlow, firstValidStep, accountsLoading, accounts.length]);

  // Auto-refocus amount input when returning to the amount step
  useEffect(() => {
    if (step === "amount" && isInitialized) {
      const t = setTimeout(() => {
        const input = amountInputRef.current;
        if (input && !input.closest('[inert], [aria-hidden="true"]'))
          input.focus({ preventScroll: true });
      }, 300);
      return () => clearTimeout(t);
    }
  }, [step, isInitialized]);

  // Re-derive step if default account becomes available AFTER initialization
  // (e.g., persisted cache restores late, or account loaded from network)
  const prevDefaultRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!hasInitializedRef.current) return;
    if (defaultAccount && prevDefaultRef.current !== defaultAccount.id) {
      prevDefaultRef.current = defaultAccount.id;
      // If currently on the account step and we now have a default, skip to next valid step
      if (step === "account") {
        setStep(firstValidStep);
      }
    }
  }, [defaultAccount, firstValidStep, step]);

  useEffect(() => {
    if (defaultAccount && !selectedAccountId) {
      setSelectedAccountId(defaultAccount.id);
    }
  }, [accounts, selectedAccountId, defaultAccount]);

  // Measure header height dynamically so content never overlaps
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setHeaderHeight(entry.target.getBoundingClientRect().bottom);
    });
    // Set initial height
    setHeaderHeight(el.getBoundingClientRect().bottom);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const subcategories = selectedCategoryId
    ? categories.filter((c: any) => c.parent_id === selectedCategoryId)
    : [];

  const selectedCategoryData = categories.find(
    (c: any) => c.id === selectedCategoryId,
  );
  const nestedSubcategories =
    (selectedCategoryData as any)?.subcategories || [];

  const allSubcategories = [...subcategories, ...nestedSubcategories];

  const selectedAccount = accounts.find((a: any) => a.id === selectedAccountId);
  const selectedCategory = categories.find(
    (c: any) => c.id === selectedCategoryId,
  );
  const selectedSubcategory = allSubcategories.find(
    (s: any) => s.id === selectedSubcategoryId,
  );

  const isAmountStep = step === "amount";
  const closeDisabled =
    isAmountStep && (!amount || Number.parseFloat(amount) <= 0);

  const handleSubmit = async (options: { later?: boolean; categoryId?: string; accountId?: string; accepted?: string[] } = {}) => {
    const chosenCategory = options.later ? undefined : options.categoryId ?? selectedCategoryId;
    const chosenAccount = options.accountId ?? selectedAccountId;
    if (!amount || !chosenAccount || (!chosenCategory && !options.later) || (isDebt && !debtorName.trim()) || addTransactionMutation.isPending || savingDraft) {
      return;
    }

    // Parse LBP change if provided (stored in thousands)
    const parsedLbpChange = lbpChangeInput ? parseFloat(lbpChangeInput) : null;

    // Store current values for undo
    const transactionData = {
      account_id: chosenAccount,
      category_id: chosenCategory,
      subcategory_id: selectedSubcategoryId || null,
      amount: parseFloat(amount),
      description: description || undefined,
      date: format(date, "yyyy-MM-dd"),
      entry_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      review_today: reviewToday,
      accepted_count_ids: options.accepted,
      is_private: isPrivate,
      split_requested: isSplitBill,
      total_bill_amount:
        isSplitBill && splitBillTotal ? parseFloat(splitBillTotal) : undefined,
      lbp_change_received: parsedLbpChange,
      // Debts and scheduled (future-dated) payments go through other routes that
      // do not carry the tag, so it is only sent on the plain transaction path.
      trip_id: isDebt || format(date, "yyyy-MM-dd") > format(new Date(), "yyyy-MM-dd") ? null : tripId,
      // Include display names for optimistic UI
      _optimistic: {
        category_name: selectedCategory?.name ?? null,
        subcategory_name: selectedSubcategory?.name ?? null,
        account_name: selectedAccount?.name ?? null,
        category_color: (selectedCategory as any)?.color ?? null,
        subcategory_color: (selectedSubcategory as any)?.color ?? null,
      },
    };

    // Store values for undo before resetting form
    const amountForToast = amount;
    const categoryNameForToast = selectedCategory?.name;
    const isIncomeForToast = selectedAccount?.type === "income";
    const wasSplitBill = isSplitBill;
    const wasDebt = isDebt;
    const debtorNameForToast = debtorName;
    const debtAmountForSubmit = debtAmount ? parseFloat(debtAmount) : undefined;
    const capturedReceiptFile = pendingReceiptFile;

    // Auto-detect future payment: if the selected date is in the future, treat as scheduled
    const today = format(new Date(), "yyyy-MM-dd");
    const isFutureDatePayment = transactionData.date > today;

    const resetAfterSave = () => {
      setAmount("");
      setSelectedCategoryId(undefined);
      setSelectedSubcategoryId(undefined);
      setDescription("");
      setIsPrivate(false);
      setTripId(null);
      setIsSplitBill(false);
      setSplitBillTotal("");
      setIsDebt(false);
      setDebtorName("");
      setDebtAmount("");
      setLbpChangeInput("");
      setPendingReceiptFile(null);
      setReviewToday(false);
      setDate(new Date());
      const newDefaultAccount = accounts.find((a: any) => a.is_default);
      if (newDefaultAccount) {
        setSelectedAccountId(newDefaultAccount.id);
      } else {
        setSelectedAccountId(undefined);
      }
      setStep(firstValidStep);
    };

    const finishCapture = (sourceId: string) => {
      if (capturedReceiptFile) {
        const data = new FormData();
        data.append("image", capturedReceiptFile);
        void safeFetch(`/api/transactions/${sourceId}/receipt`, {
          method: "POST",
          body: data,
          timeoutMs: 60_000,
        })
          .then((r) => {
            if (!r.ok) throw new Error();
          })
          .catch(() =>
            toast.error("Receipt upload failed", {
              icon: ToastIcons.error,
            }),
          );
      }
      if (eraHandoff.handoff) void eraHandoff.consume(sourceId);
      resetAfterSave();
      setCheckChoice(null);
      setExplainId(null);
    };

    const askAboutCount = (counts: OverlappingCount[], canExplain = true) => {
      setCheckChoice({
        counts, canExplain,
        accountId: chosenAccount,
        prefill: transactionData,
        separate: () => {
          setCheckChoice(null);
          void handleSubmit({
            ...options,
            accepted: [...(options.accepted ?? []), ...counts.map((c) => c.id)],
          });
        },
        complete: finishCapture,
      });
    };

    // Optimistic add - mutation hook handles cache updates
    if (isFutureDatePayment || options.later) {
      if (!actor) {
        toast.error("Sign in to save", { icon: ToastIcons.error });
        return;
      }
      setSavingDraft(true);
      try {
        const entry = {
          account_id: chosenAccount,
          amount: transactionData.amount,
          category_id: chosenCategory,
          subcategory_id: chosenCategory
            ? transactionData.subcategory_id
            : null,
          description: transactionData.description || "",
          date: transactionData.date,
          is_private: transactionData.is_private,
          scheduled_date: isFutureDatePayment ? transactionData.date : null,
          wallet_cash_status: isFutureDatePayment ? "review" : "paid",
          trip_id: transactionData.trip_id,
          lbp_change_received: transactionData.lbp_change_received,
          form_save: true,
          accepted_count_ids: options.accepted,
          entry_timezone: transactionData.entry_timezone,
          review_today: reviewToday,
        };
        const op = await pendingWalletOperation(actor, "form-draft", entry);
        const res = await safeFetch("/api/drafts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...entry, id: op.id }),
        });
        const result = await res.json();
        if (res.status < 500) op.finish();
        if (result.code === "count_overlap") {
          askAboutCount(result.counts, result.can_explain);
          return;
        }
        if (!res.ok || !result.draft?.id)
          throw new Error("Draft save unconfirmed");
        const refresh = () => {
          invalidateAccountData(queryClient, chosenAccount);
          void queryClient.invalidateQueries({ queryKey: qk.drafts() });
          void queryClient.invalidateQueries({ queryKey: qk.futurePayments() });
        };
        toast.success(
          isFutureDatePayment ? "Payment scheduled" : "Purchase saved",
          {
            icon: ToastIcons.create,
            duration: 4000,
            action: {
              label: "Undo",
              onClick: async () => {
                try {
                  const undo = await safeFetch(
                    `/api/drafts/${result.draft.id}`,
                    { method: "DELETE" },
                  );
                  if (!undo.ok) throw new Error();
                  refresh();
                } catch {
                  toast.error("Draft was not undone", {
                    icon: ToastIcons.error,
                  });
                }
              },
            },
          },
        );
        refresh();
        finishCapture(result.draft.id);
      } catch {
        toast.error("Draft save unconfirmed", {
          icon: ToastIcons.error,
        });
      } finally {
        setSavingDraft(false);
      }
    } else if (wasDebt && debtorNameForToast) {
      if (!chosenCategory) return;
      resetAfterSave();
      // Create debt (creates transaction + debt record via /api/debts)
      createDebtMutation.mutate(
        {
          account_id: transactionData.account_id,
          category_id: chosenCategory,
          subcategory_id: transactionData.subcategory_id || undefined,
          amount: transactionData.amount,
          debt_amount: debtAmountForSubmit,
          description: transactionData.description,
          date: transactionData.date,
          is_private: transactionData.is_private,
          debtor_name: debtorNameForToast,
        },
        {
          onSuccess: () => {
            // Toast is handled by the hook
          },
          onError: () => {
            toast.error("Failed to create debt", { icon: ToastIcons.error });
          },
        },
      );
    } else {
      addTransactionMutation.mutate(transactionData, {
        onError: (error) => {
          if (error instanceof WalletCountChoice) askAboutCount(error.counts, error.canExplain);
        },
        onSuccess: (newTransaction) => {
          resetAfterSave();
          // Offline path: show special toast with "Saved offline" and undo that removes from queue
          if (newTransaction?._offline) {
            toast.success("Saved offline!", {
              icon: (
                <div className="flex items-center justify-center w-6 h-6 rounded-full bg-amber-500/20 ring-2 ring-amber-500/50 shadow-[0_0_10px_rgba(245,158,11,0.4)]">
                  <svg
                    className="w-3.5 h-3.5 text-amber-400"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0119 12.55M5 12.55a10.94 10.94 0 015.17-2.39M10.71 5.05A16 16 0 0122.56 9M1.42 9a15.91 15.91 0 014.7-2.88M8.53 16.11a6 6 0 016.95 0M12 20h.01" />
                  </svg>
                </div>
              ),
              duration: 4000,
              description: `${currencySymbol}${amountForToast} for ${categoryNameForToast} — will sync when online`,
              action: {
                label: "Undo",
                onClick: async () => {
                  try {
                    const { removeFromQueue } = await import(
                      "@/lib/offlineQueue"
                    );
                    await removeFromQueue(newTransaction.id);
                    // Restore cached balance
                    if (transactionData.account_id) {
                      const { getCachedBalance, setCachedBalance } =
                        await import("@/lib/queryConfig");
                      const cached = getCachedBalance(
                        transactionData.account_id,
                      );
                      if (cached) {
                        setCachedBalance(
                          transactionData.account_id,
                          cached.balance + parseFloat(amountForToast),
                        );
                      }
                    }
                    // Refresh the balance display
                    queryClient.invalidateQueries({
                      queryKey: ["account-balance"],
                      refetchType: "active",
                    });
                    toast.success("Transaction undone", {
                      icon: ToastIcons.delete,
                    });
                  } catch {
                    toast.error("Failed to undo", { icon: ToastIcons.error });
                  }
                },
              },
            });
            return;
          }

          // HUB-78 — this save finishes an ERA handoff: drop its draft, mark it used.
          if (eraHandoff.handoff)
            void eraHandoff.consume(newTransaction?.id ?? null);

          // Upload pending receipt (fire-and-forget; user is notified on error only)
          if (
            capturedReceiptFile &&
            newTransaction?.id &&
            !newTransaction._offline
          ) {
            const fd = new FormData();
            fd.append("image", capturedReceiptFile);
            safeFetch(`/api/transactions/${newTransaction.id}/receipt`, {
              method: "POST",
              body: fd,
              timeoutMs: 60_000,
            })
              .then((response) => {
                if (!response.ok) throw new Error("Receipt upload failed");
              })
              .catch(() => {
                toast.error("Receipt upload failed", {
                  icon: ToastIcons.error,
                });
              });
          }

          // Online path: normal success toast
          const successMessage = wasSplitBill
            ? "Split bill sent!"
            : isIncomeForToast
              ? "Income added!"
              : "Expense added!";
          const successDescription = wasSplitBill
            ? `${currencySymbol}${amountForToast} for ${categoryNameForToast} - awaiting partner's amount`
            : `${currencySymbol}${amountForToast} for ${categoryNameForToast}`;
          toast.success(successMessage, {
            icon: ToastIcons.create,
            duration: 4000,
            description: successDescription,
            action: {
              label: "Undo",
              onClick: () => {
                deleteTransactionMutation.mutate(
                  { id: newTransaction.id, _silent: true },
                  {
                    onSuccess: () =>
                      toast.success("Transaction undone", {
                        icon: ToastIcons.delete,
                      }),
                    onError: () =>
                      toast.error("Failed to undo", { icon: ToastIcons.error }),
                  },
                );
              },
            },
          });
        },
      });
    } // close else (non-debt path)
  };

  const goBack = () => {
    if (navigator.vibrate) {
      navigator.vibrate([5, 5, 5]); // Triple haptic pulse for premium feel
    }
    const currentIndex = stepFlow.indexOf(step as Step);
    if (currentIndex <= 0) return;

    for (let i = currentIndex - 1; i >= 0; i--) {
      const prevStep = stepFlow[i];
      if (prevStep === "account" && defaultAccount) continue;
      setStep(prevStep);
      return;
    }
  };

  const progress = () => {
    let visibleSteps = [...stepFlow];
    if (defaultAccount && visibleSteps.includes("account")) {
      visibleSteps = visibleSteps.filter((s) => s !== "account");
    }
    const currentIndex = visibleSteps.indexOf(step as Step);
    if (currentIndex === -1) return 0;
    return ((currentIndex + 1) / visibleSteps.length) * 100;
  };

  const getNextStep = (opts?: { skipSubcategory?: boolean }): Step | null => {
    const currentIndex = stepFlow.indexOf(step as Step);
    if (currentIndex === -1) return null;

    for (let i = currentIndex + 1; i < stepFlow.length; i++) {
      const nextStep = stepFlow[i];
      if (nextStep === "account" && defaultAccount) continue;
      // Skip subcategory step when the category has no subcategories.
      // opts.skipSubcategory lets callers pass a fresh value based on just-clicked data
      // (avoiding stale state from the current render cycle).
      if (nextStep === "subcategory") {
        const skip =
          opts?.skipSubcategory !== undefined
            ? opts.skipSubcategory
            : allSubcategories.length === 0;
        if (skip) continue;
      }
      return nextStep;
    }
    return null;
  };

  // Shared by the category grid button and the merchant-suggestion chip so
  // both paths advance the form identically (vibrate, skip empty subcategory step, submit).
  const selectCategory = (category: any) => {
    if (navigator.vibrate) navigator.vibrate(10);
    setSelectedCategoryId(category.id);
    const hasSubcategories =
      categories.some((c: any) => c.parent_id === category.id) ||
      (category as any).subcategories?.length > 0;
    const next = getNextStep({ skipSubcategory: !hasSubcategories });
    if (next) {
      setStep(next);
    } else {
      void handleSubmit({categoryId: category.id});
    }
  };

  // Merchant match from the typed note, against the same merchant_mappings
  // table Statement Import learns from (own + partner mappings). Skipped below
  // 3 characters to avoid noisy single-letter matches. The mapped category is
  // resolved against the CURRENT account's category list by id → slug → name,
  // so a mapping learned on another account (or by the partner) still glows
  // the equivalent category here; when nothing resolves, there's simply no
  // glow. Purely visual guidance: nothing auto-selects.
  const merchantSuggestion = useMemo(() => {
    const query = description.trim();
    if (query.length < 3) return null;
    const mapping = matchMerchantMapping(query, merchantMappings);
    if (!mapping?.category_id) return null;
    const category = resolveCategoryRef(
      {
        id: mapping.category_id,
        slug: mapping.category_slug,
        name: mapping.category_name,
      },
      orderedCategories as any[],
    );
    if (!category || category.visible === false) return null;
    return { mapping, category };
  }, [description, merchantMappings, orderedCategories]);

  // The mapping's subcategory resolved within the selected category's
  // subcategory list (same id → slug → name fallback). Null when the mapping
  // has no subcategory or it doesn't exist here — no glow, no message.
  const suggestedSubcategoryId = useMemo(() => {
    if (!merchantSuggestion) return null;
    if (merchantSuggestion.category.id !== selectedCategoryId) return null;
    const m = merchantSuggestion.mapping;
    if (!m.subcategory_id) return null;
    const sub = resolveCategoryRef(
      {
        id: m.subcategory_id,
        slug: m.subcategory_slug,
        name: m.subcategory_name,
      },
      orderedSubcategories as any[],
    );
    if (!sub || sub.visible === false) return null;
    return sub.id;
  }, [merchantSuggestion, selectedCategoryId, orderedSubcategories]);

  const contentAreaBottomPadding = `calc(env(safe-area-inset-bottom) + ${MOBILE_NAV_HEIGHT}px)`;

  // Quick-amount presets for the amount step — reflect the selected
  // account's currency (e.g. EUR notes vs USD notes), not always USD.
  const currencySymbol = getCurrencySymbol(selectedAccount?.currency);
  const QUICK_AMOUNTS = getQuickAmounts(selectedAccount?.currency);

  // Contextual next step label helper
  const getNextStepLabel = (next: Step | null): string => {
    if (!next) return `Add ${getTransactionLabel(selectedAccount?.type)}`;
    const labels: Record<string, string> = {
      account: "Account",
      category: "Category",
      subcategory: "Subcategory",
    };
    return labels[next] ?? "Next";
  };

  // NO SKELETON - Form renders instantly with cached data
  // Only the balance component shows loading state while APIs run in background

  // Prevent hydration mismatch by showing consistent UI during initial render
  const showBackButton = isInitialized && step !== firstValidStep;
  // Use 0 during initial render to match server, then actual progress after initialization
  const progressWidth = isInitialized ? progress() : 0;

  return (
    <div
      className="fixed inset-x-0 top-0 bottom-0 bg-bg-dark flex flex-col"
      style={{
        backgroundImage: themeClasses.isCalm
          ? undefined
          : themeClasses.isFrost
            ? "radial-gradient(ellipse at top, rgba(99,102,241,0.05), transparent 60%), radial-gradient(ellipse at bottom, rgba(139,92,246,0.04), transparent 55%)"
            : themeClasses.isPink
              ? "radial-gradient(ellipse at top, rgba(236,72,153,0.08), transparent 60%), radial-gradient(ellipse at bottom, rgba(251,191,36,0.06), transparent 55%)"
              : "radial-gradient(ellipse at top, rgba(6,182,212,0.08), transparent 60%), radial-gradient(ellipse at bottom, rgba(59,130,246,0.06), transparent 55%)",
      }}
    >
      <>
        {/* HEADER - TOP DELIMITER - Must be above all other UI elements */}
        <div
          ref={headerRef}
          className={`shrink-0 relative z-[100] bg-gradient-to-b from-bg-card-custom to-bg-medium border-b ${themeClasses.border} px-3 pb-2 shadow-2xl shadow-black/10 backdrop-blur-xl slide-in-top`}
        >
          {/* Context chip row + close */}
          <div className="pt-16 flex items-center gap-1.5">
            <div className="flex-1 min-w-0 -mx-1 overflow-x-auto scrollbar-none">
              <div className="flex items-center gap-1.5 px-1 min-w-max">
                {selectedAccount && (!isAmountStep || !actor) && (
                  <button
                    onClick={() => setStep("account")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full ${themeClasses.pillBg} ${themeClasses.pillBgHover} active:scale-95 transition-all duration-150 shrink-0`}
                  >
                    <span className={`text-[11px] ${themeClasses.textFaint}`}>
                      Acct
                    </span>
                    <span
                      className={`font-semibold text-[11px] ${themeClasses.text}`}
                    >
                      {selectedAccount.name}
                    </span>
                  </button>
                )}

                {amount && (
                  <button
                    onClick={() => setStep("amount")}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full ${themeClasses.pillBg} ${themeClasses.pillBgHover} active:scale-95 transition-all duration-150 shrink-0`}
                  >
                    <span className="font-bold text-[11px] text-emerald-400">
                      {currencySymbol}
                      {amount}
                    </span>
                  </button>
                )}

                {selectedCategory &&
                  (() => {
                    const TagCategoryIcon = getCategoryIcon(
                      selectedCategory.name,
                    );
                    return (
                      <button
                        onClick={() => setStep("category")}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full ${themeClasses.pillBg} ${themeClasses.pillBgHover} active:scale-95 transition-all duration-150 shrink-0`}
                      >
                        <TagCategoryIcon className="w-3 h-3 text-amber-400" />
                        <span
                          className={`font-semibold text-[11px] ${themeClasses.textHighlight}`}
                        >
                          {selectedCategory.name}
                        </span>
                      </button>
                    );
                  })()}

                {selectedSubcategory &&
                  (() => {
                    const TagSubIcon = getCategoryIcon(
                      selectedSubcategory.name,
                    );
                    return (
                      <button
                        onClick={() => setStep("subcategory")}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full ${themeClasses.pillBg} ${themeClasses.pillBgHover} active:scale-95 transition-all duration-150 shrink-0`}
                      >
                        <TagSubIcon
                          className={`w-3 h-3 ${themeClasses.textMuted}`}
                        />
                        <span
                          className={`font-semibold text-[11px] ${themeClasses.textMuted}`}
                        >
                          {selectedSubcategory.name}
                        </span>
                      </button>
                    );
                  })()}

                <Popover>
                  <PopoverTrigger asChild>
                    <button
                      suppressHydrationWarning
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-purple-500/20 hover:bg-purple-500/30 active:scale-95 transition-all duration-150 shrink-0"
                    >
                      <CalendarIcon className="w-3 h-3 text-purple-400" />
                      <span className="font-semibold text-[11px] text-purple-300">
                        {format(date, "MMM d")}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    className={`w-auto p-0 ${themeClasses.modalBg} ${themeClasses.modalBorder}`}
                    align="start"
                  >
                    <div
                      className={`p-2 space-y-1.5 border-b ${themeClasses.border}`}
                    >
                      <button
                        onClick={() => {
                          setReviewToday(true);
                          setDate(new Date());
                        }}
                        className={`w-full px-2.5 py-1.5 text-xs rounded-lg ${themeClasses.bgSurface} ${themeClasses.textMuted} ${themeClasses.hoverBgSubtle} transition-all`}
                      >
                        Today
                      </button>
                      <button
                        onClick={() => {
                          setReviewToday(true);
                          setDate(subDays(new Date(), 1));
                        }}
                        className={`w-full px-2.5 py-1.5 text-xs rounded-lg ${themeClasses.bgSurface} ${themeClasses.textMuted} ${themeClasses.hoverBgSubtle} transition-all`}
                      >
                        Yesterday
                      </button>
                    </div>
                    <Calendar
                      mode="single"
                      selected={date}
                      onSelect={(newDate) => {
                        if (newDate) {
                          setReviewToday(true);
                          setDate(newDate);
                        }
                      }}
                      className="rounded-md border-0"
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </div>
            <button
              onClick={
                closeDisabled
                  ? undefined
                  : () => {
                      setAmount("");
                      setSelectedCategoryId(undefined);
                      setSelectedSubcategoryId(undefined);
                      setDescription("");
                      setStep(firstValidStep);
                    }
              }
              suppressHydrationWarning
              disabled={closeDisabled}
              className={cn(
                "shrink-0 p-1.5 rounded-lg",
                closeDisabled
                  ? `${themeClasses.bgSurface} ${themeClasses.border} opacity-50 cursor-not-allowed`
                  : `${themeClasses.bgSurface} hover:bg-opacity-30 active:scale-95 transition-all ${themeClasses.border}`,
              )}
            >
              <XIcon className={`w-5 h-5 ${themeClasses.text}`} />
            </button>
          </div>
        </div>

        <div
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-3 bg-bg-dark z-[45]"
          style={
            {
              paddingBottom: contentAreaBottomPadding,
              WebkitOverflowScrolling: "touch",
            } as CSSProperties
          }
          onTouchStart={(e) => {
            touchStartX.current = e.touches[0].clientX;
          }}
          onTouchEnd={(e) => {
            // Portaled Wallet sheets handle their own gestures.
            if (!e.currentTarget.contains(e.target as Node)) return;
            const delta = touchStartX.current - e.changedTouches[0].clientX;
            // Swipe right-to-left (positive delta) → ignore; left-to-right (negative) → go back
            if (delta < -60 && showBackButton) {
              if (navigator.vibrate) navigator.vibrate([5, 5, 5]);
              goBack();
            }
          }}
          onClick={(e) => {
            // If in edit mode and clicked on empty space (not a widget), exit edit mode
            if (isAnyEditMode && e.target === e.currentTarget) {
              exitAllEditModes();
            }
          }}
        >
          {step === "amount" && (
            <div key="amount-step" className="space-y-4 step-slide-in">
              {selectedAccountId && (
                <AccountBalance
                  accountId={selectedAccountId}
                  accountName={selectedAccount?.name}
                  currency={selectedAccount?.currency}
                  onChangeAccount={() => setStep("account")}
                />
              )}
              {/* ── Hero Amount Card ── */}
              <div
                className={`relative rounded-2xl bg-gradient-to-b ${themeClasses.heroCardBg} border ${themeClasses.heroCardBorder} p-5 space-y-4 overflow-hidden`}
              >
                {/* Subtle corner accent */}
                <div
                  className={`absolute top-0 right-0 w-24 h-24 bg-gradient-to-bl ${themeClasses.heroCardAccent} to-transparent rounded-bl-full pointer-events-none`}
                />

                {/* Amount input */}
                <div className="relative flex items-center">
                  <span
                    className={cn(
                      "absolute left-4 top-1/2 -translate-y-1/2 text-xl font-bold pointer-events-none z-10",
                      themeClasses.text,
                      themeClasses.iconGlow,
                    )}
                  >
                    {currencySymbol}
                  </span>
                  <Input
                    ref={amountInputRef}
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9]*[.]?[0-9]*"
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "" || /^\d*\.?\d*$/.test(v)) setAmount(v);
                    }}
                    suppressHydrationWarning
                    className={cn(
                      "text-2xl font-bold h-14 pr-32 border text-center bg-bg-dark/60",
                      currencySymbol.length > 1 ? "pl-16" : "pl-10",
                      themeClasses.border,
                      themeClasses.textHighlight,
                      "placeholder:text-[hsl(var(--input-placeholder)/0.25)]",
                      themeClasses.focusBorder,
                      "focus:ring-1",
                      themeClasses.focusRing,
                      "transition-all duration-200 rounded-xl",
                    )}
                  />
                  <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 z-10">
                    <button
                      onClick={() => setShowCalculator(true)}
                      suppressHydrationWarning
                      className={cn(
                        "p-2.5 rounded-lg border active:scale-95 transition-all",
                        themeClasses.border,
                        themeClasses.bgHover,
                      )}
                    >
                      <CalculatorIcon
                        className={cn(
                          "w-5 h-5",
                          themeClasses.text,
                          themeClasses.glow,
                        )}
                      />
                    </button>
                    {/* Receipt scan button — between calculator and mic */}
                    <button
                      onClick={() => setShowReceiptSheet(true)}
                      suppressHydrationWarning
                      className={cn(
                        "p-2.5 rounded-lg border active:scale-95 transition-all relative",
                        themeClasses.border,
                        pendingReceiptFile
                          ? themeClasses.bgActive
                          : themeClasses.bgHover,
                      )}
                    >
                      <BillIcon
                        className={cn(
                          "w-5 h-5",
                          pendingReceiptFile
                            ? "text-emerald-400"
                            : themeClasses.text,
                          themeClasses.glow,
                        )}
                      />
                      {pendingReceiptFile && (
                        <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-bg-dark" />
                      )}
                    </button>
                    <VoiceEntryButton
                      categories={categories}
                      accountId={selectedAccountId}
                      onPreviewChange={() => {}}
                      onParsed={({
                        sentence,
                        amount: voiceAmount,
                        categoryId,
                        subcategoryId,
                      }) => {
                        if (voiceAmount != null && !isNaN(voiceAmount))
                          setAmount(String(voiceAmount));
                        if (categoryId) setSelectedCategoryId(categoryId);
                        if (subcategoryId)
                          setSelectedSubcategoryId(subcategoryId);
                      }}
                      onDraftCreated={() => {
                        toast.success(
                          "Voice entry saved! Check drafts to confirm.",
                        );
                      }}
                      className={cn(
                        "p-2.5 rounded-lg border active:scale-95 transition-all",
                        themeClasses.border,
                        themeClasses.bgHover,
                      )}
                    />
                  </div>
                </div>

                {/* Quick amount chips */}
                <div className="flex items-center gap-2 flex-wrap">
                  {QUICK_AMOUNTS.map((v) => (
                    <button
                      key={v}
                      onClick={() => setAmount(v)}
                      suppressHydrationWarning
                      className={cn(
                        "h-8 px-3.5 rounded-full text-xs font-semibold tabular-nums transition-all active:scale-95",
                        amount === v
                          ? `${themeClasses.bgActive} ${themeClasses.borderActive} border ${themeClasses.text}`
                          : `${themeClasses.pillBg} border ${themeClasses.border} ${themeClasses.textMuted} hover:${themeClasses.text}`,
                      )}
                    >
                      {currencySymbol}
                      {Number(v).toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>

              {/* LBP collapsible icon / expanded input */}
              <div className="flex items-center gap-1.5 pb-1.5 justify-end">
                {/* LBP collapsible icon / expanded input — fixed to right */}
                {lbpExpanded ? (
                  <div
                    className={`relative flex items-center h-7 px-2 rounded-full border-2 border-dashed bg-transparent ${themeClasses.border} transition-all duration-200 gap-1 shrink-0 ${!lbpRate ? "opacity-40 pointer-events-none" : ""}`}
                  >
                    <span
                      className={`text-[10px] ${themeClasses.textFaint} pointer-events-none shrink-0`}
                    >
                      LBP
                    </span>
                    <input
                      autoFocus
                      type="text"
                      inputMode="numeric"
                      placeholder="000"
                      value={lbpChangeInput}
                      onChange={(e) => setLbpChangeInput(e.target.value)}
                      disabled={!isInitialized || !lbpRate}
                      suppressHydrationWarning
                      className={`w-12 bg-transparent border-none outline-none text-right text-[11px] ${themeClasses.textMuted} placeholder:opacity-30 disabled:cursor-not-allowed p-0`}
                    />
                    {lbpChangeInput && (
                      <span
                        className={`text-[10px] ${themeClasses.textFaint} pointer-events-none shrink-0`}
                      >
                        ,000
                      </span>
                    )}
                    <button
                      onClick={() => setLbpExpanded(false)}
                      className={`ml-0.5 ${themeClasses.textFaint} hover:${themeClasses.textMuted} transition-colors shrink-0`}
                    >
                      <svg
                        className="w-3 h-3"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2.5}
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M6 18L18 6M6 6l12 12"
                        />
                      </svg>
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => lbpRate && setLbpExpanded(true)}
                    title="Log LBP change received"
                    className={cn(
                      "shrink-0 h-7 w-7 rounded-full flex items-center justify-center border transition-all active:scale-95",
                      lbpChangeInput && parseFloat(lbpChangeInput) > 0
                        ? `${themeClasses.bgActive} ${themeClasses.borderActive} ${themeClasses.text}`
                        : `${themeClasses.pillBg} ${themeClasses.border} ${lbpRate ? themeClasses.textMuted : "opacity-30 cursor-not-allowed"}`,
                    )}
                  >
                    <span className="text-[10px] font-bold">LBP</span>
                  </button>
                )}
              </div>

              {/* Actual value hint — only when both USD amount and LBP are entered */}
              {lbpRate &&
                amount &&
                parseFloat(amount) > 0 &&
                lbpChangeInput &&
                parseFloat(lbpChangeInput) > 0 && (
                  <div className="flex justify-end pb-1.5">
                    <span
                      className={`text-[11px] ${themeClasses.textFaint} whitespace-nowrap`}
                    >
                      ≈{" "}
                      <span className={`font-semibold ${themeClasses.text}`}>
                        $
                        {calculateActualValue(
                          parseFloat(amount),
                          parseFloat(lbpChangeInput),
                        )?.toFixed(2) ?? "—"}
                      </span>
                    </span>
                  </div>
                )}

              {/* Next button */}
              <Button
                size="lg"
                className="w-full h-12 text-base font-semibold neo-gradient text-white border-0 shadow-lg hover:shadow-xl hover:scale-[1.02] hover:-translate-y-0.5 transition-all active:scale-[0.98] spring-bounce"
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(10);
                  const next = getNextStep();
                  if (next) {
                    setStep(next);
                  } else {
                    handleSubmit();
                  }
                }}
                disabled={!amount || parseFloat(amount) <= 0}
              >
                {getNextStepLabel(getNextStep())}
              </Button>

              {/* ── Optional features (secondary, below Next) ── */}
              <div className="flex flex-col items-center gap-3">
                <div className="flex items-center justify-center gap-2.5">
                  {/* Split Bill Pill */}
                  <button
                    onClick={() => {
                      if (navigator.vibrate) navigator.vibrate(10);
                      setIsSplitBill(!isSplitBill);
                      if (!isSplitBill) {
                        setIsPrivate(false);
                        setIsDebt(false);
                        setDebtorName("");
                        setDebtAmount("");
                      } else {
                        setSplitBillTotal("");
                      }
                    }}
                    suppressHydrationWarning
                    className={cn(
                      "relative h-9 px-4 rounded-full text-xs font-semibold transition-all duration-200 active:scale-95 flex items-center gap-1.5",
                      isSplitBill
                        ? "bg-emerald-500/15 text-emerald-400 border border-emerald-400/40"
                        : "bg-slate-800/60 text-slate-500 border border-slate-700/40 hover:text-slate-300 hover:border-slate-600/60",
                    )}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 4v16m-6-8h12"
                      />
                      <circle cx="6" cy="8" r="2" />
                      <circle cx="18" cy="16" r="2" />
                    </svg>
                    Split
                  </button>

                  {/* Debt Pill */}
                  <button
                    onClick={() => {
                      if (navigator.vibrate) navigator.vibrate(10);
                      setIsDebt(!isDebt);
                      if (!isDebt) {
                        setIsSplitBill(false);
                      }
                    }}
                    suppressHydrationWarning
                    className={cn(
                      "relative h-9 px-4 rounded-full text-xs font-semibold transition-all duration-200 active:scale-95 flex items-center gap-1.5",
                      isDebt
                        ? "bg-orange-500/15 text-orange-400 border border-orange-400/40"
                        : "bg-slate-800/60 text-slate-500 border border-slate-700/40 hover:text-slate-300 hover:border-slate-600/60",
                    )}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z"
                      />
                    </svg>
                    Debt
                  </button>

                  {/* Private/Public Pill */}
                  <button
                    onClick={() => {
                      if (isSplitBill && !isPrivate) return;
                      setIsPrivate(!isPrivate);
                    }}
                    disabled={isSplitBill}
                    suppressHydrationWarning
                    className={cn(
                      "relative h-9 px-4 rounded-full text-xs font-semibold transition-all duration-200 active:scale-95 flex items-center gap-1.5",
                      isSplitBill && "opacity-40 cursor-not-allowed",
                      isPrivate
                        ? `bg-cyan-500/15 ${themeClasses.textActive} border border-cyan-400/40`
                        : "bg-slate-800/60 text-slate-500 border border-slate-700/40 hover:text-slate-300 hover:border-slate-600/60",
                    )}
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                    >
                      {isPrivate ? (
                        <>
                          <rect
                            x="5"
                            y="11"
                            width="14"
                            height="10"
                            rx="2"
                            ry="2"
                          />
                          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                        </>
                      ) : (
                        <>
                          <rect
                            x="5"
                            y="11"
                            width="14"
                            height="10"
                            rx="2"
                            ry="2"
                          />
                          <path d="M7 11V7a5 5 0 0 1 9.9-1" />
                        </>
                      )}
                    </svg>
                    {isPrivate ? "Private" : "Public"}
                  </button>
                </div>

                {!isDebt &&
                  format(date, "yyyy-MM-dd") <=
                    format(new Date(), "yyyy-MM-dd") && (
                    <TripTagRow value={tripId} onChange={setTripId} />
                  )}

                {/* Split bill total input - expands below when active */}
                {isSplitBill && (
                  <div className="flex items-center justify-center gap-2 w-full max-w-xs">
                    <div className="relative flex-1">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-emerald-400/60 text-xs font-bold">
                        $
                      </span>
                      <input
                        type="text"
                        inputMode="decimal"
                        value={splitBillTotal}
                        onChange={(e) => setSplitBillTotal(e.target.value)}
                        placeholder="Total bill"
                        className="w-full h-9 pl-7 pr-2 rounded-lg text-sm bg-emerald-500/10 border border-emerald-400/30 text-emerald-200 placeholder:text-emerald-400/30 focus:outline-none focus:border-emerald-400/60 transition-all text-right"
                        min="0.01"
                        step="0.01"
                      />
                    </div>
                    {splitBillTotal &&
                      amount &&
                      parseFloat(splitBillTotal) > parseFloat(amount) && (
                        <span className="text-[11px] text-emerald-400/70 shrink-0">
                          Partner: $
                          {(
                            parseFloat(splitBillTotal) - parseFloat(amount)
                          ).toFixed(2)}
                        </span>
                      )}
                  </div>
                )}

                {/* Debt inputs - expands below when active */}
                {isDebt && (
                  <div className="flex flex-col items-center gap-2 w-full max-w-xs">
                    <div className="flex items-center gap-2 w-full">
                      <input
                        type="text"
                        value={debtorName}
                        onChange={(e) => setDebtorName(e.target.value)}
                        placeholder="Who owes you?"
                        className="flex-1 min-w-0 h-9 px-3 rounded-lg text-sm bg-orange-500/10 border border-orange-400/30 text-orange-200 placeholder:text-orange-400/30 focus:outline-none focus:border-orange-400/60 transition-all"
                        autoFocus
                      />
                      <div className="relative shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-orange-400/60 text-xs font-bold">
                          $
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={debtAmount}
                          onChange={(e) => setDebtAmount(e.target.value)}
                          placeholder={amount || "0.00"}
                          className="w-20 h-9 pl-6 pr-2 rounded-lg text-sm bg-orange-500/10 border border-orange-400/30 text-orange-200 placeholder:text-orange-400/30 focus:outline-none focus:border-orange-400/60 transition-all text-right"
                          min="0.01"
                          step="0.01"
                        />
                      </div>
                    </div>
                    {/* Log Debt directly (standalone — no transaction) */}
                    {debtorName.trim() &&
                      (debtAmount
                        ? parseFloat(debtAmount) > 0
                        : amount && parseFloat(amount) > 0) && (
                        <button
                          onClick={() => {
                            if (navigator.vibrate) navigator.vibrate(10);
                            const name = debtorName.trim();
                            const amt = debtAmount
                              ? parseFloat(debtAmount)
                              : parseFloat(amount);
                            setDebtorName("");
                            setDebtAmount("");
                            setIsDebt(false);
                            createStandaloneDebtMutation.mutate({
                              debtor_name: name,
                              amount: amt,
                              date: format(date, "yyyy-MM-dd"),
                            });
                          }}
                          disabled={createStandaloneDebtMutation.isPending}
                          className="w-full h-8 rounded-lg text-[11px] font-medium transition-all active:scale-95 bg-orange-500/15 text-orange-300 border border-orange-400/30 hover:bg-orange-500/25"
                        >
                          {createStandaloneDebtMutation.isPending
                            ? "Saving…"
                            : "Log Debt Only (no transaction)"}
                        </button>
                      )}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === "account" && (
            <div key="account-step" className="space-y-3 step-slide-in">
              <div className="flex items-center justify-between">
                <p
                  className={cn(
                    "text-[10px] font-medium uppercase tracking-wider",
                    themeClasses.textFaint,
                  )}
                >
                  Account
                </p>
                {editModeAccount && (
                  <button
                    onClick={exitEditModeAccount}
                    className={`flex items-center gap-1 text-xs ${themeClasses.textMuted} ${themeClasses.textHover} transition-colors animate-in fade-in`}
                  >
                    <X className="w-4 h-4" />
                    Done
                  </button>
                )}
              </div>

              {editModeAccount && (
                <p
                  className={`text-xs ${themeClasses.textAccent} animate-in fade-in slide-in-from-top-2`}
                >
                  Drag to reorder • Tap{" "}
                  <span className="inline-flex items-center justify-center w-4 h-4 bg-amber-500 rounded-full mx-0.5">
                    <EyeOff className="w-2.5 h-2.5 text-white" />
                  </span>{" "}
                  to hide
                </p>
              )}

              <div {...accountLongPress} className="space-y-2">
                {editModeAccount ? (
                  <>
                    <Reorder.Group
                      axis="y"
                      values={orderedAccounts.filter(
                        (a: any) => a.visible !== false,
                      )}
                      onReorder={handleAccountsReorder}
                      className="space-y-2"
                    >
                      {orderedAccounts
                        .filter((a: any) => a.visible !== false)
                        .map((account: any, index: number) => (
                          <Reorder.Item
                            key={account.id}
                            value={account}
                            className="relative"
                            whileDrag={{
                              scale: 1.02,
                              boxShadow: "0 8px 20px rgba(0,0,0,0.3)",
                              zIndex: 50,
                            }}
                          >
                            <motion.div
                              animate={{
                                rotate: [0, -0.3, 0.3, 0],
                              }}
                              transition={{
                                rotate: {
                                  repeat: Infinity,
                                  duration: 0.4,
                                  repeatDelay: 2,
                                  ease: "easeInOut",
                                },
                              }}
                            >
                              {/* Hide button - EyeOff icon */}
                              <button
                                type="button"
                                aria-label={`Hide ${account.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteConfirm({
                                    id: account.id,
                                    name: account.name,
                                    type: "account",
                                    step: "first",
                                  });
                                }}
                                className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-amber-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                              >
                                <EyeOff
                                  className="w-3.5 h-3.5"
                                  strokeWidth={2.5}
                                />
                              </button>

                              <div
                                className={cn(
                                  "w-full min-h-[72px] p-3 rounded-lg border text-left transition-all flex items-center gap-2",
                                  selectedAccountId === account.id
                                    ? `neo-card ${themeClasses.borderActive} ${themeClasses.bgActive} neo-glow-sm`
                                    : `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                )}
                              >
                                {/* Drag handle */}
                                <div
                                  className={`${themeClasses.textFaint} cursor-grab active:cursor-grabbing`}
                                >
                                  <GripVertical className="w-5 h-5" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div
                                    className={`truncate font-semibold text-base ${themeClasses.textHighlight}`}
                                  >
                                    {account.name}
                                  </div>
                                  <div className="text-xs text-accent/70 capitalize mt-0.5 flex items-center gap-1.5">
                                    {account.type}
                                    {account.currency &&
                                      account.currency !== "USD" && (
                                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/20 text-blue-400 normal-case">
                                          {account.currency}
                                        </span>
                                      )}
                                  </div>
                                </div>

                                <motion.div
                                  initial={{ opacity: 0, scale: 0.75, x: 8 }}
                                  animate={{ opacity: 1, scale: 1, x: 0 }}
                                  transition={{
                                    type: "spring",
                                    stiffness: 500,
                                    damping: 24,
                                    delay: 0.08 + index * 0.035,
                                  }}
                                  className="flex shrink-0 items-center gap-1.5"
                                >
                                  <button
                                    type="button"
                                    aria-label={
                                      account.is_public
                                        ? `Make ${account.name} private`
                                        : `Share ${account.name}`
                                    }
                                    title={
                                      account.is_public
                                        ? "Shared — tap to make private"
                                        : "Private — tap to share"
                                    }
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      const nextPublic = !account.is_public;
                                      try {
                                        await updateAccountSharingMutation.mutateAsync(
                                          {
                                            id: account.id,
                                            is_public: nextPublic,
                                          },
                                        );
                                        toast.success(
                                          nextPublic
                                            ? "Account shared"
                                            : "Account made private",
                                          {
                                            icon: ToastIcons.update,
                                            duration: 4000,
                                            action: {
                                              label: "Undo",
                                              onClick: () =>
                                                updateAccountSharingMutation.mutate(
                                                  {
                                                    id: account.id,
                                                    is_public: !nextPublic,
                                                  },
                                                ),
                                            },
                                          },
                                        );
                                      } catch (error: unknown) {
                                        toast.error(
                                          getErrorMessage(
                                            error,
                                            "Failed to update visibility",
                                          ),
                                          { icon: ToastIcons.error },
                                        );
                                      }
                                    }}
                                    className={cn(
                                      "flex h-10 w-10 items-center justify-center rounded-full border shadow-sm transition-transform hover:scale-105 active:scale-90",
                                      account.is_public
                                        ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                                        : "border-slate-400/30 bg-slate-500/15 text-slate-300",
                                    )}
                                  >
                                    {account.is_public ? (
                                      <Users
                                        className="h-4 w-4"
                                        strokeWidth={2.5}
                                      />
                                    ) : (
                                      <Lock
                                        className="h-4 w-4"
                                        strokeWidth={2.5}
                                      />
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    aria-label={`Edit ${account.name} currency`}
                                    title="Edit currency and exchange rate"
                                    onPointerDown={(e) => e.stopPropagation()}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setCurrencyDialogAccount(account);
                                    }}
                                    className="flex h-10 min-w-10 items-center justify-center gap-1 rounded-full border border-blue-400/40 bg-blue-500/15 px-2 text-blue-300 shadow-sm transition-transform hover:scale-105 active:scale-90"
                                  >
                                    <Coins
                                      className="h-4 w-4"
                                      strokeWidth={2.5}
                                    />
                                    <span className="text-[10px] font-bold leading-none">
                                      {account.currency || "USD"}
                                    </span>
                                  </button>
                                </motion.div>
                              </div>
                            </motion.div>
                          </Reorder.Item>
                        ))}
                    </Reorder.Group>

                    {/* Hidden accounts section */}
                    {orderedAccounts.filter((a: any) => a.visible === false)
                      .length > 0 && (
                      <div
                        className={`mt-4 pt-4 border-t ${themeClasses.border}`}
                      >
                        <p
                          className={`text-xs ${themeClasses.textFaint} mb-2 flex items-center gap-1.5`}
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          Hidden accounts
                        </p>
                        <div className="space-y-2">
                          {orderedAccounts
                            .filter((a: any) => a.visible === false)
                            .map((account: any) => (
                              <div key={account.id} className="relative">
                                {/* Unhide button - Eye icon */}
                                <button
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    try {
                                      await unhideAccountMutation.mutateAsync(
                                        account.id,
                                      );
                                      toast.success("Account restored", {
                                        icon: ToastIcons.create,
                                      });
                                    } catch (error: unknown) {
                                      toast.error(
                                        getErrorMessage(
                                          error,
                                          "Failed to restore",
                                        ),
                                        { icon: ToastIcons.error },
                                      );
                                    }
                                  }}
                                  className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-emerald-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                                >
                                  <Eye
                                    className="w-3.5 h-3.5"
                                    strokeWidth={2.5}
                                  />
                                </button>

                                <div
                                  className={cn(
                                    "w-full p-3 rounded-lg border text-left transition-all flex items-center gap-2 opacity-50",
                                    `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                  )}
                                >
                                  <div className="flex-1">
                                    <div
                                      className={`font-semibold text-base ${themeClasses.textMuted}`}
                                    >
                                      {account.name}
                                    </div>
                                    <div
                                      className={`text-xs ${themeClasses.textFaint} capitalize mt-0.5`}
                                    >
                                      {account.type}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <AnimatePresence mode="popLayout">
                    {accounts.map((account: any, index: number) => (
                      <motion.div
                        key={account.id}
                        layout
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={{ duration: 0.2, delay: index * 0.03 }}
                        className="relative"
                      >
                        <button
                          onClick={() => {
                            if (navigator.vibrate) navigator.vibrate(10);
                            setSelectedAccountId(account.id);
                            const next = getNextStep();
                            if (next) {
                              setStep(next);
                            } else {
                              void handleSubmit({ accountId: account.id });
                            }
                          }}
                          className={cn(
                            "w-full p-3 rounded-lg border text-left transition-all active:scale-[0.98]",
                            selectedAccountId === account.id
                              ? `neo-card ${themeClasses.borderActive} ${themeClasses.bgActive} neo-glow-sm`
                              : `neo-card ${themeClasses.border} bg-bg-card-custom ${themeClasses.borderHover} ${themeClasses.bgHover}`,
                          )}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex-1">
                              <div
                                className={`font-semibold text-base ${themeClasses.textHighlight}`}
                              >
                                {account.name}
                              </div>
                              <div className="text-xs text-accent/70 capitalize mt-0.5">
                                {account.type}
                              </div>
                            </div>
                            {selectedAccountId === account.id && (
                              <CheckIcon className="w-5 h-5 text-secondary drop-shadow-[0_0_8px_rgba(6,182,212,0.5)]" />
                            )}
                          </div>
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                )}

                {/* Add New Account Button */}
                {!editModeAccount && (
                  <button
                    onClick={() => setShowNewAccountDrawer(true)}
                    style={{ animationDelay: `${accounts.length * 40}ms` }}
                    className={`w-full p-3 rounded-lg border-2 border-dashed ${themeClasses.dashedBorder} ${themeClasses.dashedBorderHover} text-center transition-all active:scale-[0.98] category-appear bg-transparent ${themeClasses.dashedBgHover}`}
                  >
                    <div
                      className={`flex items-center justify-center gap-2 ${themeClasses.textMuted} ${themeClasses.textHover}`}
                    >
                      <PlusIcon className="w-5 h-5" />
                      <span className="font-medium">New Account</span>
                    </div>
                  </button>
                )}
              </div>

              {!editModeAccount && accounts.length > 0 && (
                <p
                  className={`text-[10px] ${themeClasses.textFaint} text-center`}
                >
                  Hold to edit accounts
                </p>
              )}
            </div>
          )}

          {step === "category" && (
            <div key="category-step" className="space-y-3 step-slide-in">
              {!editModeCategory &&
                selectedAccount?.type === "expense" &&
                Number(amount) > 0 &&
                !isDebt &&
                !isSplitBill && (
                  <Button
                    variant="outline"
                    disabled={savingDraft}
                    onClick={() => void handleSubmit({ later: true })}
                  >
                    Categorize later
                  </Button>
                )}
              <div className="flex items-center justify-between">
                <p
                  className={cn(
                    "text-[10px] font-medium uppercase tracking-wider",
                    themeClasses.textFaint,
                  )}
                >
                  Category
                </p>
                {editModeCategory && (
                  <button
                    onClick={exitEditModeCategory}
                    className={`flex items-center gap-1 text-xs ${themeClasses.textMuted} ${themeClasses.textHover} transition-colors animate-in fade-in`}
                  >
                    <X className="w-4 h-4" />
                    Done
                  </button>
                )}
              </div>

              {editModeCategory && (
                <p
                  className={`text-xs ${themeClasses.textAccent} animate-in fade-in slide-in-from-top-2`}
                >
                  Drag to reorder • Tap{" "}
                  <span className="inline-flex items-center justify-center w-4 h-4 bg-amber-500 rounded-full mx-0.5">
                    <EyeOff className="w-2.5 h-2.5 text-white" />
                  </span>{" "}
                  to hide
                </p>
              )}

              <div {...categoryLongPress}>
                {editModeCategory ? (
                  <>
                    <Reorder.Group
                      axis="y"
                      values={orderedCategories.filter(
                        (c: any) => c.visible !== false,
                      )}
                      onReorder={handleCategoriesReorder}
                      className="space-y-2 pb-4"
                    >
                      {orderedCategories
                        .filter((c: any) => c.visible !== false)
                        .map((category: any) => {
                          const color = category.color || "#22d3ee";
                          const IconComponent = getCategoryIcon(
                            category.name,
                            category.slug,
                          );

                          return (
                            <Reorder.Item
                              key={category.id}
                              value={category}
                              className="relative"
                              whileDrag={{
                                scale: 1.02,
                                boxShadow: "0 8px 20px rgba(0,0,0,0.3)",
                                zIndex: 50,
                              }}
                            >
                              <motion.div
                                animate={{
                                  rotate: [0, -0.3, 0.3, 0],
                                }}
                                transition={{
                                  rotate: {
                                    repeat: Infinity,
                                    duration: 0.4,
                                    ease: "easeInOut",
                                  },
                                }}
                              >
                                {/* Hide button - EyeOff icon */}
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setDeleteConfirm({
                                      id: category.id,
                                      name: category.name,
                                      color: color,
                                      type: "category",
                                      step: "first",
                                    });
                                  }}
                                  className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-amber-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                                >
                                  <EyeOff
                                    className="w-3.5 h-3.5"
                                    strokeWidth={2.5}
                                  />
                                </button>

                                <div
                                  className={cn(
                                    "w-full p-3 rounded-lg border text-left transition-all flex items-center gap-3",
                                    `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                  )}
                                >
                                  {/* Drag handle */}
                                  <div
                                    className={`${themeClasses.textFaint} cursor-grab active:cursor-grabbing`}
                                  >
                                    <GripVertical className="w-5 h-5" />
                                  </div>
                                  <div
                                    style={{
                                      color: color,
                                      filter: `drop-shadow(0 0 6px ${color}80)`,
                                    }}
                                  >
                                    <IconComponent className="w-6 h-6" />
                                  </div>
                                  <span
                                    className={`font-semibold text-sm ${themeClasses.textHighlight} flex-1`}
                                  >
                                    {category.name}
                                  </span>
                                </div>
                              </motion.div>
                            </Reorder.Item>
                          );
                        })}
                    </Reorder.Group>

                    {/* Hidden categories section */}
                    {orderedCategories.filter((c: any) => c.visible === false)
                      .length > 0 && (
                      <div
                        className={`mt-4 pt-4 border-t ${themeClasses.border}`}
                      >
                        <p
                          className={`text-xs ${themeClasses.textFaint} mb-2 flex items-center gap-1.5`}
                        >
                          <EyeOff className="w-3.5 h-3.5" />
                          Hidden categories
                        </p>
                        <div className="space-y-2">
                          {orderedCategories
                            .filter((c: any) => c.visible === false)
                            .map((category: any) => {
                              const color = category.color || "#22d3ee";
                              const IconComponent = getCategoryIcon(
                                category.name,
                                category.slug,
                              );

                              return (
                                <div key={category.id} className="relative">
                                  {/* Unhide button - Eye icon */}
                                  <button
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      try {
                                        await unhideCategoryMutation.mutateAsync(
                                          category.id,
                                        );
                                        toast.success("Category restored", {
                                          icon: ToastIcons.create,
                                        });
                                      } catch (error: unknown) {
                                        toast.error(
                                          getErrorMessage(
                                            error,
                                            "Failed to restore",
                                          ),
                                          { icon: ToastIcons.error },
                                        );
                                      }
                                    }}
                                    className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-emerald-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                                  >
                                    <Eye
                                      className="w-3.5 h-3.5"
                                      strokeWidth={2.5}
                                    />
                                  </button>

                                  <div
                                    className={cn(
                                      "w-full p-3 rounded-lg border text-left transition-all flex items-center gap-3 opacity-50",
                                      `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                    )}
                                  >
                                    <div style={{ color: `${color}60` }}>
                                      <IconComponent className="w-6 h-6" />
                                    </div>
                                    <span
                                      className={`font-semibold text-sm ${themeClasses.textMuted} flex-1`}
                                    >
                                      {category.name}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="grid grid-cols-3 gap-2 pb-4">
                    {orderedCategories.length === 0 ? (
                      <div className="col-span-2 text-center py-4">
                        <p className={`text-xs ${themeClasses.textFaint} mb-3`}>
                          No categories yet
                        </p>
                      </div>
                    ) : (
                      <AnimatePresence mode="popLayout">
                        {orderedCategories.map(
                          (category: any, index: number) => {
                            const active = selectedCategoryId === category.id;
                            const color = category.color || "#22d3ee";
                            const suggested =
                              !active &&
                              merchantSuggestion?.category.id === category.id;

                            return (
                              <motion.div
                                key={category.id}
                                layout
                                initial={{ opacity: 0, scale: 0.9 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.8 }}
                                transition={{
                                  duration: 0.2,
                                  delay: index * 0.02,
                                }}
                                className="relative"
                              >
                                <button
                                  onClick={() => selectCategory(category)}
                                  disabled={addTransactionMutation.isPending}
                                  style={{
                                    borderColor:
                                      active || suggested ? color : undefined,
                                    backgroundColor: active
                                      ? `${color}20`
                                      : undefined,
                                    boxShadow: active
                                      ? `0 0 15px ${color}40, inset 0 0 0 1px ${color}40`
                                      : undefined,
                                    ...(suggested
                                      ? ({
                                          "--suggest-glow-color": `${color}59`,
                                          "--suggest-glow-color-strong": `${color}A6`,
                                        } as CSSProperties)
                                      : {}),
                                  }}
                                  className={cn(
                                    "w-full p-3 rounded-lg border text-left transition-all min-h-[60px] active:scale-95",
                                    suggested && "suggest-glow",
                                    active
                                      ? "neo-card neo-glow-sm"
                                      : `neo-card ${themeClasses.border} bg-bg-card-custom ${themeClasses.borderHover} hover:bg-primary/5`,
                                    addTransactionMutation.isPending &&
                                      "opacity-50 cursor-not-allowed",
                                  )}
                                >
                                  <div className="flex flex-col items-center justify-center gap-1.5 h-full">
                                    {(() => {
                                      const IconComponent = getCategoryIcon(
                                        category.name,
                                        category.slug,
                                      );
                                      return (
                                        <div
                                          className="flex items-center justify-center w-8 h-8 rounded-full flex-shrink-0 transition-all"
                                          style={{
                                            backgroundColor: color,
                                            color: "#fff",
                                            boxShadow: active
                                              ? `0 0 14px ${color}60`
                                              : `0 0 6px ${color}30`,
                                          }}
                                        >
                                          <IconComponent className="w-4 h-4" />
                                        </div>
                                      );
                                    })()}
                                    <span
                                      className={cn(
                                        "font-semibold text-center text-xs",
                                        !active && themeClasses.textHighlight,
                                      )}
                                      style={active ? { color } : undefined}
                                    >
                                      {category.name}
                                    </span>
                                  </div>
                                </button>
                              </motion.div>
                            );
                          },
                        )}
                      </AnimatePresence>
                    )}
                    {/* Add New Category Button - at bottom */}
                    <button
                      onClick={() => setShowNewCategoryDrawer(true)}
                      className={`p-3 rounded-lg border-2 border-dashed ${themeClasses.dashedBorder} ${themeClasses.dashedBorderHover} text-center transition-all active:scale-95 min-h-[65px] bg-transparent ${themeClasses.dashedBgHover} flex flex-col items-center justify-center gap-1 category-appear`}
                    >
                      <PlusIcon
                        className={`w-6 h-6 ${themeClasses.textMuted}`}
                      />
                      <span className={`text-xs ${themeClasses.textMuted}`}>
                        New
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {!editModeCategory && (
                <MerchantNoteInput
                  value={description}
                  onChange={setDescription}
                />
              )}

              {!editModeCategory && orderedCategories.length > 0 && (
                <p
                  className={`text-[10px] ${themeClasses.textFaint} text-center -mt-2`}
                >
                  Hold to edit categories
                </p>
              )}
            </div>
          )}

          {step === "subcategory" && (
            <div
              key="subcategory-step"
              className="space-y-4 step-slide-in pb-4"
            >
              {orderedSubcategories.length > 0 && (
                <>
                  <div className="flex items-center justify-between">
                    <p
                      className={cn(
                        "text-[10px] font-medium uppercase tracking-wider",
                        themeClasses.textFaint,
                      )}
                    >
                      Subcategory
                    </p>
                    {editModeSubcategory && (
                      <button
                        onClick={exitEditModeSubcategory}
                        className={`flex items-center gap-1 text-xs ${themeClasses.textMuted} ${themeClasses.textHover} transition-colors animate-in fade-in`}
                      >
                        <X className="w-4 h-4" />
                        Done
                      </button>
                    )}
                  </div>

                  {editModeSubcategory && (
                    <p
                      className={`text-xs ${themeClasses.textAccent} animate-in fade-in slide-in-from-top-2`}
                    >
                      Drag to reorder • Tap{" "}
                      <span className="inline-flex items-center justify-center w-4 h-4 bg-amber-500 rounded-full mx-0.5">
                        <EyeOff className="w-2.5 h-2.5 text-white" />
                      </span>{" "}
                      to hide
                    </p>
                  )}

                  <div {...subcategoryLongPress}>
                    {editModeSubcategory ? (
                      <>
                        <Reorder.Group
                          axis="y"
                          values={orderedSubcategories.filter(
                            (s: any) => s.visible !== false,
                          )}
                          onReorder={handleSubcategoriesReorder}
                          className="space-y-2"
                        >
                          {orderedSubcategories
                            .filter((s: any) => s.visible !== false)
                            .map((sub: any) => {
                              const color = sub.color || "#22d3ee";
                              const IconComponent = getCategoryIcon(sub.name);

                              return (
                                <Reorder.Item
                                  key={sub.id}
                                  value={sub}
                                  className="relative"
                                  whileDrag={{
                                    scale: 1.02,
                                    boxShadow: "0 8px 20px rgba(0,0,0,0.3)",
                                    zIndex: 50,
                                  }}
                                >
                                  <motion.div
                                    animate={{
                                      rotate: [0, -0.3, 0.3, 0],
                                    }}
                                    transition={{
                                      rotate: {
                                        repeat: Infinity,
                                        duration: 0.4,
                                        ease: "easeInOut",
                                      },
                                    }}
                                  >
                                    {/* Hide button - EyeOff icon */}
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setDeleteConfirm({
                                          id: sub.id,
                                          name: sub.name,
                                          color: color,
                                          type: "subcategory",
                                          step: "first",
                                        });
                                      }}
                                      className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-amber-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                                    >
                                      <EyeOff
                                        className="w-3.5 h-3.5"
                                        strokeWidth={2.5}
                                      />
                                    </button>

                                    <div
                                      className={cn(
                                        "w-full p-3 rounded-lg border text-left transition-all flex items-center gap-3",
                                        `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                      )}
                                    >
                                      {/* Drag handle */}
                                      <div
                                        className={`${themeClasses.textFaint} cursor-grab active:cursor-grabbing`}
                                      >
                                        <GripVertical className="w-5 h-5" />
                                      </div>
                                      <div
                                        style={{
                                          color: color,
                                          filter: `drop-shadow(0 0 6px ${color}80)`,
                                        }}
                                      >
                                        <IconComponent className="w-5 h-5" />
                                      </div>
                                      <span
                                        className={`font-semibold text-sm ${themeClasses.textHighlight} flex-1`}
                                      >
                                        {sub.name}
                                      </span>
                                    </div>
                                  </motion.div>
                                </Reorder.Item>
                              );
                            })}
                        </Reorder.Group>

                        {/* Hidden subcategories section */}
                        {orderedSubcategories.filter(
                          (s: any) => s.visible === false,
                        ).length > 0 && (
                          <div
                            className={`mt-4 pt-4 border-t ${themeClasses.border}`}
                          >
                            <p
                              className={`text-xs ${themeClasses.textFaint} mb-2 flex items-center gap-1.5`}
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                              Hidden subcategories
                            </p>
                            <div className="space-y-2">
                              {orderedSubcategories
                                .filter((s: any) => s.visible === false)
                                .map((sub: any) => {
                                  const color = sub.color || "#22d3ee";
                                  const IconComponent = getCategoryIcon(
                                    sub.name,
                                  );

                                  return (
                                    <div key={sub.id} className="relative">
                                      {/* Unhide button - Eye icon */}
                                      <button
                                        onClick={async (e) => {
                                          e.stopPropagation();
                                          try {
                                            await unhideCategoryMutation.mutateAsync(
                                              sub.id,
                                            );
                                            toast.success(
                                              "Subcategory restored",
                                              { icon: ToastIcons.create },
                                            );
                                          } catch (error: unknown) {
                                            toast.error(
                                              getErrorMessage(
                                                error,
                                                "Failed to restore",
                                              ),
                                              { icon: ToastIcons.error },
                                            );
                                          }
                                        }}
                                        className="absolute -top-2 -left-2 z-20 w-6 h-6 rounded-full flex items-center justify-center bg-emerald-500 text-white shadow-lg transform transition-transform hover:scale-110 active:scale-95 animate-in fade-in zoom-in duration-200"
                                      >
                                        <Eye
                                          className="w-3.5 h-3.5"
                                          strokeWidth={2.5}
                                        />
                                      </button>

                                      <div
                                        className={cn(
                                          "w-full p-3 rounded-lg border text-left transition-all flex items-center gap-3 opacity-50",
                                          `neo-card ${themeClasses.border} bg-bg-card-custom`,
                                        )}
                                      >
                                        <div style={{ color: `${color}60` }}>
                                          <IconComponent className="w-5 h-5" />
                                        </div>
                                        <span
                                          className={`font-semibold text-sm ${themeClasses.textMuted} flex-1`}
                                        >
                                          {sub.name}
                                        </span>
                                      </div>
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => setSelectedSubcategoryId(undefined)}
                          className={cn(
                            "p-3 rounded-lg border text-center transition-all active:scale-95 min-h-[55px] flex flex-col items-center justify-center gap-1 category-appear",
                            !selectedSubcategoryId
                              ? `neo-card ${themeClasses.borderActive} ${themeClasses.bgActive} neo-glow shadow-lg`
                              : `neo-card ${themeClasses.border} bg-bg-card-custom ${themeClasses.borderHover} ${themeClasses.bgHover}`,
                          )}
                        >
                          <MinusCircle
                            className={cn(
                              "w-5 h-5",
                              !selectedSubcategoryId
                                ? themeClasses.text
                                : themeClasses.textMuted,
                            )}
                          />
                          <span
                            className={cn(
                              "font-semibold text-xs",
                              !selectedSubcategoryId
                                ? themeClasses.text
                                : themeClasses.textHighlight,
                            )}
                          >
                            None
                          </span>
                        </button>
                        <AnimatePresence mode="popLayout">
                          {orderedSubcategories.map(
                            (sub: any, index: number) => {
                              const active = selectedSubcategoryId === sub.id;
                              const color = sub.color || "#22d3ee";
                              const suggested =
                                !active && suggestedSubcategoryId === sub.id;
                              return (
                                <motion.div
                                  key={sub.id}
                                  layout
                                  initial={{ opacity: 0, scale: 0.9 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0, scale: 0.8 }}
                                  transition={{
                                    duration: 0.2,
                                    delay: index * 0.02,
                                  }}
                                  className="relative"
                                >
                                  <button
                                    onClick={() => {
                                      if (navigator.vibrate)
                                        navigator.vibrate(10);
                                      setSelectedSubcategoryId(sub.id);
                                      const next = getNextStep();
                                      if (next) setStep(next);
                                    }}
                                    style={{
                                      borderColor:
                                        active || suggested ? color : undefined,
                                      backgroundColor: active
                                        ? `${color}25`
                                        : undefined,
                                      boxShadow: active
                                        ? `0 0 15px ${color}40`
                                        : undefined,
                                      ...(suggested
                                        ? ({
                                            "--suggest-glow-color": `${color}59`,
                                            "--suggest-glow-color-strong": `${color}A6`,
                                          } as CSSProperties)
                                        : {}),
                                    }}
                                    className={cn(
                                      "w-full p-3 rounded-lg border text-center transition-all min-h-[55px] flex flex-col items-center justify-center gap-1 active:scale-95",
                                      suggested && "suggest-glow",
                                      active
                                        ? "neo-card neo-glow shadow-lg"
                                        : `neo-card ${themeClasses.border} bg-bg-card-custom ${themeClasses.borderHover} ${themeClasses.bgHover}`,
                                    )}
                                  >
                                    {(() => {
                                      const IconComponent = getCategoryIcon(
                                        sub.name,
                                      );
                                      return (
                                        <div
                                          className="flex items-center justify-center w-7 h-7 rounded-full flex-shrink-0 transition-all"
                                          style={{
                                            backgroundColor: color,
                                            color: "#fff",
                                            boxShadow: active
                                              ? `0 0 12px ${color}60`
                                              : `0 0 5px ${color}30`,
                                          }}
                                        >
                                          <IconComponent className="w-3.5 h-3.5" />
                                        </div>
                                      );
                                    })()}
                                    <span
                                      className={cn(
                                        "font-semibold text-xs",
                                        !active && themeClasses.textHighlight,
                                      )}
                                      style={active ? { color } : undefined}
                                    >
                                      {sub.name}
                                    </span>
                                  </button>
                                </motion.div>
                              );
                            },
                          )}
                        </AnimatePresence>
                        {/* Add New Subcategory Button */}
                        <button
                          onClick={() => setShowNewSubcategoryDrawer(true)}
                          className={`p-3 rounded-lg border-2 border-dashed ${themeClasses.dashedBorder} ${themeClasses.dashedBorderHover} text-center transition-all active:scale-95 min-h-[55px] bg-transparent ${themeClasses.dashedBgHover} flex flex-col items-center justify-center gap-1 category-appear`}
                        >
                          <PlusIcon
                            className={`w-5 h-5 ${themeClasses.textMuted}`}
                          />
                          <span className={`text-xs ${themeClasses.textMuted}`}>
                            New
                          </span>
                        </button>
                      </div>
                    )}
                  </div>

                  {!editModeSubcategory && (
                    <MerchantNoteInput
                      value={description}
                      onChange={setDescription}
                    />
                  )}

                  {!editModeSubcategory && orderedSubcategories.length > 0 && (
                    <p
                      className={`text-[10px] ${themeClasses.textFaint} text-center`}
                    >
                      Hold to edit subcategories
                    </p>
                  )}
                </>
              )}

              {/* Show add button when no subcategories exist */}
              {orderedSubcategories.length === 0 && (
                <div className="space-y-3">
                  <p
                    className={cn(
                      "text-[10px] font-medium uppercase tracking-wider",
                      themeClasses.textFaint,
                    )}
                  >
                    Subcategory
                  </p>
                  <button
                    onClick={() => setShowNewSubcategoryDrawer(true)}
                    className={`w-full p-4 rounded-lg border-2 border-dashed ${themeClasses.dashedBorder} ${themeClasses.dashedBorderHover} text-center transition-all active:scale-95 bg-transparent ${themeClasses.dashedBgHover} flex flex-col items-center justify-center gap-2`}
                  >
                    <PlusIcon className={`w-6 h-6 ${themeClasses.textMuted}`} />
                    <span className={`text-sm ${themeClasses.textMuted}`}>
                      Add subcategory
                    </span>
                    <span className={`text-xs ${themeClasses.textFaint}`}>
                      Optional - for more detailed tracking
                    </span>
                  </button>
                  <MerchantNoteInput
                    value={description}
                    onChange={setDescription}
                  />
                </div>
              )}

              <Button
                size="lg"
                className="w-full h-12 text-base font-semibold neo-gradient text-white border-0 shadow-lg hover:shadow-xl hover:scale-[1.02] transition-all active:scale-[0.98]"
                onClick={() => {
                  if (navigator.vibrate) navigator.vibrate(10);
                  const next = getNextStep();
                  if (next) {
                    setStep(next);
                  } else {
                    handleSubmit();
                  }
                }}
                disabled={addTransactionMutation.isPending}
              >
                {addTransactionMutation.isPending
                  ? "Adding..."
                  : getNextStepLabel(getNextStep())}
              </Button>
            </div>
          )}
        </div>

        {checkChoice && !explainId && (
          <Sheet
            open
            onOpenChange={(open) => {
              if (!open) setCheckChoice(null);
            }}
          >
            <SheetContent
              side="bottom"
              aria-describedby={undefined}
              className={cn("wallet-count-sheet z-[110] gap-0 rounded-t-3xl border-t", themeClasses.bgPage, themeClasses.border, themeClasses.textHighlight)}
            >
              <div className="mx-auto w-full max-w-lg space-y-2">
                <SheetHeader className="min-h-16 justify-center pe-12">
                  <SheetTitle className={cn("text-lg", themeClasses.textHighlight)}>{checkChoice.canExplain ? "Explain a cash count?" : "Wallet owner’s cash count"}</SheetTitle>
                </SheetHeader>
                {checkChoice.counts.map((c) => (
                  <button type="button"
                    className={cn("flex min-h-12 w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm", themeClasses.border, themeClasses.bgSurface, themeClasses.textHighlight)}
                    key={c.id}
                    disabled={!checkChoice.canExplain}
                    onClick={() => setExplainId(c.id)}
                  >
                    <span>{c.date}</span>
                    <span className="font-semibold tabular-nums">
                      {currencySymbol}
                      {Math.abs(c.remaining).toFixed(2)} short
                    </span>
                  </button>
                ))}
                <Button
                  className="wallet-primary min-h-12 w-full rounded-xl"
                  onClick={checkChoice.separate}
                >
                  Separate purchase
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        )}
        {checkChoice && explainId && (
          <WalletCountReceipt
            accountId={checkChoice.accountId}
            checkId={explainId}
            currency={selectedAccount?.currency}
            open
            canExplain
            prefill={checkChoice.prefill}
            onExplained={checkChoice.complete}
            onOpenChange={(open) => {
              if (!open) setExplainId(null);
            }}
          />
        )}
        <CalculatorDialog
          open={showCalculator}
          onOpenChange={setShowCalculator}
          initialValue={amount || "0"}
          onResult={(result) => {
            const rounded = parseFloat(result).toFixed(2);
            setAmount(rounded);
          }}
        />

        <ReceiptSheet
          open={showReceiptSheet}
          onClose={() => setShowReceiptSheet(false)}
          onCapture={(file) => {
            setPendingReceiptFile(file);
            setShowReceiptSheet(false);
          }}
          onRemoved={() => {
            setPendingReceiptFile(null);
            setShowReceiptSheet(false);
          }}
        />

        <NewAccountDrawer
          open={showNewAccountDrawer}
          onOpenChange={setShowNewAccountDrawer}
          onAccountCreated={(accountId) => {
            // Auto-select the newly created account
            setSelectedAccountId(accountId);
          }}
        />

        <AccountCurrencyDialog
          open={!!currencyDialogAccount}
          onOpenChange={(open) => {
            if (!open) setCurrencyDialogAccount(null);
          }}
          account={currencyDialogAccount}
        />

        {selectedAccountId && (
          <NewCategoryDrawer
            open={showNewCategoryDrawer}
            onOpenChange={setShowNewCategoryDrawer}
            accountId={selectedAccountId}
            onCategoryCreated={async (categoryId: string) => {
              // Refetch categories to get the new subcategories
              await refetchCategories();
              // Auto-select the newly created category
              setSelectedCategoryId(categoryId);
              // Navigate to subcategory step if it's in the flow
              if (stepFlow.includes("subcategory")) {
                setStep("subcategory");
              }
            }}
          />
        )}

        {selectedAccountId && selectedCategoryId && selectedCategory && (
          <NewSubcategoryDrawer
            open={showNewSubcategoryDrawer}
            onOpenChange={setShowNewSubcategoryDrawer}
            accountId={selectedAccountId}
            parentCategoryId={selectedCategoryId}
            parentCategoryName={selectedCategory.name}
            parentCategoryColor={selectedCategory.color || "#22d3ee"}
            onSubcategoryCreated={async (subcategoryId: string) => {
              // Refetch categories to get the new subcategory
              await refetchCategories();
              // Auto-select the newly created subcategory
              setSelectedSubcategoryId(subcategoryId);
            }}
          />
        )}

        {/* Delete Confirmation Drawer */}
        <Drawer
          open={deleteConfirm !== null}
          onOpenChange={(open) => !open && setDeleteConfirm(null)}
        >
          <DrawerContent
            className={`bg-bg-dark border-t ${themeClasses.border}`}
          >
            <DrawerHeader className="text-center pb-2">
              <div className="mx-auto w-12 h-12 rounded-full bg-amber-500/20 flex items-center justify-center mb-2">
                <EyeOff className="w-6 h-6 text-amber-500" />
              </div>
              <DrawerTitle
                className={cn(
                  "text-lg font-semibold",
                  deleteConfirm?.step === "second"
                    ? "text-amber-400"
                    : themeClasses.text,
                )}
              >
                {deleteConfirm?.step === "first"
                  ? `Hide ${deleteConfirm?.type === "account" ? "Account" : deleteConfirm?.type === "category" ? "Category" : "Subcategory"}?`
                  : "Confirm hiding?"}
              </DrawerTitle>
              <DrawerDescription
                className={`${themeClasses.textMuted} text-sm`}
              >
                {deleteConfirm?.step === "first" ? (
                  <>
                    You're about to hide{" "}
                    <span
                      className="font-semibold"
                      style={{ color: deleteConfirm?.color || "#22d3ee" }}
                    >
                      {deleteConfirm?.name}
                    </span>
                    . It will be hidden from view but your data is safe.
                  </>
                ) : (
                  <>
                    <span
                      className="font-semibold"
                      style={{ color: deleteConfirm?.color || "#22d3ee" }}
                    >
                      {deleteConfirm?.name}
                    </span>{" "}
                    will be hidden from selection.
                    {deleteConfirm?.type === "category" && (
                      <span className={`block mt-1 ${themeClasses.textFaint}`}>
                        Subcategories will also be hidden.
                      </span>
                    )}
                    <span className="block mt-1 text-emerald-400">
                      Your transactions remain safe.
                    </span>
                  </>
                )}
              </DrawerDescription>
            </DrawerHeader>

            <DrawerFooter className="pt-2 pb-6">
              <Button
                onClick={handleDeleteConfirm}
                disabled={isDeleting}
                className={cn(
                  "w-full h-12 text-base font-semibold border-0 shadow-lg transition-all",
                  deleteConfirm?.step === "first"
                    ? "bg-amber-500/80 hover:bg-amber-500 text-white"
                    : "bg-amber-600 hover:bg-amber-700 text-white",
                )}
              >
                {isDeleting
                  ? "Hiding..."
                  : deleteConfirm?.step === "first"
                    ? "Yes, Hide"
                    : "Hide from view"}
              </Button>
              <DrawerClose asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full h-11 bg-transparent",
                    themeClasses.border,
                    themeClasses.text,
                  )}
                >
                  Cancel
                </Button>
              </DrawerClose>
            </DrawerFooter>
          </DrawerContent>
        </Drawer>

        {/* Backdrop for clicking outside to exit edit mode */}
        {/* z-[44] keeps it BELOW content (z-[45]) but above regular elements */}
        <AnimatePresence>
          {isAnyEditMode && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              onClick={exitAllEditModes}
              className="fixed inset-0 z-[44] bg-black/20"
              style={{ top: `${headerHeight}px` }}
            />
          )}
        </AnimatePresence>

        {/* Floating Done Button for edit mode */}
        <AnimatePresence>
          {isAnyEditMode && (
            <motion.button
              initial={{ opacity: 0, scale: 0.8, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.8, y: 20 }}
              transition={{ type: "spring", stiffness: 400, damping: 25 }}
              onClick={exitAllEditModes}
              style={{
                bottom: `calc(env(safe-area-inset-bottom) + ${MOBILE_NAV_HEIGHT + 16}px)`,
              }}
              className="fixed right-4 z-[999] w-14 h-14 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-600 text-white shadow-lg shadow-emerald-500/30 flex items-center justify-center active:scale-95 transition-transform"
            >
              <Check className="w-7 h-7" strokeWidth={3} />
            </motion.button>
          )}
        </AnimatePresence>
      </>
    </div>
  );
}

/**
 * Keep the form provider at the component boundary so every render path
 * (route page, tab shell, and SSR) supplies the context before the hook runs.
 */
export default function MobileExpenseForm() {
  return (
    <ExpenseFormProvider>
      <MobileExpenseFormContent />
    </ExpenseFormProvider>
  );
}
