// Shared reachability for the sync indicator, mutation preflight and offline queue.
const PROBE_URL = "/api/health";
const PROBE_TIMEOUT_MS = 3_000;
const CONFIRM_TIMEOUT_MS = 8_000;
const ONLINE_PROBE_INTERVAL = 30_000;
const OFFLINE_PROBE_INTERVAL = 5_000;
const CONNECTIVITY_EVENT = "connectivity-changed";

let online = typeof navigator === "undefined" || navigator.onLine !== false;
let started = false;
let probeTimer: ReturnType<typeof setTimeout> | undefined;
let probeInFlight: Promise<boolean> | undefined;
// A disconnect (or provider cleanup) supersedes any outstanding health response.
let generation = 0;

export function isReallyOnline(): boolean {
  return online;
}

function scheduleProbe(
  delay = online ? ONLINE_PROBE_INTERVAL : OFFLINE_PROBE_INTERVAL,
) {
  clearTimeout(probeTimer);
  if (started) {
    probeTimer = setTimeout(() => void probeNow(), delay);
  }
}

function setOnline(next: boolean) {
  if (online === next) return;
  online = next;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CONNECTIVITY_EVENT, { detail: { online } }),
    );
  }
}

/** An explicit browser disconnect or confirmed network failure takes effect immediately. */
export function markOffline(): void {
  generation++;
  probeInFlight = undefined;
  setOnline(false);
  scheduleProbe();
}

/** undefined means no response arrived. HTTP errors still establish reachability,
 * but only a healthy response should restart an offline queue. */
async function healthResponse(
  timeoutMs: number,
): Promise<Response | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(PROBE_URL, {
      method: "HEAD",
      signal: controller.signal,
      cache: "no-store",
    });
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function verifyReachability(atGeneration: number): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    setOnline(false);
    return false;
  }

  let response = await healthResponse(
    online ? PROBE_TIMEOUT_MS : CONFIRM_TIMEOUT_MS,
  );
  if (!response && online && atGeneration === generation) {
    // A busy origin can miss the short probe while a burst of writes completes.
    // Give a separate network request time to distinguish congestion from loss.
    response = await healthResponse(CONFIRM_TIMEOUT_MS);
  }
  if (atGeneration === generation) {
    if (!response) setOnline(false);
    else if (response.ok) setOnline(true);
  }
  return online;
}

/** All callers, including background polling, share the entire verification. */
export function probeNow(): Promise<boolean> {
  if (!probeInFlight) {
    const atGeneration = generation;
    probeInFlight = verifyReachability(atGeneration).finally(() => {
      if (atGeneration === generation) {
        probeInFlight = undefined;
        scheduleProbe();
      }
    });
  }
  return probeInFlight;
}

function handleBrowserOnline() {
  scheduleProbe(500);
}

export function startProbing(): void {
  if (started) return;
  started = true;
  if (typeof window !== "undefined") {
    window.addEventListener("online", handleBrowserOnline);
    window.addEventListener("offline", markOffline);
  }
  // Avoid competing with critical data fetches on cold launch.
  scheduleProbe(5_000);
}

export function stopProbing(): void {
  started = false;
  clearTimeout(probeTimer);
  generation++;
  probeInFlight = undefined;
  if (typeof window !== "undefined") {
    window.removeEventListener("online", handleBrowserOnline);
    window.removeEventListener("offline", markOffline);
  }
}
