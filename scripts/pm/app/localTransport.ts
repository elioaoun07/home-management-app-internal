// Local transport: the views served by `pnpm pm`, talking to the Node server on
// this machine. Same requests the app always made, now behind the transport seam.
import { RequestTimeoutError, safeFetch } from "@/lib/safeFetch";
import { isReallyOnline, probeNow, startProbing } from "@/lib/connectivityManager";
import { PendingCommand, PmError, RefusedCommand, type ConnectionState, type Transport, type TransportEvent } from "./transport";
import type { Snapshot, UatHandover, UatSummary, V2Assessment, V2Queue, V2Allowances, V2TestGate, V2Session, V2Readiness } from "./types";

function refusalText(payload: Record<string, unknown>, status: number) {
  const first = Array.isArray(payload.refusals) ? (payload.refusals[0] as Record<string, unknown> | undefined) : undefined;
  const detail = payload.detail ?? first?.detail;
  const code = payload.error ?? first?.code;
  if (typeof detail === "string" && detail) return detail;
  if (typeof code === "string" && code) return code.replace(/-/gu, " ");
  return `Request failed (${status})`;
}

const firstRefusal = (payload: Record<string, unknown>) =>
  Array.isArray(payload.refusals) ? String((payload.refusals[0] as Record<string, unknown> | undefined)?.code ?? "") : String(payload.error ?? "");

export function createLocalTransport(): Transport {
  const tailscale = typeof document !== "undefined" &&
    document.querySelector('meta[name="pm-access"]')?.getAttribute("content") === "tailscale";
  // Every V2 read and command carries the session cookie (HttpOnly, set by the
  // server) and the CSRF token the server derives from it.
  let csrf: string | null = null;
  let sessionLost = false;
  const listeners = new Set<(event: TransportEvent) => void>();
  const emit = (event: TransportEvent) => listeners.forEach((listener) => listener(event));
  let lastAck: ConnectionState["lastAck"] = { at: null, state: null };

  function authFailure(payload: Record<string, unknown>, status: number, sentCsrf: string | null) {
    const code = firstRefusal(payload);
    if ((status === 401 || status === 403) && csrf === sentCsrf) {
      csrf = null;
      if (code === "local-session-required" && !sessionLost) {
        sessionLost = true;
        emit({ type: "session", session: { paired: false, actor: null, csrf: null } });
      }
    }
    return new PmError(code === "local-session-required" ? "Pair this browser to view Delivery." : refusalText(payload, status), status, code);
  }

  async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
    if (path.startsWith("/api/delivery/v2/local/")) return v2Read<T>(path, signal);
    const response = await fetch(path, { headers: { Accept: "application/json" }, signal });
    const payload = await response.json();
    if (!response.ok) throw new PmError(payload.error || `Request failed (${response.status})`, response.status);
    return payload;
  }

  async function post<T>(path: string, body: unknown, timeoutMs = 60000): Promise<T> {
    const phoneEdit = tailscale && ["toggle", "move-task", "ship", "discard", "restore", "append"].includes(path);
    const pairedWrite = path === "planning" || phoneEdit;
    if (pairedWrite && !csrf) await v2Session();
    const sentCsrf = csrf;
    let response: Response;
    try {
      // The paired browser cookie is scoped to /api/delivery/v2. Keep sprint
      // writes under that prefix so the browser sends it with the CSRF token.
      const url = phoneEdit ? `/api/delivery/v2/pm/${path}` : path === "planning" ? "/api/delivery/v2/planning" : `/api/${path}`;
      response = await safeFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...(pairedWrite && csrf ? { "x-era-csrf": csrf } : {}) },
        body: JSON.stringify(body),
        timeoutMs,
      });
    } catch (error) {
      const commandId = body && typeof body === "object" && "command_id" in body ? String(body.command_id) : "";
      if (path === "planning" && commandId && error instanceof RequestTimeoutError) throw new PendingCommand(commandId, "unknown");
      throw error;
    }
    const payload = await response.json();
    if (pairedWrite && !response.ok) throw authFailure(payload, response.status, sentCsrf);
    if (!response.ok) throw new PmError(payload.error || payload.refusals?.[0]?.detail || `Request failed (${response.status})`, response.status);
    return payload;
  }

  async function v2Session(signal?: AbortSignal): Promise<V2Session> {
    const session = await read<V2Session>("/api/delivery/v2/session", signal);
    csrf = session.csrf;
    if (session.paired) sessionLost = false;
    return session;
  }

  async function v2Read<T>(path: string, signal?: AbortSignal): Promise<T> {
    if (!csrf) await v2Session(signal);
    const sentCsrf = csrf;
    const response = await fetch(path, { headers: { Accept: "application/json", ...(csrf ? { "x-era-csrf": csrf } : {}) }, credentials: "same-origin", signal });
    const payload = await response.json();
    if (!response.ok) {
      throw authFailure(payload, response.status, sentCsrf);
    }
    return payload;
  }

  async function commandStatus<T>(commandId: string): Promise<T> {
    const receipt = await v2Read<{ recorded: boolean; outcome: T & { ok?: boolean } }>("/api/delivery/v2/command?id=" + encodeURIComponent(commandId));
    if (!receipt.recorded || !receipt.outcome) throw new PendingCommand(commandId, "unknown");
    if (receipt.outcome.ok === false) throw new RefusedCommand(refusalText(receipt.outcome as Record<string, unknown>, 409), 409, receipt.outcome as Record<string, unknown>);
    return receipt.outcome;
  }

  return {
    capabilities: { kind: "local", tailscale, planWrites: true, sprintWrites: true, eraSync: !tailscale, capture: true, v1Launch: !tailscale, v1Detail: !tailscale, v2: true, pairing: true, apply: true, referenceTools: false },

    start() {
      startProbing();
      const connectivity = () => emit({ type: "connection" });
      window.addEventListener("connectivity-changed", connectivity);
      // The served pm.js names its build; the desktop panel compares it with the server's (R142).
      const build = (globalThis as { __PM_BUILD__?: unknown }).__PM_BUILD__;
      const source = new EventSource("/api/events" + (typeof build === "string" ? "?build=" + encodeURIComponent(build) : ""));
      let interrupted = false;
      source.onerror = () => {
        if (!interrupted) void probeNow();
        interrupted = true;
      };
      source.onopen = () => {
        const recovering = interrupted;
        interrupted = false;
        void probeNow().then(online => {
          if (recovering && online && source.readyState === EventSource.OPEN) connectivity();
        });
      };
      source.onmessage = () => emit({ type: "data" });
      source.addEventListener("delivery", () => emit({ type: "delivery" }));
      source.addEventListener("ui", () => emit({ type: "ui" }));
      return () => {
        source.close();
        window.removeEventListener("connectivity-changed", connectivity);
      };
    },

    reconnect: probeNow,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    connection() {
      return { online: isReallyOnline(), bridge: { state: "local", seenAt: null }, lastAck, worker: { state: "local", detail: null }, stale: false, savedAt: null };
    },

    async snapshot(signal?: AbortSignal): Promise<Snapshot> {
      const response = await fetch("/api/data", { headers: { Accept: "application/json" }, signal });
      if (!response.ok) throw new PmError("Project unavailable", response.status);
      const data = await response.json();
      if (!Array.isArray(data.files)) throw new PmError("Project response is incomplete", 502);
      return { ...data, offline: response.headers.get("x-pm-offline") === "1", cachedAt: response.headers.get("x-pm-cached-at") };
    },

    v1Runs: (signal) => read("/api/delivery/sessions", signal),
    dispatchMode: (signal) => read("/api/delivery/v2/mode", signal),
    mutate: (op, body) => post(op, body),
    read,
    post: (path, body, timeoutMs) => post(path, body, timeoutMs),
    v2Session,

    async v2Pair(code: string): Promise<V2Session> {
      const response = await safeFetch("/api/delivery/v2/session/pair", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ code }),
        timeoutMs: 15000,
      });
      const payload = await response.json();
      if (!response.ok) throw new PmError(refusalText(payload, response.status), response.status);
      csrf = payload.csrf;
      sessionLost = false;
      emit({ type: "session", session: payload });
      return payload;
    },

    v2Runs: (signal) => v2Read("/api/delivery/v2/runs", signal),
    v2Run: (id, signal) => v2Read("/api/delivery/v2/run?id=" + encodeURIComponent(id), signal),
    v2Executors: (signal) => read("/api/delivery/v2/executors", signal),
    v2Queue: async (signal) => (await v2Read<{ queue: V2Queue | null }>("/api/delivery/v2/queue", signal)).queue,
    v2TestGate: async (signal) => (await v2Read<{ gate: V2TestGate | null }>("/api/delivery/v2/test-gate", signal)).gate,
    v2Allowances: async (signal) => (await v2Read<{ allowances: V2Allowances | null }>("/api/delivery/v2/allowances", signal)).allowances,
    v2Uat: (signal) => v2Read<{ handovers: UatSummary[] }>("/api/delivery/v2/uat", signal),
    v2UatOne: (id, signal) => v2Read<{ handover: UatHandover }>("/api/delivery/v2/uat?id=" + encodeURIComponent(id), signal),
    v2UatItem: (campaign, id, signal) => v2Read("/api/delivery/v2/uat?campaign=" + encodeURIComponent(campaign) + "&work_id=" + encodeURIComponent(id), signal),
    v2Readiness: (selection, signal) => {
      const query = new URLSearchParams(Object.entries(selection).filter((entry): entry is [string, string] => entry[1] !== null));
      return read<V2Readiness>("/api/delivery/v2/readiness?" + query, signal);
    },
    v2Assess: (file, id, signal) =>
      v2Read<V2Assessment>("/api/delivery/v2/assess?file=" + encodeURIComponent(file) + "&id=" + encodeURIComponent(id), signal),

    async v2CommandStatus<T>(commandId: string): Promise<T> {
      try { return await commandStatus<T>(commandId); }
      catch (error) {
        if (error instanceof PmError && error.status === 404) throw new PendingCommand(commandId, "unknown");
        throw error;
      }
    },

    async v2Command<T>(path: string, body: Record<string, unknown>, timeoutMs = 60000): Promise<T> {
      if (!csrf) await v2Session();
      const command_id = String(body.command_id || "");
      if (command_id && !(path === "control" && body.action === "refresh-readiness")) {
        try {
          return await commandStatus<T>(command_id);
        } catch (error) {
          if (!(error instanceof PmError && error.status === 404)) throw error;
        }
      }
      let response: Response;
      const sentCsrf = csrf;
      try {
        response = await safeFetch(`/api/delivery/v2/${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json", ...(csrf ? { "x-era-csrf": csrf } : {}) },
          credentials: "same-origin",
          body: JSON.stringify(body),
          timeoutMs,
        });
      } catch (error) {
        // A timeout is latency: the server may still be running this command.
        if (command_id) throw new PendingCommand(command_id, "unknown");
        throw error;
      }
      let payload;
      try { payload = await response.json(); }
      catch (error) { if (command_id) throw new PendingCommand(command_id, "unknown"); throw error; }
      if (!response.ok) {
        const failure = authFailure(payload, response.status, sentCsrf);
        // The same id is still running on the server: not a failure.
        if (command_id && (firstRefusal(payload) === "command-without-recorded-outcome" ||
          (path === "local" && payload.error === "local-launch-pending" && payload.command_id === command_id))) {
          throw new PendingCommand(command_id, "acknowledged");
        }
        lastAck = { at: new Date().toISOString(), state: "refused" };
        if (response.status >= 500 && command_id) throw new PendingCommand(command_id, "unknown");
        throw new RefusedCommand(failure.message, response.status, payload);
      }
      lastAck = { at: new Date().toISOString(), state: "done" };
      return payload;
    },

    v1SessionHref: (sessionId) => tailscale ? null : `#/delivery/session/${encodeURIComponent(sessionId)}`,
  };
}
