import { memo, useId, useMemo, type RefObject } from "react";
import { FileText } from "lucide-react";
import { Markdown } from "./components";
import { GitCommands } from "./LocalWorkflow";
import type { LocalAction, LocalRunView } from "./LocalDelivery";
import { localRunActivity } from "./localRunActivityModel";
import type { LocalScene, LocalTimeline } from "./localRunScene";
import { LocalRunActivityPanel } from "./LocalRunActivityPanel";
import { LocalRunVerificationPanel } from "./LocalRunVerificationPanel";
import { LocalRunTools, type Tool } from "./LocalRunTools";
export type { Tool } from "./LocalRunTools";

export const LocalRunConsole = memo(
  function LocalRunConsole({
    run,
    snapshot,
    replay,
    patch,
    tool,
    setTool,
    panel,
    fileFilter,
    selectedAttentionId,
    setFileFilter,
    id: suppliedId,
  }: {
    run: LocalRunView;
    snapshot: LocalScene;
    timeline: LocalTimeline;
    replay: boolean;
    patch: string | null;
    tool: Tool;
    setTool: (value: Tool) => void;
    panel: RefObject<HTMLElement | null>;
    busy: boolean;
    act: (action: LocalAction) => void;
    fileFilter: string | null;
    selectedAttentionId?: string;
    setFileFilter: (value: string | null) => void;
    id?: string;
  }) {
    const generatedId = useId(), id = suppliedId ?? generatedId;
    const viewRun = replay ? snapshot.run : run;
    const activity = useMemo(() => localRunActivity(viewRun), [viewRun]);
    const visibleEvents = useMemo(
      () =>
        (replay ? [...snapshot.events].reverse() : activity.events).filter(
          (event) => !fileFilter || event.paths.includes(fileFilter),
        ),
      [replay, snapshot.events, activity.events, fileFilter],
    );
    const summaryPrefix = `${run.run_id}:summary:`;
    const focusId = selectedAttentionId?.startsWith(summaryPrefix)
      ? selectedAttentionId.slice(summaryPrefix.length)
      : undefined;
    const visiblePatch = !replay || viewRun.head ? patch : null;
    const passed = viewRun.checks.filter(
      (check) => check.exit === 0 && !check.error,
    ).length;
    const files = useMemo(
      () =>
        visiblePatch
          ?.split(/\r?\n/u)
          .filter((line) => line.startsWith("diff --git "))
          .map((line) => line.replace(/^diff --git a\/.* b\//u, "")) || [],
      [visiblePatch],
    );
    return (
      <div className="run-game-console">
        <LocalRunTools id={id} tool={tool} onSelect={setTool} passed={passed} files={files.length} />
        <section
          ref={panel}
          id={`${id}-panel`}
          role="tabpanel"
          aria-labelledby={`${id}-${tool}`}
          tabIndex={0}
          className="run-game-panel"
        >
          {tool === "activity" && (
            <LocalRunActivityPanel
              replay={replay}
              visibleEvents={visibleEvents}
              fileFilter={fileFilter}
              setFileFilter={setFileFilter}
              viewRun={viewRun}
              focusId={focusId}
            />
          )}

          {tool === "brief" && (
            <section aria-label="Plan" className="run-game-brief">
              {viewRun.work.brief ? (
                <Markdown raw={viewRun.work.brief} />
              ) : (
                <p className="quiet">Plan not recorded</p>
              )}
            </section>
          )}

          {tool === "verification" && (
            <LocalRunVerificationPanel
              viewRun={viewRun}
              snapshot={snapshot}
            />
          )}

          {tool === "changes" && (
            <section aria-label="Changes">
              {files.length > 0 && (
                <ul className="run-game-files">
                  {files.map((file, index) => (
                    <li key={`${file}-${index}`}>
                      <FileText size={16} />
                      <code>{file}</code>
                    </li>
                  ))}
                </ul>
              )}
              {visiblePatch === null ? (
                <div className="run-game-output">
                  <strong>
                    {viewRun.head ? "Candidate recorded" : "Candidate pending"}
                  </strong>
                </div>
              ) : (
                <details className="run-game-disclosure" open>
                  <summary>Patch</summary>
                  <pre className="run-game-patch">
                    {visiblePatch || "No changes"}
                  </pre>
                </details>
              )}
              {viewRun.risk?.required && (
                <details className="run-game-disclosure">
                  <summary>Review required</summary>
                  <ul>
                    {viewRun.risk.flagged.map((file) => (
                      <li key={file.path}>
                        <code>{file.path}</code> · {file.domains.join(", ")}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          {tool === "worktree" && (
            <section aria-label="Worktree">
              <dl className="run-game-worktree-facts">
                <div><dt>Branch</dt><dd><code>{viewRun.branch}</code></dd></div>
                {viewRun.cleanup_archive && <div><dt>Archive</dt><dd><code>{viewRun.cleanup_archive}</code></dd></div>}
                <div>
                  <dt>Path</dt>
                  <dd>
                    <code>{viewRun.workspace}</code>
                  </dd>
                </div>
                <div>
                  <dt>Candidate</dt>
                  <dd>
                    <code>{viewRun.head || "Not recorded"}</code>
                  </dd>
                </div>
                <div>
                  <dt>Current head</dt>
                  <dd>
                    <code>{viewRun.current_head || "Not recorded"}</code>
                  </dd>
                </div>
              </dl>
              {!!viewRun.cancelCleanupCommands?.length && !replay && <details className="run-game-disclosure">
                <summary>Cancel commands</summary>
                <GitCommands commands={viewRun.cancelCleanupCommands} />
              </details>}
            </section>
          )}

          {tool === "limits" && (
            <section aria-label="Host limits">
              <div className="run-game-boundary">
                <h2>Host access</h2>
                <p>Credential scrub prevents accidents, not deliberate host access.</p>
              </div>
            </section>
          )}
        </section>
      </div>
    );
  },
  (before, after) =>
    before.run === after.run &&
    before.id === after.id &&
    before.tool === after.tool &&
    before.replay === after.replay &&
    before.patch === after.patch &&
    before.busy === after.busy &&
    before.fileFilter === after.fileFilter &&
    before.selectedAttentionId === after.selectedAttentionId &&
    before.panel === after.panel &&
    before.act === after.act &&
    before.snapshot.latest?.id === after.snapshot.latest?.id &&
    before.snapshot.phase === after.snapshot.phase &&
    before.snapshot.run.head === after.snapshot.run.head &&
    before.snapshot.run.usage === after.snapshot.run.usage &&
    before.snapshot.run.handover === after.snapshot.run.handover,
);
