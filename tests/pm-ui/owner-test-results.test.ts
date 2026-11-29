import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OwnerTestResults } from "../../scripts/pm/app/OwnerTestResults";
import { handover } from "./local-board-fixtures";

describe("Test station owner results", () => {
  it("starts on failures, shows a single list and counts only required tests in the header", () => {
    const record = handover();
    const original = record.scenarios[0];
    const receipt = {
      receipt_id: "observed", actor: "Owner", build: null, device: null, observed_at: "", received_at: "",
      step: 2, note: "Undo left a duplicate",
    };
    record.scenarios = [
      { ...original, id: "pass", title: "One entry", result: "pass" },
      { ...original, id: "optional", title: "Alternative shortcut", required: false, result: "pass" },
      { ...original, id: "blocked", title: "Device test", result: "blocked" },
      { ...original, id: "untested", title: "Repeated entry", result: "pending" },
      { ...original, id: "failed", title: "Undo entry", result: "fail", receipt,
        steps: [...original.steps, { action: "Undo", expected: "Removed" }] },
    ];
    record.draft = { position: null, notes: { failed: "Unsubmitted note" }, rev: 1, saved_at: "" };
    const html = renderToStaticMarkup(createElement(OwnerTestResults, {
      handover: record, action: createElement("a", { href: "#/test" }, "Open test"),
    }));
    expect(html).toContain("<h2>Owner tests</h2><p>1 of 4 required tests passed</p>");
    expect(html).toContain('role="group" aria-label="Test outcomes"');
    const filters = html.match(/<button\b[^>]*>/gu) ?? [];
    expect(filters).toHaveLength(4);
    for (const [index, result] of ["fail", "blocked", "pending", "pass"].entries()) {
      expect(filters[index]).toContain(`data-result="${result}"`);
      expect(filters[index]).toContain(`aria-pressed="${index === 0}"`);
    }
    expect(html).toContain('aria-label="Failed tests"');
    expect(html).toContain('class="owner-test-count">2</span>');
    expect(html).not.toContain("Alternative shortcut");
    expect(html).not.toContain("Repeated entry");
    expect(html).not.toContain("Device test");
    expect(html).toContain('<li data-recorded="true"><strong>Undo</strong><p>Removed</p>');
    expect(html).toContain('</details><p class="owner-test-note"><strong>Step 2 · </strong>Undo left a duplicate</p>');
    expect(html).toContain(">Open test</a>");
    expect(html).not.toContain("Signed off");
    expect(html).not.toContain("Unsubmitted note");
  });

  it("shows a single outcome as a heading and retains optional, sign-off and superseded status", () => {
    const record = handover(true);
    record.scenarios = [{ ...record.scenarios[0], required: false }];
    record.signoff = { receipt_id: "signoff", actor: "Elio", received_at: "", build: null, environment: "local" };
    record.stale = true;
    const html = renderToStaticMarkup(createElement(OwnerTestResults, { handover: record }));
    expect(html).toContain("Signed off · Elio");
    expect(html).toContain("Superseded");
    expect(html).toContain('<h3 class="owner-test-outcome" data-result="pass">Passed ');
    expect(html).toContain('class="owner-test-optional">Optional');
    expect(html).not.toContain("Test outcomes");
    expect(html).not.toContain("required tests passed");
    record.scenarios = [];
    expect(renderToStaticMarkup(createElement(OwnerTestResults, { handover: record }))).toContain("No scenarios recorded");
  });

  it("prioritizes blocked and untested scenarios ahead of passes", () => {
    const record = handover(true);
    const scenario = record.scenarios[0];
    record.scenarios = [
      scenario,
      { ...scenario, id: "waiting", result: "pending" },
      { ...scenario, id: "blocked", result: "blocked" },
    ];
    const render = () => renderToStaticMarkup(createElement(OwnerTestResults, { handover: record }));
    expect(render()).toContain('aria-label="Blocked tests"');
    record.scenarios.pop();
    expect(render()).toContain('aria-label="Untested tests"');
  });
});
