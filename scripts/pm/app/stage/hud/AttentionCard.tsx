import {
  ArrowRight,
  BookOpen,
  Check,
  Database,
  FileCode2,
  ListChecks,
  MessageSquare,
  Radio,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import type { AttentionItem } from "../../localRunAttention";
import { clock } from "../../localRunLiveness";
import { useBoardNow } from "../clockStore";

export type AttentionCommand = "primary" | "done" | "copy";
export type AttentionHandler = (
  item: AttentionItem,
  command?: AttentionCommand,
) => void;
export interface AttentionCardProps {
  item: AttentionItem;
  selected?: boolean;
  replay?: boolean;
  onAction?: AttentionHandler;
  canAct?: (item: AttentionItem) => boolean;
}
const icons = {
  plan: BookOpen,
  question: MessageSquare,
  summary: MessageSquare,
  test: ListChecks,
  review: FileCode2,
  changes: FileCode2,
  sql: Database,
  retry: RotateCw,
  failed: TriangleAlert,
  silent: Radio,
  lost: Radio,
};
function SilentDuration({ since }: { since: number }) {
  const now = useBoardNow();
  return clock(Math.max(0, now - since));
}

export function AttentionCard({
  item,
  selected = false,
  replay = false,
  onAction,
  canAct,
}: AttentionCardProps) {
  const Icon = icons[item.kind];
  const disabled = canAct?.(item) === false;
  const opensTask = !replay && ["test", "review", "plan"].includes(item.action.run);
  const content = <>
    <Icon size={20} aria-hidden="true" />
    <span className="board-task-copy">
      <strong>{item.title}</strong>
      {item.detail && <span className="board-attention-detail">
        {!replay && item.kind === "silent" && item.since !== null ? <SilentDuration since={item.since} /> : item.detail}
      </span>}
    </span>
    {opensTask && <ArrowRight size={18} aria-hidden="true" />}
  </>;

  return (
    <article
      className="board-attention-card"
      data-attention-id={item.id}
      data-kind={item.kind}
      data-level={item.level}
      data-zone={item.zone}
      data-state={item.state}
      data-selected={selected}
      data-blocking={item.blocking || undefined}
      tabIndex={-1}
    >
      {opensTask ? (
        item.action.href && !disabled ? (
          <a className="board-task-link" href={item.action.href}>{content}</a>
        ) : (
          <button type="button" className="board-task-link" disabled={disabled}
            onClick={() => onAction?.(item, "primary")}>{content}</button>
        )
      ) : <div className="board-task-heading">{content}</div>}
      {selected && !!item.choices?.length && (
        <ul className="board-question-choices">
          {item.choices.map((choice) => (
            <li key={choice.answer} data-recommended={choice.recommended || undefined}>
              {choice.label}
            </li>
          ))}
        </ul>
      )}
      {!replay && !opensTask && item.action.run !== "none" && (
        <div className="board-attention-actions">
          {item.action.href && !disabled ? (
            <a className="primary" href={item.action.href}>{item.action.label}</a>
          ) : (
            <button type="button" className="primary" disabled={disabled}
              onClick={() => onAction?.(item, "primary")}>{item.action.label}</button>
          )}
          {item.kind === "sql" && item.action.run === "copy-path" && (
            <button type="button" className="secondary" aria-pressed={item.state === "done"}
              onClick={() => onAction?.(item, "done")}><Check size={16} />Done</button>
          )}
        </div>
      )}
    </article>
  );
}
