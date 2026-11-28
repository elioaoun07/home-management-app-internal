// Run the local PM bundle at a private HTTPS origin. All routes, including Start,
// are fulfilled in the browser with fixtures and never reach a real service.
import assert from "node:assert/strict";
import { buildApp } from "../../scripts/pm/app-build.mjs";
import { appAsset, buildAppShell } from "../../scripts/pm/app-shell.mjs";

const { chromium } = await import(process.env.ERA_PLAYWRIGHT_MODULE || "playwright");
const bundle = await buildApp();
const browser = await chromium.launch({ headless: true, executablePath: process.env.ERA_CHROME_PATH });
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    reducedMotion: "reduce", serviceWorkers: "block",
  });
  const page = await context.newPage();
  const origin = "https://pm.example.test";
  const checklist = "Budget/4 - Checklist.md";
  const note = { relPath: "Budget/Notes.md", raw: "# Notes\nFirst fixture revision." };
  const files = [
    note,
    { relPath: checklist, raw: "# Checklist\n## Now\n- [ ] **BUD-1** Review the household budget — [criteria](<Budget — Master Book.md#bud-1>) _(friction - M)_\n\n## Next\n\n## Later\n" },
    { relPath: "Budget/Budget — Master Book.md", raw: "# Budget\n## Acceptance Criteria Index\n### BUD-1\n**Outcome:** A readable monthly summary.\n**Acceptance:** Every category has a total.\n**Plan:** Group entries.\n" },
  ];
  const csrf = "fixture-csrf";
  const runId = "local-00000000-0000-4000-8000-000000000001";
  const nonce = "00000000-0000-4000-8000-000000000002";
  const starts = [], confined = [], edits = [], errors = [], external = [];
  let paired = false, event;
  const session = () => paired ? { paired, scope: "fixture", actor: "phone", csrf } : { paired, actor: null, csrf: null };
  const fileChanged = new Promise(resolve => { event = resolve; });
  page.on("pageerror", error => errors.push(error.message));
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
    const json = (result, status = 200) => route.fulfill({ status, json: result });
    if (path === "/") return route.fulfill({ contentType: "text/html", body: buildAppShell({ phone: true }) });
    const asset = appAsset(path, bundle);
    if (asset) return route.fulfill({ contentType: asset.type, body: asset.body });
    if (path === "/api/events") {
      await fileChanged;
      return route.fulfill({ contentType: "text/event-stream", body: "retry: 60000\n\ndata: changed\n\n" });
    }
    if (path === "/api/data") return json({ files, generatedAt: new Date().toISOString() });
    if (path === "/api/health") return json({ ok: true });
    if (path === "/api/delivery/sessions") return json({ sessions: [] });
    if (path === "/api/delivery/v2/session") return json(session());
    if (path === "/api/delivery/v2/session/pair") {
      assert.deepEqual(request.postDataJSON(), { code: "fixture-code" });
      paired = true;
      return json(session());
    }
    if (path === "/api/delivery/v2/executors") return json({ executors: ["claude", "codex"].map(id => ({
      id, label: id, permitted: true, available: true, models: [{ id: "fixture-model", label: "Fixture model" }], supportedEfforts: ["high"], suggestions: {},
    })), refusals: [], policy: null });
    if (path === "/api/delivery/v2/mode") return json({ mode: "v2" });
    if (path === "/api/delivery/v2/runs") return json({ runs: [], requests: [] });
    if (path === "/api/delivery/v2/uat") return json({ handovers: [] });
    if (path === "/api/delivery/v2/queue") return json({ queue: null });
    if (path === "/api/delivery/v2/command") return json({ error: "unrecorded" }, 404);
    if (path === "/api/delivery/v2/local/start-plan") return json({ start_nonce: nonce, token: "fixture-plan", commands: [] });
    if (request.method() === "POST") {
      assert.equal(paired, true);
      assert.equal(request.headers()["x-era-csrf"], csrf);
      if (path === "/api/delivery/v2/pm/toggle") {
        const body = request.postDataJSON();
        assert.equal(body.file, checklist);
        assert.match(body.expectLine, /BUD-1/);
        edits.push(body);
        return json({ ok: true });
      }
      if (path === "/api/delivery/v2/deliver") {
        confined.push(request.postDataJSON());
        return json({ ok: true, run_id: "confined-fixture" });
      }
      assert.equal(path, "/api/delivery/v2/local");
      starts.push(request.postDataJSON());
      return json({ run_id: runId });
    }
    if (path === "/api/delivery/v2/local/run") {
      assert.equal(url.searchParams.get("id"), runId);
      return json({ run_id: runId, phase: "building", workspace: "fixture", branch: "fixture", interrupted: false,
        work: { id: "BUD-1", title: "Review the household budget", campaign: "Budget", file: checklist },
        settings: { executor: "codex", model: "fixture-model", effort: "high" }, canShip: false, canUndo: false,
        questions: [{ id: "question-1", state: "open", asked_at: new Date().toISOString(), answers: null, answered_at: null,
          questions: [{ header: "Review", question: "Which fixture should I check?", options: [], multiSelect: false }] }],
        checks: [], activity: [], handover: null, usage: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    }
    return json({}, 404);
  });
  await page.goto(origin + "/#/read?file=" + encodeURIComponent(note.relPath));
  await page.getByText("First fixture revision.", { exact: true }).waitFor();
  note.raw = "# Notes\nSaved on the laptop.";
  event();
  await page.getByText("Saved on the laptop.", { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await page.getByRole("button", { name: "Pair this phone" }).count(), 1);
  const go = hash => page.evaluate(next => { location.hash = next; }, hash);
  await go("/deliver/Budget/BUD-1");
  await page.getByRole("heading", { name: "Pair this browser" }).waitFor();
  await page.getByLabel("Code", { exact: true }).fill("fixture-code");
  await page.getByRole("button", { name: "Pair", exact: true }).click();
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Confined", exact: true }).waitFor();
  await main.getByLabel("Executor", { exact: true }).selectOption("codex");
  await main.getByLabel("Model", { exact: true }).selectOption("fixture-model");
  await main.getByLabel("Effort", { exact: true }).selectOption("high");
  await main.getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL("**/#/delivery/run/" + runId);
  await main.getByRole("region", { name: "Session status" }).waitFor();
  await main.getByText("Which fixture should I check?", { exact: false }).waitFor();
  assert.equal(await main.getByRole("button", { name: /Stop|Commit|Push|Ship|Send answer/ }).count(), 0);
  assert.equal(starts.length, 1);
  assert.deepEqual({ ...starts[0], command_id: "uuid" }, { action: "start", id: "BUD-1", file: checklist,
    start_nonce: nonce, preview_id: "fixture-plan", executor: "codex", model: "fixture-model", effort: "high", command_id: "uuid" });
  assert.match(starts[0].command_id, /^[\da-f-]{36}$/u);
  await go("/work/Budget/BUD-1");
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith("/api/delivery/v2/pm/toggle")),
    main.getByRole("button", { name: "Complete item" }).click(),
  ]);
  assert.equal(edits.length, 1);
  await go("/deliver/Budget/BUD-1");
  await main.getByRole("link", { name: "Confined", exact: true }).click();
  await main.getByRole("link", { name: "Local", exact: true }).waitFor();
  await main.getByRole("button", { name: "Start", exact: true }).click();
  await page.waitForURL("**/#/delivery/run/confined-fixture?*");
  assert.equal(confined.length, 1);
  assert.equal(confined[0].expectId, "BUD-1");
  assert.equal(confined[0].file, checklist);
  assert.equal(confined[0].expectLine, edits[0].expectLine);
  assert.match(confined[0].command_id, /^[\da-f-]{36}$/u);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
  process.stdout.write("Private mobile PM passed: live file edits, pairing, witnessed checklist write, Local launch and progress, and Confined launch.\n");
} finally {
  await browser.close();
}
