"use client";

import {
  CheckIcon,
  ChevronLeftIcon,
  MicIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "@/components/icons/FuturisticIcons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useUser } from "@/contexts/UserContext";
import { useCategories, type UICategory } from "@/features/categories/useCategoriesQuery";
import {
  useConfirmDraft,
  useDeleteDraft,
  useDrafts,
} from "@/features/drafts/useDrafts";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { classifyDraft } from "@/lib/walletCash";
import { format, parseISO } from "date-fns";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { WalletDraftCategoryPicker } from "./WalletDraftCategoryPicker";

interface DraftsDrawerProps {
  focusId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function DraftCategorySelect({ label, value, choices, onChange }: {
  label: string;
  value: string;
  choices: UICategory[];
  onChange: (id: string) => void;
}) {
  const tc = useThemeClasses();
  return (
    <div>
      <Label className={cn("text-sm", tc.text)}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label} className={cn("min-h-11", tc.inputBg, tc.border)}>
          <SelectValue placeholder={`Select ${label.toLowerCase()}`} />
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice.id} value={choice.id} className="min-h-11">{choice.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function WalletDrafts({ accountId, active = true }: { accountId: string; active?: boolean }) {
  const viewer = useUser()?.id;
  if (!viewer) return null;
  return (
    <section aria-label="Drafts" hidden={!active} className="min-w-0 space-y-3">
      <DraftList key={viewer + ":" + accountId} accountId={accountId} active={active} />
    </section>
  );
}

function DraftList({ accountId, active = true, focusId, onEmpty }: {
  accountId?: string;
  active?: boolean;
  focusId?: string;
  onEmpty?: () => void;
}) {
  const themeClasses = useThemeClasses();
  const { data: draftsData = [], isLoading, isError, refetch, isFetching } = useDrafts(accountId, active);
  const deleteDraftMutation = useDeleteDraft(accountId);
  const confirmDraftMutation = useConfirmDraft(accountId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [choosingParent, setChoosingParent] = useState(false);
  const focusTarget = useRef<string | null>(null);
  const [editForm, setEditForm] = useState({
    amount: "",
    category_id: "",
    subcategory_id: "",
    description: "",
    date: "",
    account_id: "",
  });
  const categoryQuery = useCategories(active && editingId ? editForm.account_id : undefined);
  const categories = categoryQuery.data ?? [];

  // Ensure drafts is always an array
  const drafts = Array.isArray(draftsData)
    ? draftsData.filter((draft) => (!focusId || draft.id === focusId)
      && (!accountId || (draft.account_id === accountId && !draft.scheduled_date)))
    : [];
  const walletEdit = accountId && drafts.find((draft) => draft.id === editingId);
  const visibleDrafts = walletEdit ? [walletEdit] : drafts;

  // Get parent categories (no parent_id)
  const parentCategories = accountId ? [] : categories.filter((category) => !category.parent_id);

  // Get subcategories for selected category
  const subcategories = !accountId && editForm.category_id
    ? categories.filter((category) => category.parent_id === editForm.category_id)
    : [];

  const startEditing = useCallback((draft: (typeof drafts)[0]) => {
    setEditingId(draft.id);
    setChoosingParent(false);
    setEditForm({
      amount: draft.amount.toString(),
      category_id: draft.category_id || "",
      subcategory_id: draft.subcategory_id || "",
      description: draft.description || "",
      date: draft.date,
      account_id: draft.account_id,
    });
  }, []);

  const focused = focusId && drafts.find((draft) => draft.id === focusId);
  useEffect(() => {
    if (active && focused) startEditing(focused);
  }, [active, focused, startEditing]);
  const cancelEditing = () => {
    setEditingId(null);
    setEditForm({
      amount: "",
      category_id: "",
      subcategory_id: "",
      description: "",
      date: "",
      account_id: "",
    });
  };

  const focusIfRequested = (button: HTMLButtonElement | null, target: string) => {
    if (button && focusTarget.current === target) {
      focusTarget.current = null;
      button.focus();
    }
  };

  const usesSavedCategory = !!walletEdit && editForm.category_id === walletEdit.category_id
    && editForm.subcategory_id === (walletEdit.subcategory_id ?? "");
  const walletFieldsValid = !!editForm.date && Number.isFinite(Number(editForm.amount))
    && Number(editForm.amount) !== 0 && (!!categoryQuery.data || usesSavedCategory);

  const confirmDraft = (draftId: string) => {
    if (draftId !== editingId || !drafts.some((draft) => draft.id === draftId && draft.account_id === editForm.account_id)) return;
    if (confirmDraftMutation.isPending || (accountId && !walletFieldsValid)) return;
    if (!editForm.amount || !editForm.category_id) {
      toast.error("Please fill in amount and category");
      return;
    }

    // Optimistic - UI updates instantly
    confirmDraftMutation.mutate(
      {
        id: draftId,
        ...editForm,
      },
      {
        onSuccess: () => {
          cancelEditing();
          // Close drawer if no more drafts
          if (drafts.length === 1) onEmpty?.();
        },
        onError: (error) => {
          toast.error(
            error instanceof Error
              ? error.message
              : "Failed to confirm transaction",
          );
        },
      },
    );
  };

  const deleteDraft = (draftId: string) => {
    if (!drafts.some((draft) => draft.id === draftId)) return;
    // Optimistic - draft disappears instantly, hook handles toast with Undo
    deleteDraftMutation.mutate(draftId, {
      onSuccess: () => {
        if (editingId === draftId) cancelEditing();
        // Close drawer if no more drafts
        if (drafts.length === 1) onEmpty?.();
      },
      onError: (error) => {
        toast.error(
          error instanceof Error ? error.message : "Failed to delete draft",
        );
      },
    });
  };

  const getConfidenceBadge = (score: number | null) => {
    if (!score) return null;
    const percentage = Math.round(score * 100);
    return (
      <Badge
        variant="outline"
        className={cn(
          "text-xs px-2 py-0.5",
          themeClasses.border,
          themeClasses.text,
        )}
      >
        {percentage}% match
      </Badge>
    );
  };

  if (!active) return null;
  if (isError) return (
    <div className={cn("flex items-center justify-between text-sm", themeClasses.text)}>
      <p role="status">Drafts unavailable</p>
      <Button type="button" variant="ghost" className="min-h-11" disabled={isFetching} onClick={() => void refetch()}>Retry</Button>
    </div>
  );
  if (accountId && editingId && confirmDraftMutation.isPending && !walletEdit) {
    return <p role="status" className={cn("py-4 text-sm", themeClasses.text)}>Confirming draft…</p>;
  }
  return (
    <>
      {isLoading ? (
        <div role="status" aria-label="Loading drafts" className="flex items-center justify-center py-8">
          <div
            className={`w-6 h-6 border-2 ${themeClasses.spinnerBorder} border-t-transparent rounded-full animate-spin`}
          />
        </div>
      ) : drafts.length === 0 ? (
        <div role="status" className="text-center py-8">
          {!accountId && <MicIcon
            className={`w-12 h-12 mx-auto mb-3 ${themeClasses.text}`}
          />}
          <p className={cn("font-medium", themeClasses.text)}>No drafts</p>
        </div>
      ) : (
        visibleDrafts.map((draft) => {
          const isEditing = editingId === draft.id;
          const isWalletEditor = !!accountId && isEditing;
          const treatment = accountId && draft.accounts?.type && draft.is_debt_return !== undefined
            ? classifyDraft({ ...draft, scheduled_date: draft.scheduled_date ?? null }, draft.accounts.type)
            : undefined;
          const treatmentBadge = treatment && (
            <Badge variant="outline" className={cn("shrink-0 text-xs", themeClasses.border, themeClasses.text)}>
              {treatment === "paid" ? "Already in balance" : "Needs review"}
            </Badge>
          );
          const amountInput = isEditing && (
            <Input
              id={`draft-amount-${draft.id}`}
              aria-label="Amount"
              type="text"
              inputMode="decimal"
              step="0.01"
              value={editForm.amount}
              onChange={(e) => setEditForm({ ...editForm, amount: e.target.value })}
              className={cn("min-h-11 min-w-0", themeClasses.inputBg, themeClasses.border,
                isWalletEditor && "border-0 bg-transparent px-1 text-right font-semibold tabular-nums shadow-none")}
            />
          );

          return (
            <div
              key={draft.id}
              data-wallet-draft-editor={isWalletEditor ? "" : undefined}
              role={isWalletEditor ? "group" : undefined}
              aria-label={isWalletEditor ? "Review draft" : undefined}
              className={cn(
                "rounded-xl border bg-bg-medium p-3 space-y-3",
                themeClasses.border,
                isEditing && themeClasses.borderActive,
              )}
            >
              {isWalletEditor ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className={cn("min-h-11 shrink-0 gap-1 px-1", themeClasses.text)}
                      ref={(button) => focusIfRequested(button, "wallet-draft-editor")}
                      onClick={() => {
                        focusTarget.current = draft.id;
                        cancelEditing();
                      }}
                    >
                      <ChevronLeftIcon className="size-4" />
                      Back to drafts
                    </Button>
                    <label className={cn("flex min-w-0 max-w-28 items-center gap-1 rounded-md border px-2", themeClasses.border, themeClasses.inputBg)}>
                      <span className={cn("shrink-0 text-sm", themeClasses.text)}>{getCurrencySymbol(draft.accounts?.currency)}</span>
                      {amountInput}
                    </label>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <p className={cn("line-clamp-2 min-w-0 break-words text-sm font-medium", themeClasses.textHighlight)}>
                      {draft.description || draft.voice_transcript}
                    </p>
                    {treatmentBadge}
                  </div>
                </div>
              ) : <div className="flex flex-wrap items-start justify-between gap-x-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`break-all text-xl font-bold tabular-nums ${themeClasses.textHighlight}`}
                    >
                      {getCurrencySymbol(draft.accounts?.currency)}
                      {Number(draft.amount).toFixed(2)}
                    </span>
                    {accountId ? treatmentBadge : getConfidenceBadge(draft.confidence_score)}
                  </div>
                  <p className={cn("text-xs mt-0.5", themeClasses.text)}>
                    {!accountId && draft.accounts?.name && <>{draft.accounts.name} · </>}
                    {format(parseISO(draft.date), "MMM d, yyyy")}
                  </p>
                </div>
                <div className="flex gap-1">
                  {!isEditing ? (
                    <>
                      {!accountId && <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Edit draft"
                        className="size-11"
                        onClick={() => startEditing(draft)}
                      >
                        <PencilIcon className="h-4 w-4" />
                      </Button>}
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label="Delete draft"
                        className="size-11"
                        onClick={() => deleteDraft(draft.id)}
                      >
                        <Trash2Icon className="h-4 w-4" />
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Cancel edit"
                      className="size-11"
                      onClick={cancelEditing}
                    >
                      <XIcon className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              </div>}

              {accountId && !isEditing && draft.description && draft.description !== draft.voice_transcript && (
                <p className={cn("break-words text-sm", themeClasses.textHighlight)}>{draft.description}</p>
              )}
              {/* Voice transcript */}
              {!isWalletEditor && draft.voice_transcript && (
                <div className={`text-sm ${themeClasses.text} italic`}>
                  "{draft.voice_transcript}"
                </div>
              )}

              {/* Category display or edit form */}
              {isEditing ? (
                <div
                  className={cn(
                    "space-y-3 pt-3 border-t",
                    themeClasses.border,
                  )}
                >
                  {!isWalletEditor && <div className="min-w-0">
                    <Label htmlFor={`draft-amount-${draft.id}`} className={cn("text-sm", themeClasses.text)}>
                      Amount
                    </Label>
                    {amountInput}
                  </div>}

                  {isWalletEditor ? (
                    <div className="min-w-0 space-y-2">
                      {categoryQuery.isError && (
                        <div className={cn("flex items-center justify-between text-sm", themeClasses.text)}>
                          <p role="status">Categories unavailable</p>
                          <Button type="button" variant="ghost" className="min-h-11" disabled={categoryQuery.isFetching}
                            onClick={() => void categoryQuery.refetch()}>Retry</Button>
                        </div>
                      )}
                      {categoryQuery.data ? (
                        <WalletDraftCategoryPicker
                          categories={categories}
                          choosingParent={choosingParent}
                          onChoosingParentChange={setChoosingParent}
                          categoryId={editForm.category_id}
                          subcategoryId={editForm.subcategory_id}
                          originalCategoryName={editForm.category_id === draft.category_id ? draft.category?.name : null}
                          originalSubcategoryName={editForm.subcategory_id === draft.subcategory_id ? draft.subcategory?.name : null}
                          onChange={(category_id, subcategory_id) => setEditForm((form) => ({ ...form, category_id, subcategory_id }))}
                        />
                      ) : <>
                        {!categoryQuery.isError && <p role="status" className={cn("text-sm", themeClasses.text)}>Loading categories…</p>}
                        {usesSavedCategory && editForm.category_id && (
                          <p className={cn("break-words text-sm", themeClasses.textHighlight)}>
                            {draft.category?.name || "Saved category"}
                            {editForm.subcategory_id && ` › ${draft.subcategory?.name || "Saved subcategory"}`}
                          </p>
                        )}
                      </>}
                    </div>
                  ) : (
                    <>
                      <DraftCategorySelect label="Category" value={editForm.category_id} choices={parentCategories}
                        onChange={(category_id) => setEditForm((form) => ({ ...form, category_id, subcategory_id: "" }))} />
                      {subcategories.length > 0 && (
                        <DraftCategorySelect label="Subcategory" value={editForm.subcategory_id} choices={subcategories}
                          onChange={(subcategory_id) => setEditForm((form) => ({ ...form, subcategory_id }))} />
                      )}
                    </>
                  )}

                  {isWalletEditor && (
                    <div className="min-w-0">
                      <Label htmlFor={`draft-date-${draft.id}`} className={cn("text-sm", themeClasses.text)}>Date</Label>
                      <Input
                        id={`draft-date-${draft.id}`}
                        type="date"
                        value={editForm.date}
                        onChange={(e) => setEditForm({ ...editForm, date: e.target.value })}
                        className={cn("min-h-11 min-w-0", themeClasses.inputBg, themeClasses.border)}
                      />
                    </div>
                  )}
                  {isWalletEditor && draft.voice_transcript && draft.voice_transcript !== draft.description && (
                    <p className={cn("break-words text-sm italic", themeClasses.text)}>"{draft.voice_transcript}"</p>
                  )}

                  <div>
                    <Label className={cn("text-sm", themeClasses.text)}>
                      Description
                    </Label>
                    <Input
                      aria-label="Description"
                      value={editForm.description}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          description: e.target.value,
                        })
                      }
                      placeholder="Optional description"
                      className={cn(
                        "min-h-11",
                        themeClasses.inputBg,
                        themeClasses.border,
                      )}
                    />
                  </div>

                  {/* Confirm button */}
                  <Button
                    type="button"
                    onClick={() => confirmDraft(draft.id)}
                    disabled={
                      confirmDraftMutation.isPending ||
                      !editForm.amount ||
                      !editForm.category_id ||
                      (isWalletEditor && !walletFieldsValid)
                    }
                    className="wallet-primary min-h-12 w-full rounded-xl"
                  >
                    {confirmDraftMutation.isPending ? (
                      <div className="size-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <>
                        <CheckIcon className="w-4 h-4 mr-2" />
                        Confirm
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                <div
                  className={cn(
                    "flex flex-wrap items-center justify-between gap-2 pt-2 border-t",
                    themeClasses.border,
                  )}
                >
                  <div className="flex items-center gap-2">
                    {draft.category ? (
                      <Badge
                        variant="outline"
                        className={cn(
                          "max-w-full whitespace-normal text-xs",
                          themeClasses.bgSurface,
                          themeClasses.textHighlight,
                          themeClasses.border,
                        )}
                      >
                        {draft.category.name}
                        {draft.subcategory &&
                          ` > ${draft.subcategory.name}`}
                      </Badge>
                    ) : (
                      <Badge
                        variant="outline"
                        className={cn(
                          "text-xs",
                          themeClasses.text,
                          themeClasses.border,
                        )}
                      >
                        No category
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    ref={(button) => focusIfRequested(button, draft.id)}
                    onClick={() => {
                      if (accountId) focusTarget.current = "wallet-draft-editor";
                      startEditing(draft);
                    }}
                    variant="outline"
                    className="min-h-11 rounded-xl text-sm"
                  >
                    <CheckIcon className="w-3 h-3 mr-1" />
                    Review
                  </Button>
                </div>
              )}
            </div>
          );
        })
      )}
    </>
  );
}

export default function DraftsDrawer({ open, focusId, onOpenChange }: DraftsDrawerProps) {
  const themeClasses = useThemeClasses();
  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        className={cn(
          "data-[vaul-drawer-direction=bottom]:max-h-[90dvh] pb-[env(safe-area-inset-bottom)] [&>div:first-child]:bg-current/20",
          themeClasses.bgPage,
          themeClasses.border,
          themeClasses.textHighlight,
        )}
      >
        <DrawerHeader className={cn("border-b py-1.5", themeClasses.border)}>
          <div className="flex items-center justify-between gap-3">
            <DrawerTitle className={cn("text-lg", themeClasses.textHighlight)}>
              {focusId ? "Review draft" : "Drafts"}
            </DrawerTitle>
            <DrawerClose asChild>
              <button
                type="button"
                aria-label="Close drafts"
                className={cn(
                  "grid size-11 place-items-center rounded-xl",
                  themeClasses.text,
                  themeClasses.bgHover,
                )}
              >
                <XIcon className="size-5" />
              </button>
            </DrawerClose>
          </div>
        </DrawerHeader>

        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 space-y-3">
          <DraftList active={open} focusId={focusId} onEmpty={() => onOpenChange(false)} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}
