import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { issuePairingCode } from "../scripts/delivery-v2/local-auth.mjs";
import { routeDeliveryV2 } from "../scripts/delivery-v2/entry.mjs";
import { createLocalLane } from "../scripts/delivery-v2/local-lane.mjs";
import { buildAppShell } from "../scripts/pm/app-shell.mjs";
import { phoneRouteAllowed, pmRequestAccess, tailscaleConfig } from "../scripts/pm/net.mjs";
import { createPhonePmCommands, publishedPhoneSource } from "../scripts/pm/phone-pm.mjs";

const url = "https://laptop.example.ts.net:8443";
const host = new URL(url).host;
const login = "owner@example.com";
const config = tailscaleConfig({ url, login, host: "127.0.0.1" });
const peer = "127.0.0.1";
const headers = { host, "x-forwarded-host": host, "x-forwarded-proto": "https", "tailscale-user-login": login };
const postHeaders = { ...headers, origin: url, "sec-fetch-site": "same-origin" };
const startBody = { action: "start", executor: "codex", file: "Testing/4 - Checklist.md", id: "TST-1",
  preview_id: "witness", start_nonce: randomUUID(), command_id: randomUUID() };
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "pm-private-phone-")); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("Tailscale Serve transport", () => {
  it("pins HTTPS port, owner, forwarding hop, and origin without granting desktop privileges", () => {
    const access = (changes = {}, method = "GET", address = peer) =>
      pmRequestAccess({ headers: { ...headers, ...changes }, peer: address, method, tailscale: config });
    expect(access()).toBe("tailscale");
    expect(access(postHeaders, "POST")).toBe("tailscale");
    expect(access({}, "POST")).toBeNull();
    expect(access({ host: "127.0.0.1:4317", "x-forwarded-host": "127.0.0.1:4317" })).toBeNull();
    expect(access({ "tailscale-funnel-request": "?1" })).toBeNull();
    expect(access({ "tailscale-user-login": "" })).toBeNull();
    expect(access({ "tailscale-user-login": "another@example.com" })).toBeNull();
    expect(access({ "x-forwarded-host": "laptop.example.ts.net" })).toBeNull();
    expect(access({ "x-forwarded-proto": "http" })).toBeNull();
    expect(access({}, "GET", "192.168.1.2")).toBeNull();
    expect(access({ ...postHeaders, origin: "https://laptop.example.ts.net" }, "POST")).toBeNull();
    expect(access({ ...postHeaders, "sec-fetch-site": "cross-site" }, "POST")).toBeNull();
    expect(pmRequestAccess({ peer, method: "POST", headers: { host: "localhost:4317", origin: "https://unrelated.example" } })).toBeNull();
    expect(pmRequestAccess({ peer, method: "GET", headers: { host: "127.0.0.1:4317" } })).toBe("desktop");
    expect(buildAppShell({ phone: true })).toContain('name="pm-access" content="tailscale"');
    expect(buildAppShell()).not.toContain('content="tailscale"');
    for (const [address, configuredUrl, owner] of [["0.0.0.0", url, login], ["localhost", url, ""],
      ["localhost", "http://laptop.example.ts.net", login], ["localhost", url + "/pm", login], ["localhost", "https://other.example", login]])
      expect(() => tailscaleConfig({ host: address, url: configuredUrl, login: owner })).toThrow();
  });
  it("keeps file reads, live events, review and launch reachable and denies desktop management", () => {
    for (const path of ["/", "/api/data", "/api/events", "/api/source", "/api/library/record", "/api/delivery/v2/local/start-plan"])
      expect(phoneRouteAllowed("GET", path)).toBe(true);
    expect(phoneRouteAllowed("HEAD", "/api/health")).toBe(true);
    for (const op of ["deliver", "decision", "answer", "message", "control", "apply", "planning", "local", "pm/toggle", "pm/restore"])
      expect(phoneRouteAllowed("POST", "/api/delivery/v2/" + op)).toBe(true);
    for (const path of ["/api/restore", "/api/delivery/start", "/api/era-issues/sync", "/api/delivery/v2/pm/delete",
      "/api/delivery/v2/cockpit/rescan", "/api/delivery/v2/allowances", "/api/delivery/v2/support"])
      expect(phoneRouteAllowed("POST", path)).toBe(false);
    expect(phoneRouteAllowed("GET", "/api/delivery/v2/local/storage")).toBe(false);
  });
  it("pairs with the laptop code and checks cookie, CSRF, and the confirmed preview before Local start", async () => {
    const start = vi.fn().mockResolvedValue({ ok: true, run_id: "fixture" });
    const local = createLocalLane({ root, store: () => { throw new Error("unexpected store access"); } });
    const ctx = { root, allowedOrigins: [url], local: { ...local, start } };
    const route = (method: string, suffix: string, body = {}, extra = {}) => routeDeliveryV2(
      { method, path: "/api/delivery/v2/" + suffix, privatePhone: true, loopbackPeer: false, headers: { ...postHeaders, ...extra }, body }, ctx);
    expect((await route("GET", "session"))?.json.paired).toBe(false);
    expect((await route("POST", "local", startBody))?.status).toBe(401);
    const { code } = issuePairingCode({ root });
    expect((await route("POST", "session/pair", { code, kind: "steward" }))?.status).toBe(403);
    const paired = await route("POST", "session/pair", { code });
    const cookieHeader = String(paired?.headers?.["Set-Cookie"]);
    expect(cookieHeader).toContain("; Secure");
    expect(cookieHeader).toContain("HttpOnly");
    const cookie = cookieHeader.split(";")[0];
    expect((await route("POST", "local", startBody, { cookie }))?.status).toBe(403);
    const session = { cookie, "x-era-csrf": paired?.json.csrf };
    expect((await route("POST", "local", { ...startBody, preview_id: "" }, session))?.status).toBe(400);
    for (const action of ["cleanup", "push", "preview", "merge", "configure-push", "message"])
      expect((await route("POST", "local", { ...startBody, action }, session))?.status).toBe(403);
    expect(start).not.toHaveBeenCalled();
    expect((await route("POST", "local", startBody, session))?.status).toBe(200);
    expect(start).toHaveBeenCalledWith({ ...startBody, requirePreview: true });
    expect((await route("POST", "session/pair", { code }))?.status).toBe(403);
  });
  it("limits source reads, inbox capture and checkbox writes, and restores only server-issued snapshots", () => {
    mkdirSync(join(root, "Testing"));
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, startBody.file), "fixture");
    writeFileSync(join(root, "0 - Inbox.md"), "# Inbox");
    writeFileSync(join(root, "scripts", "fixture.mjs"), "");
    expect(publishedPhoneSource(root, "scripts/fixture.mjs", [])).toBe(false);
    expect(publishedPhoneSource(root, "scripts/fixture.mjs", ["scripts/fixture.mjs"])).toBe(true);
    expect(publishedPhoneSource(root, ".delivery/v2/auth.json", [".delivery/v2/auth.json"])).toBe(false);
    const snapshots = [{ path: startBody.file, raw: "before", expectCurrent: "after" }];
    const run = vi.fn().mockReturnValue({ ok: true, undo: snapshots });
    let time = 25;
    const execute = createPhonePmCommands(root, { run, clock: () => time });
    expect(() => execute("append", { file: startBody.file, line: "x" }, "one")).toThrow();
    expect(() => execute("toggle", { file: "../Testing/4 - Checklist.md" }, "one")).toThrow();
    expect(() => execute("restore", { snapshots }, "one")).toThrow();
    const result = execute("toggle", { file: startBody.file }, "one");
    expect(result.undo[0]).not.toHaveProperty("raw");
    expect(() => execute("restore", { snapshots: result.undo }, "two")).toThrow();
    execute("restore", { snapshots: result.undo }, "one");
    expect(run).toHaveBeenLastCalledWith("restore", { snapshots });
    expect(() => execute("restore", { snapshots: result.undo }, "one")).toThrow();
    const second = execute("append", { file: "0 - Inbox.md", line: "- [ ] New" }, "one");
    time += 6 * 60_000;
    expect(() => execute("restore", { snapshots: second.undo }, "one")).toThrow();
  });
});
