import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  ChartNoAxesColumn,
  Check,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import type { AttentionItem } from "../../localRunAttention";
import type { StageGameFacts } from "../game";
import { AttentionCard, type AttentionHandler } from "./AttentionCard";
import { HUD } from "../config";

export interface AttentionRailProps {
  items: readonly AttentionItem[];
  selectedId?: string | null;
  onAction?: AttentionHandler;
  canAct?: (item: AttentionItem) => boolean;
  actions?: ReactNode;
  results?: ReactNode;
  failure?: ReactNode;
  question?: ReactNode;
  ownerStep?: ReactNode;
  badges: readonly StageGameFacts["badges"][number][];
  badgesOpen: boolean;
  onBadgesClose: () => void;
  onOpenChange?: (open: boolean) => void;
  stale?: boolean;
  replay?: boolean;
  open?: boolean;
  suppressAutoOpen?: boolean;
}

export const AttentionRail = memo(function AttentionRail({
  items,
  selectedId,
  onAction,
  canAct,
  actions,
  results,
  failure,
  question,
  ownerStep,
  badges,
  badgesOpen,
  onBadgesClose,
  onOpenChange,
  stale = false,
  replay = false,
  open: controlledOpen,
  suppressAutoOpen = false,
}: AttentionRailProps) {
  const openTasks = useMemo(
    () => items.filter((item) => item.state === "open" && item.level === "act"),
    [items],
  );
  const done = items.filter((item) => item.state === "done" && item.level === "act");
  const summary = items.find((item) => item.kind === "summary");
  const lost = items.find((item) => item.kind === "lost" && item.state === "open");
  const hasContent = !!(openTasks.length || ownerStep || lost || done.length || results || summary || badgesOpen || actions);
  const [internalOpen, setInternalOpen] = useState(() =>
    !(typeof matchMedia !== "undefined" && matchMedia(`(max-width: ${HUD.railCollapseBelow - 1}px)`).matches)
    && openTasks.length > 0);
  const open = controlledOpen ?? internalOpen;
  const setOpen = useCallback((next: boolean) => {
    setInternalOpen(next);
    onOpenChange?.(next);
  }, [onOpenChange]);
  const root = useRef<HTMLElement>(null);
  const closeRail = () => {
    setOpen(false);
    requestAnimationFrame(() => {
      root.current?.closest(".board-workshop")?.querySelector<HTMLButtonElement>(".board-tasks-toggle")?.focus({ preventScroll: true });
    });
  };
  const previousActs = useRef(new Set(openTasks.map((item) => item.id)));
  const hadContent = useRef(hasContent);
  useEffect(() => {
    if (!suppressAutoOpen && !replay && openTasks.some((item) => !previousActs.current.has(item.id)))
      setOpen(true);
    else if (!hasContent && hadContent.current) setOpen(false);
    previousActs.current = new Set(openTasks.map((item) => item.id));
    hadContent.current = hasContent;
  }, [openTasks, hasContent, suppressAutoOpen, replay, setOpen]);
  useEffect(() => {
    if (badgesOpen) setOpen(true);
  }, [badgesOpen, setOpen]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.key.toLowerCase() !== "n" ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input,textarea,select,[contenteditable=true],dialog,[role=dialog]"))
      )
        return;
      event.preventDefault();
      setOpen(true);
      requestAnimationFrame(() => root.current?.focus({ preventScroll: true }));
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [setOpen]);
  const previousSelection = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const changed = selectedId !== previousSelection.current;
    previousSelection.current = selectedId;
    if (changed && !suppressAutoOpen && openTasks.some(item => item.id === selectedId)) setOpen(true);
  }, [selectedId, openTasks, suppressAutoOpen, setOpen]);
  useLayoutEffect(() => {
    if (!open || !selectedId) return;
    const selected = root.current?.querySelector<HTMLElement>(
      `[data-attention-id="${CSS.escape(selectedId)}"]`,
    );
    if (!selected) return;
    const group = selected.closest("details");
    if (group) group.open = true;
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [open, selectedId]);
  const failureItem = failure && openTasks.find((item) => item.kind === "failed");
  const questionItem = question && openTasks.find((item) => item.kind === "question");
  const tasks = openTasks.filter(item => item !== failureItem && item !== questionItem);
  const extraSql = tasks.filter(item => item.kind === "sql").slice(3);
  const card = (item: AttentionItem) => (
    <AttentionCard key={item.id} item={item} replay={replay} selected={selectedId === item.id}
      onAction={onAction} canAct={canAct} />
  );
  const heading = replay ? "Recorded tasks" : openTasks.length ? "Needs you" : "Run details";
  return (
    <aside ref={root} className="board-rail" aria-label={heading} data-open={open} tabIndex={-1}
      onKeyDown={event => {
        if (event.key === "Escape" && !event.defaultPrevented && open) {
          event.preventDefault();
          closeRail();
        }
      }}>
      <header className="board-rail-heading">
        <button type="button" aria-label={open ? "Close " + heading.toLowerCase() : heading}
          aria-expanded={open} onClick={open ? closeRail : () => setOpen(true)}>
          <span className="board-rail-label">{heading}</span>
          {openTasks.length > 0 && <span className="board-rail-count">{openTasks.length}</span>}
          {open ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
      </header>
      <div className="board-rail-body" hidden={!open}>
        {questionItem && (
          <div className="board-question-card" data-attention-id={questionItem.id} data-kind="question"
            data-zone={questionItem.zone} data-level={questionItem.level} data-state={questionItem.state}
            data-selected={selectedId === questionItem.id} tabIndex={-1}>
            {question}
          </div>
        )}
        {failureItem && (
          <div className="board-failure-card" data-attention-id={failureItem.id} data-kind={failureItem.kind}
            data-zone={failureItem.zone} data-level={failureItem.level} data-state={failureItem.state}
            data-selected={selectedId === failureItem.id} tabIndex={-1}>
            {failure}
          </div>
        )}
        {tasks.filter(item => !extraSql.includes(item)).map(card)}
        {extraSql.length > 0 && (
          <details className="board-sql-more">
            <summary><ChevronRight size={16} />{extraSql.length} more SQL {extraSql.length === 1 ? "file" : "files"}</summary>
            {extraSql.map(card)}
          </details>
        )}
        {lost && card(lost)}
        {!openTasks.length && ownerStep && <div className="board-owner-step">{ownerStep}</div>}
        {!openTasks.length && !ownerStep && !lost && (
          <p className="board-rail-empty"><Check size={18} />No pending tasks</p>
        )}
        {done.length > 0 && (
          <details className="board-attention-done">
            <summary><ChevronRight size={16} />Completed ({done.length})</summary>
            <ul>
              {done.map(item => (
                <li key={item.id} data-attention-id={item.id} data-kind={item.kind} data-zone={item.zone}
                  data-state="done" tabIndex={-1}>
                  <span>{item.kind === "sql" ? item.detail : item.title}</span>
                  {item.kind === "sql" && item.action.run === "copy-path" && !replay && (
                    <button type="button" className="secondary" onClick={() => onAction?.(item, "done")}>Undo</button>
                  )}
                </li>
              ))}
            </ul>
          </details>
        )}
        {(summary || results) && (
          <details className="board-run-report">
            <summary><ChartNoAxesColumn size={18} />Run report<ChevronRight size={16} /></summary>
            {summary && <div className="board-report-summary">
              <h3>Summary</h3><p>{summary.detail}</p>
              {summary.eventId && <button type="button" className="secondary"
                onClick={() => onAction?.(summary, "primary")}>Open in activity<ArrowRight size={16} /></button>}
            </div>}
            {results}
          </details>
        )}
        {badgesOpen && (
          <section className="board-badge-shelf">
            <header><strong>Badges ({badges.length})</strong>
              <button type="button" aria-label="Close badges" onClick={onBadgesClose}><PanelRightClose size={18} /></button>
            </header>
            <ul>{badges.map(badge => <li key={badge.id}>{badge.label}<small>{badge.fact}</small></li>)}</ul>
          </section>
        )}
      </div>
      {actions && <footer className="run-game-commandbar" data-stale={stale} hidden={!open}>
        {actions}
      </footer>}
    </aside>
  );
});
