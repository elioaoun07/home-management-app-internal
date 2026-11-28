#!/usr/bin/env node
// DLV-179. Local Claude sessions on Windows have no shell, so a failing test used
// to surface only in the Seal commit hook, after a full-suite run. This stdio MCP
// server gives the session one narrow command: run Vitest on named test files in
// its own worktree. The Seal hook already runs the session's tests on this host;
// this only runs them earlier. tests/setup/blockPaidApis.ts still applies.
import { createInterface } from "node:readline";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { runProcess } from "./process.mjs";
import { pnpmCommand } from "./local-process.mjs";

export const MCP_PROTOCOL_VERSION = "2024-11-05";
export const TESTS_SERVER_NAME = "era_checks";
export const RUN_TESTS = "run_tests";
/** The name Claude sees for the tool. */
export const RUN_TESTS_TOOL_NAME = `mcp__${TESTS_SERVER_NAME}__${RUN_TESTS}`;
export const RUN_TESTS_TIMEOUT_MS = 10 * 60_000;
const SERVER_INFO = Object.freeze({ name: TESTS_SERVER_NAME, version: "1" });
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;
const MAX_FILES = 20;
const OUTPUT_TAIL = 12_000;

export const RUN_TESTS_TOOL = Object.freeze({
  name: RUN_TESTS,
  description: "Run Vitest on test files in this worktree and return the result. Pass the test files you added or changed, as paths relative to the repository root. Runs one at a time, up to 10 minutes.",
  inputSchema: { type: "object", required: ["files"], additionalProperties: false, properties: {
    files: { type: "array", minItems: 1, maxItems: MAX_FILES, items: { type: "string" }, description: "Test files, e.g. src/features/era/intents/rootIntentRouter.test.ts" },
    name: { type: "string", description: "Optional: only tests whose name matches this pattern (vitest -t)." },
  } },
});

/** Relative test files inside the worktree, or the reason they are refused. */
export function testTargets(workspace, files) {
  if (!Array.isArray(files) || !files.length) return { ok: false, reason: "Pass at least one test file." };
  if (files.length > MAX_FILES) return { ok: false, reason: `Pass at most ${MAX_FILES} test files.` };
  const root = resolve(workspace);
  const out = [];
  for (const raw of files) {
    if (typeof raw !== "string" || !raw.trim()) return { ok: false, reason: "Each file must be a path." };
    const file = raw.trim().replace(/\\/gu, "/");
    const absolute = resolve(root, file);
    const inside = relative(root, absolute).replace(/\\/gu, "/");
    if (isAbsolute(file) || !inside || inside.startsWith("../") || inside === ".." || isAbsolute(inside))
      return { ok: false, reason: `${file} is outside this worktree. Use a path relative to the repository root.` };
    // Vitest would read a leading dash as an option.
    if (inside.startsWith("-")) return { ok: false, reason: `${file} starts with a dash.` };
    if (inside.split("/").includes("node_modules")) return { ok: false, reason: `${file} is inside node_modules.` };
    if (!TEST_FILE.test(inside)) return { ok: false, reason: `${file} is not a test file (*.test.ts, *.spec.tsx, ...).` };
    if (!existsSync(absolute) || !statSync(absolute).isFile()) return { ok: false, reason: `${file} does not exist.` };
    if (!out.includes(inside)) out.push(inside);
  }
  return { ok: true, files: out };
}

const clean = text => String(text || "").replace(/\u001b\[[\d;]*[A-Za-z]/gu, "");
const tail = text => text.length > OUTPUT_TAIL ? "…\n" + text.slice(-OUTPUT_TAIL) : text;

/**
 * @param {{workspace:string, files:unknown, name?:unknown, env?:Record<string, string|undefined>, run?:typeof runProcess,
 *   signal?:AbortSignal|null, timeoutMs?:number, command?:string[]|null}} input
 * @returns {Promise<{ok:boolean, text:string}>}
 */
export async function runTests({ workspace, files, name = null, env = process.env, run = runProcess, signal = null, timeoutMs = RUN_TESTS_TIMEOUT_MS, command = null }) {
  const targets = testTargets(workspace, files);
  if (!targets.ok) return { ok: false, text: "Not run: " + targets.reason };
  let launcher;
  try { launcher = command ?? pnpmCommand(env); } catch (error) { return { ok: false, text: "Not run: " + error.message }; }
  const args = [launcher[1], "vitest", "run", ...(typeof name === "string" && name.trim() ? ["-t", name.trim()] : []), ...targets.files];
  const started = Date.now();
  const out = await run(launcher[0], args, { cwd: resolve(workspace), env: { ...env, NO_COLOR: "1", FORCE_COLOR: "0" }, timeout: timeoutMs, signal });
  const seconds = Math.round((Date.now() - started) / 1000);
  const output = tail(clean([out.stdout, out.stderr].filter(Boolean).join("\n")).trim());
  if (out.error?.code === "ETIMEDOUT") return { ok: false, text: `Stopped after ${Math.round(timeoutMs / 60_000)} minutes. Run fewer files.\n\n${output}` };
  if (out.error) return { ok: false, text: `Not finished: ${out.error.message}\n\n${output}` };
  const passed = out.status === 0;
  return { ok: passed, text: `${passed ? "Passed" : "Failed"} (exit ${out.status}, ${seconds}s): ${targets.files.join(", ")}\n\n${output}` };
}

/**
 * Answers one JSON-RPC message at a time. Test runs are serialized; a call waits for the previous one.
 * @param {{workspace:string, env?:Record<string, string|undefined>, run?:typeof runProcess, signal?:AbortSignal|null, command?:string[]|null}} options
 * @returns {(message:any) => Promise<Record<string, any>|null>}
 */
export function createTestsHandler({ workspace, env = process.env, run = runProcess, signal = null, command = null }) {
  let queue = Promise.resolve();
  return async function handle(message) {
    const { id, method, params } = message || {};
    const reply = (result) => ({ jsonrpc: "2.0", id, result });
    if (id === undefined || id === null) return null;
    switch (method) {
      case "initialize":
        return reply({ protocolVersion: params?.protocolVersion || MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO });
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: [RUN_TESTS_TOOL] });
      case "tools/call": {
        if (params?.name !== RUN_TESTS) return reply({ content: [{ type: "text", text: "Unknown tool." }], isError: true });
        const args = params?.arguments || {};
        const result = queue.then(() => runTests({ workspace, files: args.files, name: args.name, env, run, signal, command }));
        queue = result.catch(() => {});
        const { ok, text } = await result;
        return reply({ content: [{ type: "text", text }], isError: !ok });
      }
      default:
        return { jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + String(method) } };
    }
  };
}

/** Serve until stdin closes; closing it (the session ended) stops a running test.
 * @param {{workspace:string, input?:NodeJS.ReadableStream, output?:NodeJS.WritableStream, env?:Record<string, string|undefined>}} options */
export async function serve({ workspace, input = process.stdin, output = process.stdout, env = process.env }) {
  const controller = new AbortController();
  const handle = createTestsHandler({ workspace, env, signal: controller.signal });
  const pending = new Set();
  const write = value => output.write(JSON.stringify(value) + "\n");
  for await (const line of createInterface({ input })) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); }
    catch { write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }); continue; }
    // Answer pings and listings while a long test run is still going.
    const task = handle(message).then(response => { if (response) write(response); });
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  controller.abort();
  await Promise.allSettled(pending);
}

if (process.argv[1] && process.argv[1].replace(/\\/gu, "/").endsWith("delivery-v2/local-tests-mcp.mjs")) {
  const workspace = process.argv[2];
  if (!workspace || !existsSync(workspace)) { process.stderr.write("era_checks: a worktree path is required\n"); process.exit(2); }
  await serve({ workspace });
}
