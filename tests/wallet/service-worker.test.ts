import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const worker = readFileSync("public/sw.js", "utf8");
const origin = "https://wallet.example";
const accountList = "/api/accounts?own=true";
const balance = "/api/accounts/test-wallet/balance";
const paths = [balance, balance + "?v=2", balance + "/events?filter=all", balance + "/check/check-id/explain",
  "/api/drafts?accountId=test-wallet&viewer=owner"];

function loadWorker() {
  const requests = [accountList, ...paths].map((path) => new Request(origin + path));
  const existing = Response.json({ expected_cash: 100 });
  const apiCache = {
    keys: async () => requests,
    put: vi.fn(),
    delete: vi.fn(async () => true),
  };
  const caches = {
    keys: async () => ["api-cache-v1"],
    match: vi.fn(async () => existing),
    open: vi.fn(async () => apiCache),
  };
  const register = vi.fn();
  runInNewContext(worker, {
    URL,
    caches,
    fetch: async () => Response.json({ expected_cash: 110, active_observation: null }),
    clients: { claim: async () => {} },
    self: { location: { origin }, registration: {}, addEventListener: register },
  });
  const handler = (type: string) => register.mock.calls.find(([event]) => event === type)![1];
  return { handler, caches, apiCache, existing };
}

describe("Wallet reads in the installed PWA", () => {
  it("passes fresh balance and receipt requests through even with a pre-upgrade response cached", async () => {
    const { handler, caches, existing } = loadWorker();
    const respondWith = vi.fn();
    for (const path of paths) {
      handler("fetch")({ request: new Request(origin + path, { cache: "no-store" }), respondWith });
    }
    expect(respondWith).not.toHaveBeenCalled();
    expect(caches.match).not.toHaveBeenCalled();
    handler("fetch")({ request: new Request(origin + accountList), respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(existing);
  });

  it("removes old balance and receipt responses on worker upgrade and keeps account-list data", async () => {
    const { handler, apiCache } = loadWorker();
    const waitUntil = vi.fn();
    handler("activate")({ waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(apiCache.delete.mock.calls).toEqual(paths.map((path) => [
      expect.objectContaining({ url: origin + path }),
      { ignoreVary: true },
    ]));
  });
});
