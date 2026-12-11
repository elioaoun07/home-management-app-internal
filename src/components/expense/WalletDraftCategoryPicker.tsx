"use client";

import type { UICategory } from "@/features/categories/useCategoriesQuery";
import { useThemeClasses } from "@/hooks/useThemeClasses";
import { cn } from "@/lib/utils";
import { getCategoryIcon } from "@/lib/utils/getCategoryIcon";
import { Check, ChevronLeft, MinusCircle } from "lucide-react";
import { useEffect, useRef, type CSSProperties } from "react";

interface Props {
  categories: UICategory[];
  categoryId: string;
  subcategoryId: string;
  originalCategoryName?: string | null;
  originalSubcategoryName?: string | null;
  choosingParent: boolean;
  onChoosingParentChange: (next: boolean) => void;
  onChange: (categoryId: string, subcategoryId: string) => void;
}

export function WalletDraftCategoryPicker({
  categories, categoryId, subcategoryId, originalCategoryName, originalSubcategoryName,
  choosingParent, onChoosingParentChange, onChange,
}: Props) {
  const tc = useThemeClasses();
  const grid = useRef<HTMLDivElement>(null);
  const focusChoices = useRef(false);
  const parents = categories.filter(category => !category.parent_id && category.visible !== false);
  const parent = parents.find(category => category.id === categoryId);
  const children = parent ? categories.filter(category => category.parent_id === parent.id && category.visible !== false) : [];
  const child = children.find(category => category.id === subcategoryId);
  const parentName = parent?.name || originalCategoryName || "Saved category";
  const childName = child?.name || originalSubcategoryName || "Saved subcategory";
  const showChildren = !choosingParent && !!categoryId && (children.length > 0 || !!subcategoryId);

  useEffect(() => {
    if (!focusChoices.current) return;
    focusChoices.current = false;
    const target = grid.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')
      ?? grid.current?.querySelector("button");
    target?.focus();
  }, [showChildren]);

  const pickParent = (id: string) => {
    if (id !== categoryId) onChange(id, "");
    focusChoices.current = categories.some(category => category.parent_id === id && category.visible !== false)
      || (id === categoryId && !!subcategoryId);
    onChoosingParentChange(false);
  };

  const tileClass = cn(
    "relative neo-card flex min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border px-2 py-3 text-center text-xs font-semibold transition-colors active:scale-95 focus-visible:outline-2",
    "aria-pressed:border-[var(--choice-color)] aria-pressed:bg-[color-mix(in_srgb,var(--choice-color)_13%,var(--bg-medium))]",
    tc.border, tc.borderHover, tc.textHighlight,
  );
  const options = showChildren ? children : parents;

  return (
    <div className="min-w-0 space-y-2">
      {showChildren ? (
        <button type="button" aria-label={`Change category, ${parentName}`}
          className={cn("flex min-h-11 max-w-full items-center gap-1 rounded-lg pe-2 text-start text-sm font-semibold focus-visible:outline-2", tc.text, tc.bgHover)}
          onClick={() => { focusChoices.current = true; onChoosingParentChange(true); }}>
          <ChevronLeft size={16} aria-hidden className="shrink-0" />
          <span className="break-words">{parentName}</span>
        </button>
      ) : categoryId && (!parent || choosingParent) ? (
        <p className={cn("break-words text-xs", tc.text)}>
          {parentName}{subcategoryId && <> › {childName}</>}
        </p>
      ) : null}
      <fieldset className="min-w-0">
        <legend className={cn("mb-2 text-sm font-semibold", tc.textHighlight)}>
          {showChildren ? "Subcategory" : "Category"}
        </legend>
        {showChildren && subcategoryId && !child && (
          <p className={cn("mb-2 break-words text-xs", tc.text)}>
            <span className="sr-only">Saved subcategory: </span>{childName}
          </p>
        )}
        <div ref={grid} className={cn("grid gap-2", showChildren ? "grid-cols-2" : "grid-cols-3")}>
          {showChildren && (
            <button type="button" aria-pressed={!subcategoryId} onClick={() => onChange(categoryId, "")}
              className={cn(tileClass, "min-h-[55px] [--choice-color:var(--neo-cyan)]")}>
              <MinusCircle size={20} aria-hidden />
              None
            </button>
          )}
          {options.map(option => {
            const selected = option.id === (showChildren ? subcategoryId : categoryId);
            const Icon = getCategoryIcon(option.name, option.slug ?? undefined);
            const color = option.color || "var(--neo-cyan)";
            return (
              <button key={option.id} type="button" aria-pressed={selected}
                onClick={() => showChildren ? onChange(categoryId, option.id) : pickParent(option.id)}
                className={cn(tileClass, showChildren ? "min-h-[55px]" : "min-h-[60px]")}
                style={{ "--choice-color": color } as CSSProperties}>
                {selected && <Check size={12} aria-hidden className="absolute end-1 top-1" />}
                <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-[var(--choice-color)] text-white", showChildren ? "size-7" : "size-8")}>
                  <Icon className={showChildren ? "size-3.5" : "size-4"} />
                </span>
                <span className="max-w-full break-words">{option.name}</span>
              </button>
            );
          })}
        </div>
        {!showChildren && parents.length === 0 && <p className={cn("py-2 text-sm", tc.text)}>No categories</p>}
      </fieldset>
    </div>
  );
}
