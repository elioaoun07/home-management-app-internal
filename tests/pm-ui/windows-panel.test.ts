// R142: the WPF Command Center panel loads and renders every controller state.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

type Rendered = { name: string; headline: string; server: string; chrome: string; phone: string; reload: string; detail: string; busy: string; openEnabled: boolean };

describe.skipIf(process.platform !== "win32")("Windows Command Center panel", () => {
  it("renders the version tiles, the reload control and the busy state", async () => {
    const out = mkdtempSync(join(tmpdir(), "pm-panel-"));
    try {
      const powershell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      const stdout = await new Promise<string>((done, reject) => execFile(powershell,
        ["-NoLogo", "-NoProfile", "-STA", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", resolve("tests/pm-ui/fixtures/render-desktop-panel.ps1"), "-Repo", resolve("."), "-Out", out],
        { timeout: 90_000, windowsHide: true }, (error, text, err) => error ? reject(new Error(err || error.message)) : done(text)));
      const states = Object.fromEntries((JSON.parse(stdout.trim()) as Rendered[]).map(state => [state.name, state]));
      expect(states.current).toMatchObject({ headline: "Running", server: "Current", chrome: "Current", phone: "Private", reload: "Collapsed" });
      expect(states.current.detail).toMatch(/^Since ([A-Z][a-z]{2} \d{1,2}, )?\d\d:\d\d$/);
      expect(states.older).toMatchObject({ server: "Restart needed", chrome: "Older version", phone: "Off", reload: "Visible" });
      expect(states.broken).toMatchObject({ chrome: "Build failing", reload: "Collapsed" });
      expect(states.stopped).toMatchObject({ headline: "Stopped", server: "\u2014", detail: "" });
      expect(states.failed.detail).toContain("See Log");
      expect(states.refused.detail).toBe("A Local delivery is running. Wait for it to finish.");
      expect(states.busy).toMatchObject({ busy: "Visible", openEnabled: false, detail: "Restarting" });
      for (const name of Object.keys(states)) expect(statSync(join(out, name + ".png")).size).toBeGreaterThan(10_000);
    } finally {
      if (existsSync(out)) rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
