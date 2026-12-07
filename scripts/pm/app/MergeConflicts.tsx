// DLV-195: the lines both sides changed, one confirmed choice each, usually ERA Steward's.
import { useMemo, useState } from "react";
import { conflictKey, parseMergePicks } from "../../delivery-v2/merge-conflicts.mjs";
import type { LocalAct, LocalConflictFile, LocalRunView } from "./LocalDelivery";
import type { WorkflowRun } from "./localRunModel";

type Choice = "left" | "right" | "left-right" | "right-left" | "merged";
const CHOICES: { id: Choice; label: string }[] = [
  { id: "left", label: "Left" }, { id: "right", label: "Right" },
  { id: "left-right", label: "Left + Right" }, { id: "right-left", label: "Right + Left" }, { id: "merged", label: "Combined" },
];
type Hunk = LocalConflictFile["hunks"][number];

function resultOf(hunk: Hunk, choice: Choice): string {
  if (choice === "left") return hunk.left;
  if (choice === "right") return hunk.right;
  if (choice === "left-right") return hunk.left + hunk.right;
  if (choice === "right-left") return hunk.right + hunk.left;
  return hunk.merged ?? "";
}

export function MergeConflicts({ run, busy, act }: { run: WorkflowRun; busy: boolean; act: LocalAct }) {
  const files = useMemo(() => (run.integration?.conflicts ?? []).filter(file => file.hunks.length), [run.integration?.conflicts]);
  const items = useMemo(() => files.flatMap(file => file.hunks.map(hunk => ({ file, hunk, key: conflictKey(file.side, file.path, hunk.n) }))), [files]);
  const decided = (key: string, file: LocalConflictFile) => run.merge_choices?.[key]?.marked === file.marked ? run.merge_choices[key].choice as Choice : null;
  const [picks, setPicks] = useState<Record<string, Choice>>(() => Object.fromEntries(items.map(({ file, hunk, key }) =>
    [key, decided(key, file) ?? (hunk.merged !== null ? "merged" : "left")])));
  const [from, setFrom] = useState<Record<string, "ERA" | "AI">>(() => Object.fromEntries(items.filter(({ hunk }) => hunk.merged !== null).map(({ key }) => [key, "AI"])));
  const [confirmed, setConfirmed] = useState<Set<string>>(() => new Set(items.filter(({ file, key }) => decided(key, file)).map(({ key }) => key)));
  const [paste, setPaste] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  if (!items.length) return null;

  const applyPaste = () => {
    const parsed = parseMergePicks(paste ?? "");
    if (!parsed.ok) { setPasteError(parsed.error); return; }
    if (parsed.run !== run.run_id) { setPasteError("This block is for another run."); return; }
    if (parsed.candidate && run.head && !run.head.startsWith(parsed.candidate)) { setPasteError("This block is for an older candidate. Ask ERA again."); return; }
    const next = { ...picks }, source = { ...from }, unknown: string[] = [];
    for (const pick of parsed.picks) {
      const side = /^(?:yours|main):/u.exec(pick.path)?.[0].slice(0, -1);
      const path = side ? pick.path.slice(side.length + 1).trim() : pick.path;
      const match = items.find(item => item.file.path === path && item.hunk.n === pick.n && (!side || item.file.side === side));
      if (!match || (pick.choice === "merged" && match.hunk.merged === null)) { unknown.push(`${pick.path} #${pick.n}`); continue; }
      next[match.key] = pick.choice as Choice;
      source[match.key] = "ERA";
    }
    setPicks(next); setFrom(source); setConfirmed(new Set());
    setPasteError(unknown.length ? "Not applied: " + unknown.join(", ") : null);
    if (!unknown.length) setPaste(null);
  };
  const choose = (key: string, choice: Choice) => {
    setPicks(current => ({ ...current, [key]: choice }));
    setConfirmed(current => { const next = new Set(current); next.delete(key); return next; });
  };
  const confirm = (key: string) => setConfirmed(current => new Set(current).add(key));
  const all = items.every(({ key }) => confirmed.has(key));
  const unchanged = items.every(({ file, key }) => decided(key, file) === picks[key]);

  return <section className="merge-conflicts" aria-label="Conflicts">
    <header>
      <strong>{items.length} conflict{items.length === 1 ? "" : "s"}</strong>
      <span>{confirmed.size} of {items.length} confirmed</span>
      {paste === null
        ? <button className="secondary" type="button" disabled={busy} onClick={() => setPaste("")}>Paste from ERA</button>
        : <div className="merge-conflicts-paste">
          <textarea aria-label="ERA's merge picks" rows={4} value={paste} onChange={event => setPaste(event.target.value)} autoFocus />
          <button className="primary" type="button" disabled={!paste.trim()} onClick={applyPaste}>Use ERA's picks</button>
          <button className="secondary" type="button" onClick={() => { setPaste(null); setPasteError(null); }}>Cancel</button>
        </div>}
      {pasteError && <p className="merge-note merge-alert" role="alert">{pasteError}</p>}
    </header>
    <ol>
      {items.map(({ file, hunk, key }) => {
        const choice = picks[key], done = confirmed.has(key);
        return <li key={key} data-confirmed={done || undefined}>
          <div className="merge-conflict-head">
            <code>{file.path}</code><span>#{hunk.n} · line {hunk.line}</span>
            {file.side === "yours" && <span className="merge-conflict-tag">your open edit</span>}
          </div>
          <div className="merge-conflict-sides">
            <figure><figcaption>Left · {file.labels.left}</figcaption><pre>{hunk.left || " "}</pre></figure>
            <figure><figcaption>Right · {file.labels.right}</figcaption><pre>{hunk.right || " "}</pre></figure>
          </div>
          <div className="merge-conflict-choices" role="radiogroup" aria-label={`Keep for ${file.path} #${hunk.n}`}>
            {CHOICES.filter(option => option.id !== "merged" || hunk.merged !== null).map(option =>
              <button key={option.id} type="button" role="radio" aria-checked={choice === option.id}
                className={choice === option.id ? "primary" : "secondary"} disabled={busy} onClick={() => choose(key, option.id)}>
                {option.label}{choice === option.id && from[key] && <small> · {from[key]}</small>}
              </button>)}
          </div>
          <figure className="merge-conflict-result"><figcaption>Result</figcaption><pre>{resultOf(hunk, choice) || " "}</pre></figure>
          <button className={done ? "secondary" : "primary"} type="button" disabled={busy || done} onClick={() => confirm(key)}>{done ? "Yes ✓" : "Yes"}</button>
        </li>;
      })}
    </ol>
    <button className="primary" type="button" disabled={busy || !all || unchanged || !run.head}
      onClick={() => run.head && act("resolve-conflicts", { expected_head: run.head, picks: JSON.stringify(picks) })}>Apply</button>
  </section>;
}

/** DLV-195: the owner's own version of each file their edits were combined into. */
export function RestoreEdits({ run, busy, act }: { run: WorkflowRun; busy: boolean; act: LocalAct }) {
  const [asking, setAsking] = useState<string | null>(null);
  const kept: NonNullable<NonNullable<LocalRunView["applied"]>["yours"]> = run.applied?.yours ?? [];
  if (!kept.length || run.cleaned_at) return null;
  return <div className="merge-note" role="status"><strong>Your edits, combined</strong><ul>
    {kept.map(item => <li key={item.path}><code>{item.path}</code>
      {item.restored_at ? " · restored" : asking === item.path
        ? <> <button className="primary" disabled={busy} onClick={() => { act("restore-edit", { path: item.path }); setAsking(null); }}>Confirm restore</button>
          <button className="secondary" onClick={() => setAsking(null)}>Cancel</button></>
        : <> <button className="secondary" disabled={busy} onClick={() => setAsking(item.path)}>Restore yours</button></>}
    </li>)}
  </ul></div>;
}
