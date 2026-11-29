// Read-only Owner room fixture. Exercise the real run inspector and handover wizard.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "../../scripts/pm/app-build.mjs";
import { appAsset, buildAppShell } from "../../scripts/pm/app-shell.mjs";
import { boardRun, handover, passedChecks } from "./local-board-fixtures.ts";

const origin = "http://127.0.0.1:4397";
const runId = "local-00000000-0000-4000-8000-000000000087";
const title = 'ERA handles "Add Mop Chores today"';
const head = "e".repeat(40);
const scenarios = [
  ["Create today's mop chore", "Verify the chore is listed for today.", "The chore appeared twice."],
  ["Choose the person responsible", "Choose a household member.", "The member picker would not open."],
  ["Set a time for today", "Select 18:00 for the chore.", null],
  ["Undo the new chore", "Tap Undo and check the chores list.", null],
];
const checks = [
  "Recognizes the chore request", "Resolves the chore name", "Uses today's date",
  "Offers the time picker", "Includes household members", "Returns one confirmation", "Provides an Undo action",
];
const evidence = [
  "The replay matched the create-chore intent.", "The draft used Mop as the chore name.", "The draft date matched the request date.",
  "The confirmation offered the time picker.", "Both household members appeared as choices.",
  "The replay produced one confirmation card.", "The result included an Undo action.",
];
function fixture(mixed) {
  const packet = handover();
  packet.subject = { ...packet.subject, title, campaign: "Hub & ERA", work_id: "HUB-87", run_id: runId, delivery_ref: "local:" + runId };
  const outcomes = mixed ? ["fail", "blocked", "pass", "pending"] : scenarios.map(() => "pending");
  packet.scenarios = scenarios.map(([name, action, note], index) => ({
    ...packet.scenarios[0], id: "scenario-" + index, title: name, steps: [{ action, expected: checks[index] }],
    result: outcomes[index], attempts: outcomes[index] === "pending" ? 0 : 1,
    receipt: outcomes[index] === "pending" ? null : { receipt_id: "result-" + index, step: 1, note, actor: "Owner",
      received_at: packet.created_at, observed_at: packet.created_at, device: "Phone", build: head },
  }));
  packet.counts = mixed ? { pass: 1, fail: 1, blocked: 1, pending: 1 } : { pass: 0, fail: 0, blocked: 0, pending: 4 };
  packet.acceptance.state = mixed ? "in-progress" : "pending";
  const criteria = checks.map((text, i) => ({
    id: "c" + i, source: i ? "Acceptance" : "Outcome", text,
    state: mixed && i > 4 ? (i === 5 ? "missed" : "unclear") : "met",
    evidence: [mixed && i === 5 ? "The replay produced two confirmation cards."
      : mixed && i === 6 ? "The replay ended before Undo was available." : evidence[i]], by: "reviewer",
  }));
  return boardRun({ run_id: runId, phase: "uat-ready", head, current_head: head, canMerge: false,
    work: { id: "HUB-87", title, campaign: "Hub & ERA" }, handover: packet, checks: passedChecks(),
    acceptance: { state: mixed ? "paused" : "passed", criteria, error: null,
      counts: mixed ? { met: 5, missed: 1, unclear: 1 } : { met: 7, missed: 0, unclear: 0 } },
    revisions_used: 1, revision_limit: 2, revisions: [{ n: 1, ordinal: 1, from_head: "c".repeat(40),
      to_head: head, requested_at: packet.created_at, finished_at: packet.created_at, state: "sealed",
      findings: [], note: "Keep the chore date when assigning a time." }],
  });
}

const output = process.env.ERA_OWNER_TEST_EVIDENCE || ".pm/owner-test-focus";
mkdirSync(output, { recursive: true });
const bundle = await buildApp();
const { chromium } = await import(process.env.ERA_PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ headless: true, executablePath: process.env.ERA_CHROME_PATH || undefined,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });

async function verify(profile, width, height, theme) {
  const phone = width < 500, errors = [], writes = [];
  let run = fixture(false);
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: phone, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.addInitScript(theme => {
    localStorage.setItem("pm-game-layer", "on");
    localStorage.setItem("pm-app-theme", theme);
  }, theme);
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  await context.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/api/health") return route.fulfill({ status: 200, body: "" });
    if (request.method() !== "GET") { writes.push(request.method() + " " + url.pathname); return route.abort(); }
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: buildAppShell() });
    const asset = appAsset(url.pathname, bundle);
    if (asset) return route.fulfill({ contentType: asset.type, body: asset.body });
    if (url.pathname === "/api/data") return route.fulfill({ json: { files: [], generatedAt: new Date().toISOString() } });
    if (url.pathname.endsWith("/session")) return route.fulfill({ json: { paired: true, actor: "Owner", csrf: "fixture" } });
    if (url.pathname.endsWith("/local/run")) return route.fulfill({ json: run });
    if (url.pathname.endsWith("/uat") && url.searchParams.get("id") === run.handover.handover_id)
      return route.fulfill({ json: { handover: run.handover } });
    if (url.pathname.endsWith("/events")) return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    return route.fulfill({ json: { ok: true, runs: [], requests: [], sessions: [], handovers: [], queue: null } });
  });
  const reader = page.getByRole("region", { name: "Station inspector" });
  const owner = reader.getByRole("region", { name: "Owner tests" });
  const ai = reader.locator(".local-acceptance-ai");
  const revisions = reader.locator(".local-acceptance-history");
  const outcomes = owner.getByRole("group", { name: "Test outcomes" });
  const shot = async name => {
    assert.ok(await reader.evaluate(node => node.scrollWidth <= node.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1),
      "the inspector and page fit at " + width);
    await page.screenshot({ path: join(output, profile + "-" + name + ".png") });
  };
  try {
    await page.goto(origin + "/#/delivery/run/" + runId);
    await owner.waitFor();
    await owner.getByText("0 of 4 required tests passed", { exact: true }).waitFor();
    await owner.getByRole("heading", { name: /Untested\s*4/i }).waitFor();
    assert.equal(await outcomes.count(), 0, "a single outcome needs no filter");
    assert.equal(await owner.getByRole("list", { name: "Untested tests" }).locator(".owner-test-row").count(), 4);
    assert.match(await ai.locator(":scope > summary").innerText(), /7\s*met/i);
    assert.match(await revisions.locator(":scope > summary").innerText(), /1\s*(of|\/)\s*2/i);
    assert.equal(await ai.evaluate(el => el.open), false);
    assert.equal(await revisions.evaluate(el => el.open), false);
    if (phone) await page.getByRole("navigation", { name: "Owner workstations" }).getByRole("button", { name: "Test", exact: true }).tap();
    await shot("pending");
    const expand = reader.getByRole("button", { name: "Expand inspector" });
    await expand.click();
    await shot("expanded-pending");
    run = fixture(true); // The normal run poll refreshes the open Test station.
    await owner.getByText("1 of 4 required tests passed", { exact: true }).waitFor();
    await owner.getByRole("list", { name: "Failed tests" }).waitFor();
    const labels = ["Failed", "Blocked", "Passed", "Untested"];
    const select = label => outcomes.getByRole("button", { name: label + " 1", exact: true });
    assert.equal(await select("Failed").getAttribute("aria-pressed"), "true");
    await owner.getByText(scenarios[0][2], { exact: false }).waitFor();
    await shot("expanded-mixed");
    await reader.getByRole("button", { name: "Restore room" }).click();
    if (phone) await page.getByRole("navigation", { name: "Owner workstations" }).getByRole("button", { name: "Test", exact: true }).tap();
    await shot("mixed");
    await expand.click();
    const failed = owner.getByRole("list", { name: "Failed tests" });
    await failed.getByText(scenarios[0][0], { exact: true }).click();
    await failed.getByText(scenarios[0][1], { exact: true }).waitFor();
    await failed.getByText(scenarios[0][0], { exact: true }).click();
    for (const [idx, label] of labels.entries()) {
      await select(label).click();
      const list = owner.getByRole("list", { name: label + " tests" });
      await list.getByText(scenarios[idx][0], { exact: true }).waitFor();
      assert.equal(await owner.locator(".owner-test-row:visible").count(), 1);
      assert.equal(await select(label).getAttribute("aria-pressed"), "true");
    }
    await select("Blocked").click();
    const revised = structuredClone(run);
    revised.handover.scenarios[1].receipt.note = "Still blocked on the member picker.";
    run = revised;
    await owner.getByText(revised.handover.scenarios[1].receipt.note, { exact: false }).waitFor();
    assert.equal(await select("Blocked").getAttribute("aria-pressed"), "true", "an available selection survives a poll");
    revised.handover.scenarios[1] = { ...revised.handover.scenarios[1], result: "pending", receipt: null };
    revised.handover.counts = { pass: 1, fail: 1, blocked: 0, pending: 2 };
    await owner.getByRole("list", { name: "Failed tests" }).waitFor();
    assert.equal(await select("Failed").getAttribute("aria-pressed"), "true", "removing the selected group restores the first actionable result");
    const aiSummary = ai.locator(":scope > summary");
    const summaryText = await aiSummary.innerText();
    for (const count of [/5\s*met/i, /1\s*missed/i, /1\s*unclear/i]) assert.match(summaryText, count);
    await aiSummary.click();
    const missed = ai.locator('.local-verdict-group[data-state="missed"]');
    const unclear = ai.locator('.local-verdict-group[data-state="unclear"]');
    const missedEvidence = missed.getByText(run.acceptance.criteria[5].evidence[0], { exact: true });
    assert.equal(await missedEvidence.isVisible(), false);
    await missed.getByRole("button", { name: checks[5], exact: true }).click();
    await missedEvidence.waitFor();
    await shot("advisory");
    await unclear.getByRole("button", { name: checks[6], exact: true }).click();
    assert.equal(await missedEvidence.isVisible(), false);
    await unclear.getByText(run.acceptance.criteria[6].evidence[0], { exact: true }).waitFor();
    await aiSummary.click();
    await revisions.locator(":scope > summary").click();
    await revisions.getByText(run.revisions[0].note, { exact: true }).waitFor();
    await revisions.locator(":scope > summary").click();
    await reader.getByRole("button", { name: "Restore room" }).click();
    await owner.getByRole("button", { name: "Test steps", exact: true }).click();
    const wizard = page.locator(".uat-page");
    await wizard.getByRole("heading", { name: title, exact: true }).waitFor();
    await wizard.getByRole("button", { name: "Back to run" }).click();
    await owner.getByRole("list", { name: "Failed tests" }).waitFor();
    assert.deepEqual(errors, []); assert.deepEqual(writes, []);
  } catch (error) {
    await page.screenshot({ path: join(output, profile + "-failure.png") });
    throw error;
  } finally { await context.close(); }
}
try {
  await verify("desktop", 1280, 900, "blue");
  await verify("phone", 390, 844, "pink");
  await verify("desktop-pink", 1280, 900, "pink");
  await verify("phone-blue", 390, 844, "blue");
  process.stdout.write("Owner Test station passed on desktop and phone\n");
} finally { await browser.close(); }
