import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { middleware } from "@/middleware";

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getUser } }) }));

const hosted = "https://era.example";
const laptop = "https://laptop.test-tailnet.ts.net:8443/";
const open = (path: string) => middleware(new NextRequest(hosted + path));

describe("hosted PM phone shortcut", () => {
  beforeEach(() => {
    vi.stubEnv("PM_TAILSCALE_URL", laptop);
    getUser.mockResolvedValue({ data: { user: { id: "owner" } } });
  });
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["", ""],
    ["?ui=legacy", ""],
    ["?destination=https://external.example", ""],
    ["?view=delivery", "#/delivery"],
    ["?view=board&q=urgent+review", "#/explore?view=board&q=urgent+review"],
    ["?view=usage", "#/analytics"],
    ["?view=delivery&session=run%2F42", "#/delivery/session/run%2F42"],
  ])("redirects %s to the private laptop", async (search, fragment) => {
    const response = await open(`/pm/live${search}`);
    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toBe(laptop + fragment);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  });

  it("asks a signed-out visitor to sign in and keeps the delivery destination", async () => {
    getUser.mockResolvedValue({ data: { user: null } });
    const path = "/pm/live?view=delivery&session=abc";
    const response = await open(path);
    const login = new URL(response.headers.get("Location")!);
    expect(login.origin + login.pathname).toBe(hosted + "/login");
    expect(login.searchParams.get("redirect")).toBe(path);
  });

  it.each(["", "invalid", "http://laptop.test.ts.net", "https://public.example", "https://public.example/?host=.ts.net", "https://name:password@laptop.test.ts.net", laptop + "?destination=outside", laptop + "wrong-path"])("shows setup for invalid config %s", async (configured) => {
    vi.stubEnv("PM_TAILSCALE_URL", configured);
    const response = await open("/pm/live");
    expect(response.headers.get("Location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("keeps the static hosted PM dashboard on its own origin", async () => {
    expect((await open("/pm")).headers.get("Location")).toBeNull();
  });

  it("lets the browser navigate even if the worker cached the old PM relay page", () => {
    const register = vi.fn();
    runInNewContext(readFileSync("public/sw.js", "utf8"), {
      self: { location: { origin: hosted }, addEventListener: register }, URL,
    });
    const [, onFetch] = register.mock.calls.find(([name]) => name === "fetch")!;
    for (const path of ["/pm/live", "/pm/live/?ui=legacy"]) {
      const respondWith = vi.fn();
      onFetch({ request: { url: hosted + path, method: "GET", mode: "navigate" }, respondWith });
      expect(respondWith).not.toHaveBeenCalled();
    }
  });
});
