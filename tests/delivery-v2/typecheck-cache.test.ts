// DLV-183: a Local run's Seal typecheck starts from the last Seal's incremental state.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILD_INFO, modulesPrefix, saveTypecheckCache, seedTypecheckCache } from "../../scripts/delivery-v2/typecheck-cache.mjs";

const TSC = resolve("node_modules/typescript/lib/tsc.js");
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

/** A repo-delivery layout: each worktree's node_modules is a junction into its run's private folder. */
function layout() {
  const root = mkdtempSync(join(tmpdir(), "era-tscache-"));
  roots.push(root);
  const worktree = (name: string) => {
    const workspace = join(root, "delivery", name), modules = join(root, "repo", ".delivery", "local", name, "node_modules");
    mkdirSync(join(modules, "shared-pkg"), { recursive: true });
    writeFileSync(join(modules, "shared-pkg", "package.json"), JSON.stringify({ name: "shared-pkg", types: "index.d.ts" }));
    writeFileSync(join(modules, "shared-pkg", "index.d.ts"), "export declare function size(text: string): number;\n");
    mkdirSync(join(workspace, "src"), { recursive: true });
    symlinkSync(modules, join(workspace, "node_modules"), "junction");
    writeFileSync(join(workspace, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, incremental: true, module: "esnext", moduleResolution: "bundler", target: "es2022", skipLibCheck: true, types: [] },
      include: ["src/**/*.ts"],
    }));
    return workspace;
  };
  return { cacheDir: join(root, "repo", ".delivery", "v2", "typecheck-cache"), worktree };
}
const tsc = (cwd: string) => {
  try { return { exit: 0, out: execFileSync(process.execPath, [TSC, "-p", "."], { cwd, encoding: "utf8" }) }; }
  catch (error) { const e = error as { status: number; stdout: string }; return { exit: e.status, out: e.stdout }; }
};
const names = (workspace: string) => JSON.parse(readFileSync(join(workspace, BUILD_INFO), "utf8")).fileNames as string[];

describe("typecheck cache", () => {
  it("moves the last Seal's build info onto the next worktree's dependency folder", () => {
    const { cacheDir, worktree } = layout();
    const first = worktree("local-a"), next = worktree("local-b");
    writeFileSync(join(first, BUILD_INFO), JSON.stringify({ version: "5.9.2", fileNames: [modulesPrefix(first) + "/shared-pkg/index.d.ts", "./src/a.ts"], root: [2], options: { strict: true } }));
    expect(saveTypecheckCache({ workspace: first, cacheDir })).toBe(true);
    expect(seedTypecheckCache({ workspace: next, cacheDir })).toEqual({ seeded: true, files: 2, moved: 1 });
    const seeded = JSON.parse(readFileSync(join(next, BUILD_INFO), "utf8"));
    expect(seeded).toEqual({ version: "5.9.2", fileNames: [modulesPrefix(next) + "/shared-pkg/index.d.ts", "./src/a.ts"], root: [2], options: { strict: true } });
    expect(modulesPrefix(next)).not.toBe(modulesPrefix(first));
    // A worktree that already has its own state keeps it.
    writeFileSync(join(next, BUILD_INFO), "{\"version\":\"own\",\"fileNames\":[]}");
    expect(seedTypecheckCache({ workspace: next, cacheDir })).toEqual({ seeded: false, reason: "present" });
    expect(readFileSync(join(next, BUILD_INFO), "utf8")).toBe("{\"version\":\"own\",\"fileNames\":[]}");
  });

  it("keeps nothing it cannot read and seeds nothing before the first Seal", () => {
    const { cacheDir, worktree } = layout();
    const first = worktree("local-a"), next = worktree("local-b");
    expect(saveTypecheckCache({ workspace: first, cacheDir })).toBe(false);
    expect(seedTypecheckCache({ workspace: next, cacheDir })).toEqual({ seeded: false, reason: "empty" });
    writeFileSync(join(first, BUILD_INFO), "{\"fileNames\":");
    expect(() => saveTypecheckCache({ workspace: first, cacheDir })).toThrow();
    expect(existsSync(join(cacheDir, "tsbuildinfo.json"))).toBe(false);
    expect(existsSync(join(next, BUILD_INFO))).toBe(false);
  });

  it("still reports an error in an unchanged file when a dependency changed after the cached run", () => {
    const { cacheDir, worktree } = layout();
    const first = worktree("local-a"), next = worktree("local-b");
    for (const workspace of [first, next]) {
      writeFileSync(join(workspace, "src", "use.ts"), "import { count } from './count';\nimport { size } from 'shared-pkg';\nexport const total: number = count() + size('x');\n");
      writeFileSync(join(workspace, "src", "other.ts"), "export const label = 'stable';\n");
    }
    writeFileSync(join(first, "src", "count.ts"), "export function count(): number { return 1; }\n");
    writeFileSync(join(next, "src", "count.ts"), "export function count(): string { return '1'; }\n");
    expect(tsc(first).exit).toBe(0);
    expect(saveTypecheckCache({ workspace: first, cacheDir })).toBe(true);
    const seeded = seedTypecheckCache({ workspace: next, cacheDir });
    expect(seeded).toMatchObject({ seeded: true, moved: 1 });
    expect(names(next)).toContain(modulesPrefix(next) + "/shared-pkg/index.d.ts");
    const error = /src[\\/]use\.ts\(3,14\): error TS2322/u;
    const result = tsc(next);
    expect(result.exit).not.toBe(0);
    expect(result.out).toMatch(error);
    // Typechecked again from the state it just wrote, the error is still reported.
    const again = tsc(next);
    expect(again.exit).not.toBe(0);
    expect(again.out).toMatch(error);
  }, 60_000);
});
