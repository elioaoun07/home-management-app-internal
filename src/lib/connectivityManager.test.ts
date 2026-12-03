import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  isReallyOnline,
  markOffline,
  probeNow,
  startProbing,
  stopProbing,
} from "./connectivityManager";
import { RequestTimeoutError, safeFetch } from "./safeFetch";

function responseAfter(delay: number, status = 200) {
  return (_url: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(
        () => resolve(new Response(null, { status })),
        delay,
      );
      init?.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        },
        { once: true },
      );
    });
}

describe("connectivity monitoring", () => {
  const browser = new EventTarget();

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", browser);
    vi.stubGlobal("navigator", { onLine: true });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null)));
    await probeNow();
  });

  afterEach(() => {
    stopProbing();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("shares one health request across concurrent timeout probes and the background timer", async () => {
    const fetch = vi.fn(responseAfter(2_000));
    vi.stubGlobal("fetch", fetch);
    startProbing();
    await vi.advanceTimersByTimeAsync(4_000);

    const first = probeNow();
    const second = probeNow();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps the app online when a slow origin answers after the short probe budget", async () => {
    const fetch = vi.fn(responseAfter(4_000));
    vi.stubGlobal("fetch", fetch);
    const result = probeNow();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(isReallyOnline()).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    const overlapping = probeNow();
    await vi.advanceTimersByTimeAsync(4_000);
    await expect(Promise.all([result, overlapping])).resolves.toEqual([
      true,
      true,
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("detects a silent, sustained outage and recovers on a healthy response", async () => {
    vi.stubGlobal("fetch", vi.fn(responseAfter(60_000)));
    const result = probeNow();
    await vi.advanceTimersByTimeAsync(11_000);
    await expect(result).resolves.toBe(false);
    expect(isReallyOnline()).toBe(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null)));
    await expect(probeNow()).resolves.toBe(true);
  });

  it("coalesces a burst of timed-out writes while another write and the health check still succeed", async () => {
    const health = vi.fn(responseAfter(4_000));
    const write = responseAfter(5_000);
    vi.stubGlobal("fetch", (url: RequestInfo | URL, init?: RequestInit) =>
      url === "/api/health" ? health(url, init) : write(url, init),
    );
    const slow = safeFetch("/api/test-write", {
      method: "POST",
      timeoutMs: 8_000,
    });
    const burst = Array.from({ length: 4 }, () =>
      expect(
        safeFetch("/api/test-write", { method: "POST", timeoutMs: 100 }),
      ).rejects.toBeInstanceOf(RequestTimeoutError),
    );
    await vi.advanceTimersByTimeAsync(3_100);
    await Promise.all(burst);
    expect(isReallyOnline()).toBe(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect((await slow).ok).toBe(true);
    expect(isReallyOnline()).toBe(true);
    expect(health).toHaveBeenCalledTimes(2);
  });

  it("does not change connectivity or resume an offline queue on an HTTP error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 503 })),
    );
    await expect(probeNow()).resolves.toBe(true);
    markOffline();
    await expect(probeNow()).resolves.toBe(false);
  });

  it("recovers after a genuine disconnect on a network slower than the initial probe budget", async () => {
    markOffline();
    const fetch = vi.fn(responseAfter(7_000));
    vi.stubGlobal("fetch", fetch);
    const recovery = probeNow();
    await vi.advanceTimersByTimeAsync(7_000);
    await expect(recovery).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("applies an explicit disconnect immediately even when an earlier successful response arrives late", async () => {
    startProbing();
    vi.stubGlobal("fetch", vi.fn(responseAfter(1_000)));
    const stale = probeNow();
    browser.dispatchEvent(new Event("offline"));
    expect(isReallyOnline()).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(stale).resolves.toBe(false);
  });

  it("cancels the delayed startup and reconnect checks on cleanup", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    startProbing();
    browser.dispatchEvent(new Event("online"));
    stopProbing();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).not.toHaveBeenCalled();
  });
});
