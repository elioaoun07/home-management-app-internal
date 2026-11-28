import { describe, expect, it, vi } from "vitest";
import { buildApp, createAppWatcher } from "../../scripts/pm/app-build.mjs";
import { bundleId } from "../../scripts/pm/desktop-version.mjs";
import { appAsset, buildAppShell } from "../../scripts/pm/app-shell.mjs";
describe("standalone React application", () => {
  it("boots separate local assets without embedding a backlog snapshot or remote dependencies", async () => {
    const bundle = await buildApp();
    const html = buildAppShell();
    expect(html).toContain('type="module"');
    expect(html).not.toContain("PM_DATA");
    expect(html).not.toContain("http");
    expect(appAsset("/app/assets/pm.js", bundle)?.body).toBe(bundle.js);
    expect(appAsset("/app/assets/pm.css", bundle)?.type).toContain("text/css");
    expect(appAsset("/app/assets/../../secret", bundle)).toBeNull();
    expect(bundle.css).toContain("data:font/woff2;base64,");
    expect(bundle.css).toContain("prefers-reduced-motion");
    expect(bundle.js).not.toContain("https://esm.sh");
  }, 60_000);
  it("R142: the watcher names its published bundle for the desktop panel", async () => {
    const settled = vi.fn();
    const watcher = await createAppWatcher(() => {}, settled);
    try {
      const status = watcher.status();
      expect(status).toMatchObject({ build: bundleId(watcher.current()), error: null });
      expect(status.built_at).toMatch(/^\d{4}-\d\d-\d\dT/);
      expect(settled).toHaveBeenCalledTimes(2);
      expect(appAsset("/app/assets/pm.js", watcher.current())?.body.startsWith(`globalThis.__PM_BUILD__="${status.build}";`)).toBe(true);
    } finally { await watcher.dispose(); }
  }, 90_000);
});
