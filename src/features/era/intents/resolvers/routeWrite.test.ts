import { afterEach, expect, it, vi } from "vitest";
import { routeWrite, type RouteWriteSpec } from "./routeWrite";

vi.mock("@/lib/connectivityManager", () => ({
  isReallyOnline: () => true,
  probeNow: vi.fn(async () => true),
}));

const id = "11111111-1111-4111-8111-111111111111";
const create: RouteWriteSpec = {
  call: { url: "/api/items", method: "POST", body: { type: "task", title: "Mop", is_chore: true } },
  pickId: (json) => (json as { item: { id: string } }).item.id,
  artifact: { entity: "reminder", action: "created", title: "Mop" },
  reply: "Added",
  idKey: "itemId",
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function delayedReceipt(delayMs: number) {
  const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => resolve(Response.json({ item: { id }, completion: { status: "complete" } })), delayMs);
    init.signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

it("accepts the first local item receipt after a cold compile without sending another create", async () => {
  vi.useFakeTimers();
  vi.stubEnv("NODE_ENV", "development");
  const fetch = delayedReceipt(59_000);
  const result = routeWrite(create);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(await result).toMatchObject({ ok: true, metadata: { itemId: id }, artifacts: [{ id }] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([
  ["development", "/api/items", "POST", 75_000],
  ["production", "/api/items", "POST", 8_000],
  ["development", "/api/items/other", "DELETE", 8_000],
  ["development", "/api/catalogue", "POST", 8_000],
] as const)("uses the bounded %s deadline for %s %s", async (mode, url, method, deadline) => {
  vi.useFakeTimers();
  vi.stubEnv("NODE_ENV", mode);
  const fetch = delayedReceipt(deadline + 1);
  const result = routeWrite({ ...create, call: { url, method } });
  await vi.advanceTimersByTimeAsync(deadline - 1);
  expect(fetch.mock.calls[0][1].signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  const reply = await result;
  expect(reply.ok).toBe(false);
  expect(reply.artifacts).toBeUndefined();
  if (url === "/api/items") expect(reply.metadata).toEqual({ completion: "unknown" });
  expect(fetch).toHaveBeenCalledTimes(1);
});
