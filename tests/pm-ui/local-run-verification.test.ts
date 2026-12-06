import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LocalRunVerificationPanel } from "../../scripts/pm/app/LocalRunVerificationPanel";
import { buildTimeline, sceneAt } from "../../scripts/pm/app/localRunScene";
import { at, boardRun, epoch, passedChecks } from "./local-board-fixtures";

describe("Local verification reader", () => {
  it("opens only recorded output and keeps the result and duration visible for silent checks", () => {
    const [typecheck, lint] = passedChecks();
    const run = boardRun({
      checks: [typecheck, { ...lint, exit: 1, stderr: "Fixture lint error", finished_at: at(16) }],
    });
    const html = renderToStaticMarkup(createElement(LocalRunVerificationPanel, {
      viewRun: run, snapshot: sceneAt(buildTimeline(run), epoch + 16000),
    }));
    expect(html.match(/<details /gu)).toHaveLength(1);
    expect(html).toMatch(/<details[^>]+data-result="Failed"[^>]*><summary[^>]*><strong>lint<\/strong>.*?<time dateTime="PT5S">0:05<\/time>.*?<pre>Fixture lint error<\/pre>/u);
    expect(html).toContain('<div class="run-game-check" data-result="Passed">');
    expect(html.match(/data-result="Not run"/gu)).toHaveLength(2);
  });
});
