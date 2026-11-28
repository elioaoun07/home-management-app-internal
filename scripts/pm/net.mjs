import { V2_COMMAND_TYPES } from "./relay-shared.mjs";
// Host-header validation for pm-server (DNS-rebinding guard).
// Pure and dependency-free so it is unit-testable (tests/pm-server-net.test.ts).

const PRIVATE_HOST_RE =
  /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/;

/**
 * Decide whether a request's Host header is acceptable.
 * Localhost forms always pass; RFC1918 private addresses pass only in LAN
 * mode, so exposing the server to the network never opens it to DNS-rebinding
 * from public hostnames.
 * @param {string|undefined} hostHeader raw Host header (may include :port)
 * @param {{lan?: boolean}} [options]
 */
export function hostAllowed(hostHeader, { lan = false } = {}) {
  const raw = String(hostHeader || "");
  if (!raw) return true; // parity with the historical guard: missing Host passes
  const end = raw.indexOf("]");
  const host = raw.startsWith("[")
    ? raw.slice(1, end > 0 ? end : raw.length) // "[::1]:4317" -> "::1"
    : raw.split(":")[0];
  if (["127.0.0.1", "localhost", "::1"].includes(host)) return true;
  return lan && PRIVATE_HOST_RE.test(host);
}

export function tailscaleConfig({ url, login, host }) {
  if (!url && !login) return null;
  if (!["127.0.0.1", "localhost", "::1"].includes(host))
    throw new Error("Private PM requires a loopback listener.");
  const parsed = URL.parse(url || "");
  if (!parsed || parsed.protocol !== "https:" || !parsed.hostname.endsWith(".ts.net") ||
      parsed.origin !== String(url).replace(/\/$/u, "") || !login || !/^[!-~]+$/u.test(login))
    throw new Error("Set PM_TAILSCALE_URL to the exact private HTTPS origin and PM_TAILSCALE_LOGIN to its owner's login.");
  return { origin: parsed.origin, host: parsed.host, login };
}

const loopback = (address) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(address);

/** Serve preserves Host and sets X-Forwarded-Host/Proto and the login itself.
 * Classify proxied traffic first: even a request with a localhost Host must
 * never inherit the desktop's permissions via a proxy's loopback connection.
 * @param {{headers:Record<string,unknown>,method:string,peer?:string,lan?:boolean,tailscale?:ReturnType<typeof tailscaleConfig>}} input
 */
export function pmRequestAccess({ headers, method, peer, lan = false, tailscale = null }) {
  const forwarded = Object.keys(headers).some(key => key === "forwarded" ||
    key.startsWith("x-forwarded-") || key.startsWith("tailscale-"));
  if (forwarded || (tailscale && headers.host === tailscale.host)) {
    if (!tailscale || !loopback(peer) || headers.host !== tailscale.host ||
        headers["x-forwarded-host"] !== tailscale.host || headers["x-forwarded-proto"] !== "https" ||
        headers["tailscale-user-login"] !== tailscale.login || "tailscale-funnel-request" in headers ||
        headers.authorization) return null;
    if ((headers.origin || method !== "GET" && method !== "HEAD") && headers.origin !== tailscale.origin) return null;
    if (method === "POST" && headers["sec-fetch-site"] && headers["sec-fetch-site"] !== "same-origin") return null;
    return "tailscale";
  }
  if (!hostAllowed(headers.host, { lan })) return null;
  if (method === "POST" && (headers.origin && headers.origin !== "http://" + headers.host ||
      headers["sec-fetch-site"] && !["none", "same-origin"].includes(headers["sec-fetch-site"]))) return null;
  return loopback(peer) ? "desktop" : "lan";
}

const PHONE_READS = new Set([
  "/", "/favicon.ico", "/sw.js", "/manifest.webmanifest", "/api/health", "/api/data",
  "/api/source", "/api/library/record", "/api/events", "/api/delivery/sessions",
  ...["session", "mode", "executor", "executors", "readiness", "runs", "run", "run/events",
    "assess", "command", "queue", "test-gate", "allowances", "uat",
    "local/start-plan", "local/readiness", "local/run", "local/activity", "local/comparison"
  ].map(route => "/api/delivery/v2/" + route),
]);
export const phonePmOperations = new Set(["toggle", "move-task", "ship", "discard", "restore", "append"]);

export function phoneRouteAllowed(method, path) {
  if (method === "HEAD") return path === "/api/health";
  if (method === "GET") return PHONE_READS.has(path) || path.startsWith("/app/assets/") || path.startsWith("/assets/");
  if (method !== "POST") return false;
  if (path.startsWith("/api/delivery/v2/pm/")) return phonePmOperations.has(path.slice("/api/delivery/v2/pm/".length));
  if (Object.values(V2_COMMAND_TYPES).some(route => path === "/api/delivery/v2/" + route)) return true;
  return ["/api/delivery/v2/session/pair", "/api/delivery/v2/session/revoke",
    "/api/delivery/v2/planning", "/api/delivery/v2/local"].includes(path);
}
