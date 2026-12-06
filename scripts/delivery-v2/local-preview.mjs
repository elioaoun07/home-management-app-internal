// DLV-166. Run a Local candidate's dev server for owner UAT.
// The worktree never holds `.env` (assertNoLocalSecrets refuses one): the main
// checkout's values reach only the child's environment, never a file.
import { spawn as nodeSpawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import dotenv from "dotenv";
import { pnpmCommand } from "./local-process.mjs";

/** `next dev` precedence: the first file that sets a key wins. */
export const ENV_FILES = [".env.development.local", ".env.local", ".env.development", ".env"];
const TAIL = 20_000;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, "gu");
const LIVE = ["starting", "ready"];

/** The checkout's env values as `next dev` would load them there. Pure: process.env is untouched. */
export function checkoutEnv(root) {
  const values = {}, loaded = [];
  for (const name of ENV_FILES) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    loaded.push(name);
    for (const [key, value] of Object.entries(dotenv.parse(readFileSync(path)))) if (!(key in values)) values[key] = value;
  }
  return { values, loaded };
}

/** The supervisor's own environment, minus what would mislead a dev server. */
function baseEnv(source = process.env) {
  const env = {};
  for (const [key, value] of Object.entries(source)) if (!/^(?:NODE_ENV|PORT|npm_.*)$/iu.test(key)) env[key] = value;
  return env;
}

/** Free for a dev server: neither the dual-stack nor the IPv4 loopback bind is taken. */
export async function portFree(port) {
  for (const host of [undefined, "127.0.0.1"]) {
    const free = await new Promise(resolve => {
      const server = createServer();
      server.once("error", error => resolve(!["EADDRINUSE", "EACCES"].includes(error.code)));
      server.listen({ port, host, exclusive: true }, () => server.close(() => resolve(true)));
    });
    if (!free) return false;
  }
  return true;
}

/** 2026-12-06: each candidate gets its own origin. A browser keeps its HTTP cache,
 * service worker and storage per origin (host and port), and webpack's development
 * chunks keep the same names from build to build. Served on the origin of the
 * owner's own dev server (3000) or of an earlier candidate, the browser mixed old
 * chunks with new ones: every module failed with "Cannot read properties of
 * undefined (reading 'call')" (HUB-117, 24 errors). Sign-in redirects are relative
 * and cookies ignore the port, so any port works. Never 3000. */
export const PREVIEW_PORTS = Object.freeze({ first: 3100, count: 100 });
/** The candidate's starting slot: the same run and head get the same port while it is free. */
export function previewSlot(key) {
  if (!key) return 0;
  return createHash("sha256").update(String(key)).digest().readUInt16BE(0) % PREVIEW_PORTS.count;
}
export async function choosePort(free = portFree, key = "") {
  const { first, count } = PREVIEW_PORTS, start = previewSlot(key);
  for (let index = 0; index < count; index++) {
    const port = first + ((start + index) % count);
    if (await free(port)) return port;
  }
  throw new Error("preview-no-free-port");
}

export function killTree(pid) {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  else { try { process.kill(-pid, "SIGTERM"); } catch { /* already exited */ } }
}

/** @typedef {{state:"starting"|"ready"|"stopped"|"failed", url:string|null, port:number|null, started_at:string, exit:number|null, tail:string}} PreviewView */
/** @param {{root:string, spawn?:typeof nodeSpawn, choose?:(key:string)=>Promise<number>, command?:()=>string[],
 *   kill?:(pid:number|undefined)=>void, now?:()=>string, env?:NodeJS.ProcessEnv}} options */
export function createPreviews({ root, spawn = nodeSpawn, choose = key => choosePort(portFree, key), command = () => pnpmCommand(),
  kill = killTree, now = () => new Date().toISOString(), env = process.env }) {
  const runs = new Map();
  let hooked = false;
  /** @returns {PreviewView|null} */
  const view = id => {
    const p = runs.get(id);
    return p ? { state: p.state, url: p.url, port: p.port, started_at: p.started_at, exit: p.exit, tail: p.tail.slice(-4000) } : null;
  };
  function stop(id) {
    const p = runs.get(id);
    if (p && LIVE.includes(p.state)) { p.stopping = true; p.state = "stopped"; kill(p.child?.pid); }
    return view(id);
  }
  const stopAll = () => { for (const id of runs.keys()) stop(id); };

  /** One preview at a time; a repeat start for the same run returns it.
   * `key` names the build being served (run and candidate head) and picks its origin. */
  async function start(id, { workspace, key = id }) {
    const live = runs.get(id);
    if (LIVE.includes(live?.state) && live.key === key) return view(id);
    // One preview at a time; a new head of the same run restarts on its own origin.
    for (const other of runs.keys()) stop(other);
    const { values, loaded } = checkoutEnv(root);
    if (!loaded.length) throw new Error("preview-env-missing; the main checkout has no .env");
    // Claimed before any await, so a double click cannot start two servers.
    const p = { state: "starting", key, url: null, port: null, started_at: now(), exit: null, tail: "", child: null, stopping: false };
    runs.set(id, p);
    try {
      const port = await choose(key);
      if (p.stopping) return view(id);
      const [bin, launcher] = command();
      p.port = port; p.url = `http://localhost:${port}`;
      const deps = lstatSync(join(workspace, "node_modules"), { throwIfNoEntry: false });
      // Turbopack fences dependency resolution at the project root. Webpack
      // resolves our private external package junction while keeping .next in
      // the candidate. Preserve custom dev scripts and older ordinary installs.
      const externalNext = deps?.isSymbolicLink() && JSON.parse(readFileSync(join(workspace, "package.json"), "utf8")).scripts?.dev === "next dev --turbopack";
      const devArgs = externalNext ? ["exec", "next", "dev", "--webpack"] : ["dev"];
      const child = spawn(bin, [launcher, ...devArgs, "--port", String(port)], { cwd: workspace, env: { ...baseEnv(env), ...values },
        windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
      p.child = child;
      const take = chunk => {
        p.tail = (p.tail + String(chunk).replace(ANSI, "")).slice(-TAIL);
        if (p.state === "starting" && /\bReady in\b/u.test(p.tail)) p.state = "ready";
      };
      child.stdout?.on("data", take);
      child.stderr?.on("data", take);
      child.on("error", error => { take(`\n${error.message}\n`); if (!p.stopping) p.state = "failed"; });
      child.on("close", code => { p.exit = code; if (!p.stopping) p.state = "failed"; });
      if (!hooked) { hooked = true; process.once("exit", stopAll); }
      return view(id);
    } catch (error) {
      p.state = "failed"; p.tail = String(error.message);
      throw error;
    }
  }
  return { start, stop, stopAll, view };
}
