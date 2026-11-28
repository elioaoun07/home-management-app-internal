// DLV-179: a shell-less Local session runs its own test files before Seal.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { createTestsHandler, RUN_TESTS_TOOL, runTests, testTargets } from "../../scripts/delivery-v2/local-tests-mcp.mjs";

const dirs: string[] = [];
afterEach(() => { dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })); });
function workspace() {
  const root = mkdtempSync(join(tmpdir(), "era-tests-mcp-"));
  dirs.push(root);
  for (const file of ["src/a.test.ts", "tests/b.spec.tsx", "src/c.ts", "node_modules/x/d.test.ts", "-dash.test.ts"]) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}
type Run = (command: string, args: string[], options: { cwd: string; env: Record<string, string>; timeout: number }) => Promise<{ status: number | null; signal: null; stdout: string; stderr: string; error: (Error & { code?: string }) | null }>;

describe("testTargets", () => {
  it("accepts test files inside the worktree and refuses everything else", () => {
    const root = workspace();
    expect(testTargets(root, ["src/a.test.ts", "tests\\b.spec.tsx", "src/a.test.ts"])).toEqual({ ok: true, files: ["src/a.test.ts", "tests/b.spec.tsx"] });
    for (const [files, reason] of [
      [[], "at least one"], [["../outside.test.ts"], "outside this worktree"], [[join(root, "src/a.test.ts")], "outside this worktree"],
      [["src/c.ts"], "not a test file"], [["node_modules/x/d.test.ts"], "node_modules"], [["src/missing.test.ts"], "does not exist"],
      [["-dash.test.ts"], "dash"], [[""], "must be a path"], [Array.from({ length: 21 }, () => "src/a.test.ts"), "at most 20"],
    ] as const) expect(testTargets(root, [...files])).toMatchObject({ ok: false, reason: expect.stringContaining(reason) });
  });
});

describe("runTests", () => {
  it("runs Vitest on exactly the named files and reports pass, failure and timeout", async () => {
    const root = workspace();
    const calls: { args: string[]; cwd: string; env: Record<string, string>; timeout: number }[] = [];
    const run = (result: Awaited<ReturnType<Run>>): Run => async (_command, args, options) => { calls.push({ args, ...options }); return result; };
    const command = ["node", "pnpm.cjs"];
    const passed = await runTests({ workspace: root, files: ["src/a.test.ts"], name: "HUB-87", env: { PATH: "x" }, command, run: run({ status: 0, signal: null, stdout: "\u001b[32m Test Files  1 passed (1)\u001b[39m", stderr: "", error: null }) as never });
    expect(calls[0].args).toEqual(["pnpm.cjs", "vitest", "run", "-t", "HUB-87", "src/a.test.ts"]);
    expect(calls[0]).toMatchObject({ cwd: resolve(root), env: { PATH: "x", NO_COLOR: "1" }, timeout: 600_000 });
    expect(passed).toMatchObject({ ok: true, text: expect.stringMatching(/^Passed \(exit 0, \d+s\): src\/a\.test\.ts\n\nTest Files {2}1 passed \(1\)$/u) });
    const failed = await runTests({ workspace: root, files: ["src/a.test.ts"], command, run: run({ status: 1, signal: null, stdout: "FAIL src/a.test.ts", stderr: "", error: null }) as never });
    expect(failed).toMatchObject({ ok: false, text: expect.stringContaining("Failed (exit 1") });
    const late = await runTests({ workspace: root, files: ["src/a.test.ts"], command, run: run({ status: null, signal: null, stdout: "", stderr: "", error: Object.assign(new Error("t"), { code: "ETIMEDOUT" }) }) as never });
    expect(late.text).toContain("Stopped after 10 minutes");
    const refused = await runTests({ workspace: root, files: ["src/c.ts"], command, run: run({ status: 0, signal: null, stdout: "", stderr: "", error: null }) as never });
    expect(refused).toEqual({ ok: false, text: "Not run: src/c.ts is not a test file (*.test.ts, *.spec.tsx, ...)." });
    expect(calls).toHaveLength(3);
  });
});

describe("era_checks MCP handler", () => {
  it("lists one tool, refuses others and runs calls one at a time", async () => {
    const root = workspace();
    let running = 0, overlap = false;
    const run = (async () => {
      running++; if (running > 1) overlap = true;
      await new Promise(done => setTimeout(done, 30));
      running--;
      return { status: 0, signal: null, stdout: "ok", stderr: "", error: null };
    }) as never;
    const handle = createTestsHandler({ workspace: root, run, command: ["node", "pnpm.cjs"] });
    expect(await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-01-01" } }))
      .toMatchObject({ result: { protocolVersion: "2025-01-01", serverInfo: { name: "era_checks" } } });
    expect(await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })).toMatchObject({ result: { tools: [RUN_TESTS_TOOL] } });
    expect(await handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "shell", arguments: {} } })).toMatchObject({ result: { isError: true } });
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    const call = (id: number) => handle({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "run_tests", arguments: { files: ["src/a.test.ts"] } } });
    const results = await Promise.all([call(4), call(5)]);
    expect(results.map(result => result?.result.isError)).toEqual([false, false]);
    expect(overlap).toBe(false);
  });

  it("runs a real test file through the stdio server", async () => {
    const server = spawn(process.execPath, [resolve("scripts/delivery-v2/local-tests-mcp.mjs"), resolve(".")], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const replies = new Map<number, { result: { content: { text: string }[]; isError: boolean } }>();
    createInterface({ input: server.stdout }).on("line", line => { const message = JSON.parse(line); replies.set(message.id, message); });
    const send = (message: object) => server.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    try {
      send({ id: 1, method: "initialize", params: {} });
      send({ id: 2, method: "tools/call", params: { name: "run_tests", arguments: { files: ["tests/delivery-v2/local-tests-mcp-fixture.test.ts"] } } });
      await expect.poll(() => replies.has(2), { timeout: 90_000, interval: 250 }).toBe(true);
      const reply = replies.get(2)!;
      expect(reply.result.content[0].text).toMatch(/^Passed \(exit 0/u);
      expect(reply.result.isError).toBe(false);
    } finally {
      server.stdin.end();
      await new Promise(done => server.once("close", done));
    }
  }, 120_000);
});
