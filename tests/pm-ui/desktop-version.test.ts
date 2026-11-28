// R142: the desktop panel tells the owner whether PM and its open tabs run the checkout's code.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bundleId, tabBuild, versionView } from "../../scripts/pm/desktop-version.mjs";
import { appAsset } from "../../scripts/pm/app-shell.mjs";
import { createDesktopLifecycle } from "../../scripts/pm/desktop-lifecycle.mjs";

const instance = "ab".repeat(16);
const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })); });
const record = (fields: Record<string, unknown> = {}) => ({
  started_at: "2026-11-28T09:00:00.000Z", code: { at: 100, path: "scripts/pm-server.mjs" },
  app: { build: "aaaaaaaaaaaa", error: null }, tabs: [{ build: "aaaaaaaaaaaa" }], ...fields,
});

describe("versionView", () => {
  it("reports a current server and current tabs", () => {
    expect(versionView(record(), { at: 100, path: "scripts/pm-server.mjs" })).toEqual({
      server: "current", file: null, since: "2026-11-28T09:00:00.000Z", chrome: "current", tabs: 1, older: 0, build: "aaaaaaaaaaaa", build_error: null,
    });
  });
  it("names the newer server file and counts tabs on another or unknown build", () => {
    const view = versionView(record({ tabs: [{ build: "aaaaaaaaaaaa" }, { build: "bbbbbbbbbbbb" }, { build: null }] }), { at: 101, path: "scripts/delivery-v2/local-lane.mjs" });
    expect(view).toMatchObject({ server: "restart", file: "scripts/delivery-v2/local-lane.mjs", chrome: "older", tabs: 3, older: 2 });
  });
  it("separates no tab, a failing build, an unscanned checkout and a server older than tracking", () => {
    expect(versionView(record({ tabs: [] }), { at: 100, path: null }).chrome).toBe("none");
    expect(versionView(record({ app: { build: "aaaaaaaaaaaa", error: "Expected \";\"" } }), { at: 100, path: null })).toMatchObject({ chrome: "build-failed", build_error: "Expected \";\"" });
    expect(versionView(record({ code: null }), { at: 100, path: null }).server).toBe("unknown");
    expect(versionView(record(), null).server).toBe("unknown");
    expect(versionView(null, { at: 100, path: null })).toMatchObject({ server: "restart", chrome: "unknown" });
  });
});

describe("bundle identity", () => {
  it("changes with any asset and stamps the served script only when the bundle has one", () => {
    const bundle = { js: "console.log(1)", css: "a{}", room: "room" };
    expect(bundleId(bundle)).toMatch(/^[0-9a-f]{12}$/);
    expect(bundleId({ ...bundle, css: "b{}" })).not.toBe(bundleId(bundle));
    expect(bundleId({ ...bundle, room: "other" })).not.toBe(bundleId(bundle));
    expect(appAsset("/app/assets/pm.js", bundle)?.body).toBe(bundle.js);
    const stamped = { ...bundle, build: bundleId(bundle) };
    expect(appAsset("/app/assets/pm.js", stamped)?.body).toBe(`globalThis.__PM_BUILD__="${stamped.build}";\n${bundle.js}`);
    expect(appAsset("/app/assets/pm.css", stamped)?.body).toBe(bundle.css);
  });
  it("accepts only a well-formed build from a tab", () => {
    expect(tabBuild("0123456789ab")).toBe("0123456789ab");
    for (const value of [null, "", "0123456789AB", "0123456789abc", "../../etc"]) expect(tabBuild(value)).toBeNull();
  });
});

describe("desktop version mailbox", () => {
  function lifecycle(describeRecord = () => record() as object) {
    const dir = mkdtempSync(join(tmpdir(), "pm-version-"));
    dirs.push(dir);
    const reloadTabs = vi.fn();
    const controller = createDesktopLifecycle({ dir, instance, port: 4317, blocker: () => null, shutdown: () => {}, intervalMs: 0, describe: describeRecord, reloadTabs });
    const read = () => JSON.parse(readFileSync(join(dir, "version-" + instance + ".json"), "utf8"));
    return { dir, controller, reloadTabs, read };
  }
  it("writes the record before ready, coalesces changes and removes it on stop", () => {
    vi.useFakeTimers();
    let tabs = 0;
    const { dir, controller, read } = lifecycle(() => record({ tabs: Array.from({ length: tabs }, () => ({ build: "aaaaaaaaaaaa" })) }));
    expect(read()).toMatchObject({ instance, pid: process.pid, tabs: [] });
    tabs = 2;
    controller.versionChanged();
    controller.versionChanged();
    expect(read().tabs).toHaveLength(0);
    vi.advanceTimersByTime(250);
    expect(read().tabs).toHaveLength(2);
    controller.stop();
    // Tabs disconnecting during shutdown cannot bring the record back.
    controller.versionChanged();
    vi.advanceTimersByTime(1500);
    expect(existsSync(join(dir, "version-" + instance + ".json"))).toBe(false);
  });
  it("reloads older tabs once per request, for this instance only", () => {
    const { dir, controller, reloadTabs } = lifecycle();
    writeFileSync(join(dir, "reload-" + "cd".repeat(16) + ".json"), "{}");
    controller.poll();
    expect(reloadTabs).not.toHaveBeenCalled();
    writeFileSync(join(dir, "reload-" + instance + ".json"), "{}");
    controller.poll();
    controller.poll();
    expect(reloadTabs).toHaveBeenCalledOnce();
    expect(existsSync(join(dir, "reload-" + instance + ".json"))).toBe(false);
    controller.stop();
  });
});
