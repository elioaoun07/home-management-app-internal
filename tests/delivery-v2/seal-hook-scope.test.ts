// DLV-181: the repository pre-commit hook runs only related tests for a Local
// delivery's Seal commit, and the full suite everywhere else. The real hook runs
// through Git with a stand-in `pnpm` that records each call.
import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { localEnvironment } from "../../scripts/delivery-v2/local-guardrails.mjs";

const HOOK = resolve(".claude/hooks/pre-commit.sh").replace(/\\/gu, "/");
const roots: string[] = [];
afterEach(() => { roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })); });
const put = (root: string, path: string, value: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), value); };

function repo() {
  const parent = mkdtempSync(join(tmpdir(), "era-seal-scope-"));
  roots.push(parent);
  const root = join(parent, "repo"), bin = join(parent, "bin"), log = join(parent, "pnpm.log");
  mkdirSync(root);
  // Windows spells it "Path"; keep exactly one key so the stand-in pnpm comes first.
  // Git for Windows also puts $HOME/bin ahead of PATH in hooks, so HOME is the fixture.
  const base: Record<string, string | undefined> = localEnvironment();
  const pathKey = Object.keys(base).find(key => key.toUpperCase() === "PATH");
  const searchPath = pathKey ? base[pathKey] : "";
  if (pathKey) delete base[pathKey];
  const env: NodeJS.ProcessEnv = { ...base, NODE_ENV: "test", HOME: parent, PNPM_LOG: log, PATH: bin + delimiter + searchPath };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-b", "main"); git("config", "user.email", "fixture@example.invalid"); git("config", "user.name", "Fixture");
  put(root, "README.md", "base\n");
  git("add", "."); git("commit", "-m", "base", "--no-verify");
  put(parent, "bin/pnpm", '#!/bin/sh\necho "$*" >> "$PNPM_LOG"\nexit 0\n');
  put(root, ".git/hooks/pre-commit", `#!/bin/sh\nexec bash "${HOOK}"\n`);
  if (process.platform !== "win32") { chmodSync(join(bin, "pnpm"), 0o755); chmodSync(join(root, ".git/hooks/pre-commit"), 0o755); }
  const commit = (files: Record<string, string>, scope: string | null) => {
    rmSync(log, { force: true });
    for (const [path, value] of Object.entries(files)) put(root, path, value);
    git("add", "--all");
    const out = spawnSync("git", ["commit", "-m", "change"], { cwd: root, env: { ...env, ...(scope ? { ERA_SEAL_TESTS: scope } : {}) }, encoding: "utf8", windowsHide: true });
    let calls: string[] = [];
    try { calls = readFileSync(log, "utf8").trim().split(/\r?\n/u); } catch { calls = []; }
    return { status: out.status, output: out.stdout + out.stderr, tests: calls.filter(call => call === "test" || call.startsWith("vitest ")) };
  };
  return { commit };
}

describe("Seal commit test scope", () => {
  it("runs the tests related to staged code files for a Seal commit", () => {
    const r = repo();
    const sealed = r.commit({ "src/a.ts": "export const a = 1;\n", "src/a.test.ts": "", "notes.md": "x\n" }, "related");
    expect(sealed.status, sealed.output).toBe(0);
    expect(sealed.output).toContain("Running related unit tests...");
    expect(sealed.tests).toEqual(["vitest related --run --passWithNoTests src/a.test.ts src/a.ts"]);
  }, 60_000);

  it("runs the full suite for an owner commit, and for test setup or dependency changes", () => {
    const r = repo();
    expect(r.commit({ "src/b.ts": "export const b = 1;\n" }, null)).toMatchObject({ status: 0, tests: ["test"] });
    for (const path of ["package.json", "tests/setup/blockPaidApis.ts", "vitest.config.ts", "tsconfig.json"]) {
      const change = r.commit({ [path]: `// ${path}\n`, "src/c.ts": `export const c = "${path}";\n` }, "related");
      expect(change.output).toContain("Running unit tests...");
      expect(change.tests).toEqual(["test"]);
    }
  }, 90_000);

  it("runs no tests when a Seal commit stages no code", () => {
    const r = repo();
    const docs = r.commit({ "ERA Notes/plan.md": "plan\n" }, "related");
    expect(docs.status).toBe(0);
    expect(docs.output).toContain("Related tests: none (no code files staged).");
    expect(docs.tests).toEqual([]);
  }, 60_000);
});
