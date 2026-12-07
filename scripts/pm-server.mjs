// scripts/pm-server.mjs
// Live, interactive PM Command Center server (zero dependencies — Node built-ins).
//   pnpm pm            -> start + open browser at http://127.0.0.1:4317
//   pnpm pm --no-open  -> start without opening a browser
//   pnpm pm --lan      -> also listen on the LAN (phone access; trusted Wi-Fi only)
//   PM_PORT=5000 pnpm pm  (or --port=5000, --host=0.0.0.0, PM_HOST=…)
// The Supabase phone relay is suspended. Old launch flags still start local PM.
//
// Serves the shared React cockpit and Library. Static export is built separately.
// Reads PM markdown LIVE from disk
// and exposes a small REST API so checkboxes, moves, renames, reorders, creates and
// deletes write straight back to the .md files. Bound to localhost only.

import { exec } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  watch,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadDotenv } from "dotenv";

import {
  appendUnderHeading,
  computeRenumber,
  fileStub,
  isNumbered,
  nextPrefix,
  resolveInside,
  sanitizeBaseName,
  stripNumPrefix,
  toggleCheckbox,
  moveCheckboxUnderHeading,
  setAcceptance,
} from "./pm/mutations.mjs";
import { archiveItem, masterBookRel, monthlySweep, restoreSnapshots } from "./pm/archive.mjs";
import { phoneRouteAllowed, pmRequestAccess, tailscaleConfig } from "./pm/net.mjs";
import { createPhonePmCommands, isCampaignChecklist, plainPmPath, publishedPhoneSource } from "./pm/phone-pm.mjs";
import { readSourceFile } from "./pm/scan.mjs";
import { readLibraryRecord } from "./pm/library-record.mjs";
import { createSnapshotReader, readPlanningCorpus } from "./pm/snapshot.mjs";
import { createAppWatcher } from "./pm/app-build.mjs";
import { appAsset, buildAppShell } from "./pm/app-shell.mjs";
import { routeHealth } from "./pm/health.mjs";
import { createDesktopLifecycle, deliveryRestartBlocker, validDesktopId } from "./pm/desktop-lifecycle.mjs";
import { assertExpectedCheckbox, assertRestoreCurrent, guardUndo } from "./pm/write-guards.mjs";
import { createRollupsSnapshotBuilder } from "./pm/bridge.mjs";
import { createDrivePublisher, readDeliveryFromStore, resolveDriveRoot } from "./pm/drive-publish.mjs";
import { createServerCodeWatch, newestServerCode } from "./pm/server-code.mjs";
import { tabBuild } from "./pm/desktop-version.mjs";
import { syncEraIssues } from "./pm/era-issues.mjs";
import { syncUatFeedback } from "./pm/uat-feedback.mjs";
import { FEEDBACK_UNDO_MS, listUat, readImportStatus } from "./delivery-v2/uat.mjs";
import {
  createDeliveryContext,
  performPendingWritebacks,
  routeDelivery,
  sessionIdFromWatchPath,
} from "./delivery/server-routes.mjs";
import { createDeliveryV2Context, routeDeliveryV2 } from "./delivery-v2/service.mjs";
import { readDispatchMode } from "./delivery-v2/entry.mjs";
import { authenticateLocal, issuePairingCode } from "./delivery-v2/local-auth.mjs";
import { observePlanningProgress, routePlanning } from "./pm/planning.mjs";
import { createCockpitReader } from "./pm/cockpit-reader.mjs";
import { routeCockpitRescan } from "./pm/cockpit-route.mjs";
import { captureDeliverySnapshot } from "./os/ingest/delivery-snapshot.mjs";

loadDotenv({ path: ".env" });

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const PM_REL = join("ERA Notes", "10 - Project Management");
const PM_DIR = join(ROOT, PM_REL);
const ASSET_DIR = join(__dirname, "pm", "assets");
const ASSET_TYPES = {
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
  ".js": "text/javascript; charset=utf-8",
};
const deliveryCtx = createDeliveryContext({ ROOT, PM_DIR, PM_REL });
// V2 S1.4. The store opens on first use, so an installation that never switches
// to v2 dispatch never grows one. `deliver` is built from
// `.delivery/v2/execution-policy.json` on first use and is null until the owner
// authorizes one — until then the deliver route refuses, unchanged. The chosen
// executor (Claude or Codex) is read per request from `.delivery/v2/executor.json`
// and is never defaulted here. Origins are accepted per-loopback rather than
// per-port because `listen` retries upward when 4317 is taken, so the port this
// process ends up on is not known here.

// ---- CLI args ----
const argv = process.argv.slice(2);
const noOpen = argv.includes("--no-open");
const portArg = argv.find((a) => a.startsWith("--port="));
const PORT = parseInt(
  portArg ? portArg.slice(7) : process.env.PM_PORT || "4317",
  10,
);
const hostArg = argv.find((a) => a.startsWith("--host="));
const HOST = hostArg
  ? hostArg.slice(7)
  : process.env.PM_HOST || (argv.includes("--lan") ? "0.0.0.0" : "127.0.0.1");
const LAN_MODE = !["127.0.0.1", "localhost", "::1"].includes(HOST);
const tailscale = tailscaleConfig({ url: process.env.PM_TAILSCALE_URL, login: process.env.PM_TAILSCALE_LOGIN, host: HOST });
const privateOrigins = tailscale ? [tailscale.origin] : [];
const deliveryV2Ctx = createDeliveryV2Context({ ROOT, pmRel: PM_REL, allowedOrigins: privateOrigins });
const cockpitReader=createCockpitReader({root:ROOT,onChange:()=>broadcastCockpit(),
  readDeliverySnapshot:()=>captureDeliverySnapshot(deliveryV2Ctx.passiveStore())});
const desktopInstance = process.env.PM_DESKTOP_INSTANCE;
if (desktopInstance !== undefined && (!validDesktopId(desktopInstance) || LAN_MODE)) {
  throw new Error("PM desktop requires a valid instance ID and a loopback host.");
}
// R142: the server modules this process loaded, for the desktop panel's "Restart needed".
const startedAt = new Date().toISOString();
let loadedCode = null;
if (desktopInstance) { try { loadedCode = newestServerCode(ROOT); } catch { loadedCode = null; } }
let desktop = null;
const snapshotReader = createSnapshotReader({ root: ROOT, pmDir: PM_DIR, pmRel: PM_REL });
const buildPlanningData = () => readPlanningCorpus(PM_DIR);

// One-way Google Drive mirror of PM docs + delivery status (scripts/pm/drive-publish.mjs).
// Reads only; failures are logged and retried, never thrown into a request or the delivery path.
const DRIVE_ROOT = resolveDriveRoot();
const drive = DRIVE_ROOT
  ? createDrivePublisher({
      root: ROOT,
      pmDir: PM_DIR,
      docsDir: join(ROOT, "docs"),
      vaultDir: join(ROOT, "ERA Notes"),
      driveRoot: DRIVE_ROOT,
      readDelivery: () =>
        deliveryV2Ctx.hasStore()
          ? readDeliveryFromStore(deliveryV2Ctx.store, {
              requests: deliveryV2Ctx.stewardRequests(),
              localSummaries: rows => deliveryV2Ctx.local.list(rows, { drive: true }),
            })
          : { available: false, reason: "no-store", runs: [], requests: [] },
      readRollups: () => createRollupsSnapshotBuilder({ PM_DIR }).buildRollupsSnapshot(),
      // Local UAT records, read without the supervisor; the mirror never writes them.
      readUat: () => listUat({ root: ROOT, importStatus: readImportStatus({ root: ROOT }) }).handovers,
      statePath: join(ROOT, ".pm", "drive-publish.json"),
      // Whether this PM process predates its own server code on disk.
      readServer: createServerCodeWatch({ root: ROOT }),
      log: console.log,
    })
  : null;
const driveSchedule = (reason) => drive?.schedule(reason);

// ---- helpers ----
function pmRel(abs) {
  return relative(PM_DIR, abs).replace(/\\/g, "/");
}
function listDirMd(absDir) {
  return existsSync(absDir)
    ? readdirSync(absDir).filter((n) => /\.md$/i.test(n))
    : [];
}
function uniqueName(absDir, base) {
  if (!existsSync(join(absDir, base))) return base;
  const isMd = /\.md$/i.test(base);
  const stem = isMd ? base.slice(0, -3) : base;
  const ext = isMd ? ".md" : "";
  let i = 2;
  let cand;
  do {
    cand = stem + " (" + i + ")" + ext;
    i++;
  } while (existsSync(join(absDir, cand)));
  return cand;
}
function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Build the live data payload (md bodies inline; source bodies fetched lazily).
async function buildData() {
  const data = await snapshotReader.read();
  return { ...data, cockpit: cockpitReader.read() };
}

// ---- mutation operations (throw {status,msg} on failure) ----
function fail(status, msg) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

function opToggle(b) {
  const abs = resolveInside(PM_DIR, b.file);
  if (!existsSync(abs)) throw fail(404, "file not found");
  const raw = readFileSync(abs, "utf8");
  assertExpectedCheckbox(raw, b.cbidx, b.expectLine, { required: true, expectId: b.expectId });
  const r = toggleCheckbox(raw, b.cbidx, b.expectState);
  if (!r.ok) throw fail(409, r.reason);
  writeFileSync(abs, r.raw, "utf8");
  return { ok: true, raw: r.raw, state: r.state, line: r.line, undo: [{ path: b.file, raw }] };
}

function opMove(b) {
  const fromAbs = resolveInside(PM_DIR, b.from);
  const toDirAbs = resolveInside(PM_DIR, b.toDir || "");
  if (!existsSync(fromAbs)) throw fail(404, "source not found");
  if (!existsSync(toDirAbs) || !statSync(toDirAbs).isDirectory())
    throw fail(400, "target is not a folder");
  const st = statSync(fromAbs);
  // guard: don't move a folder into itself / a descendant
  if (st.isDirectory()) {
    const a =
      toDirAbs + (toDirAbs.endsWith("\\") || toDirAbs.endsWith("/") ? "" : "/");
    if (
      a.startsWith(fromAbs + "/") ||
      a.startsWith(fromAbs + "\\") ||
      toDirAbs === fromAbs
    ) {
      throw fail(400, "cannot move a folder into itself");
    }
  }
  if (dirname(fromAbs) === toDirAbs) return { ok: true, unchanged: true }; // already there
  const baseName = basename(fromAbs);
  let destName = baseName;
  if (st.isFile()) {
    if (listDirMd(toDirAbs).some(isNumbered)) {
      const np = nextPrefix(listDirMd(toDirAbs));
      destName =
        np + " - " + stripNumPrefix(baseName.replace(/\.md$/i, "")) + ".md";
    }
  }
  destName = uniqueName(toDirAbs, destName);
  renameSync(fromAbs, join(toDirAbs, destName));
  return { ok: true, path: pmRel(join(toDirAbs, destName)) };
}

function opRename(b) {
  const abs = resolveInside(PM_DIR, b.path);
  if (!existsSync(abs)) throw fail(404, "not found");
  const dir = dirname(abs);
  const oldBase = basename(abs);
  const st = statSync(abs);
  let clean = sanitizeBaseName(b.name);
  if (!clean) throw fail(400, "invalid name");
  let newBase;
  if (st.isFile()) {
    clean = clean.replace(/\.md$/i, "");
    const m = oldBase.match(/^(\d+)\s*-+\s*/);
    newBase =
      m && !isNumbered(clean) ? m[1] + " - " + clean + ".md" : clean + ".md";
  } else {
    newBase = clean;
  }
  if (newBase === oldBase) return { ok: true, path: pmRel(abs) };
  newBase = uniqueName(dir, newBase);
  renameSync(abs, join(dir, newBase));
  return { ok: true, path: pmRel(join(dir, newBase)) };
}

function opReorder(b) {
  const dirAbs = resolveInside(PM_DIR, b.dir || "");
  const order = Array.isArray(b.order) ? b.order : [];
  order.forEach((name) => {
    if (typeof name !== "string" || name.includes("/") || name.includes("\\"))
      throw fail(400, "bad name");
    if (!existsSync(join(dirAbs, name))) throw fail(404, "missing: " + name);
  });
  const ops = computeRenumber(order);
  const before = new Map(order.map(name => [name, readFileSync(join(dirAbs,name),"utf8")]));
  // two-phase temp rename to avoid collisions within the permutation
  ops.forEach((o, i) =>
    renameSync(join(dirAbs, o.from), join(dirAbs, "__pmtmp_" + i + "__")),
  );
  ops.forEach((o, i) =>
    renameSync(join(dirAbs, "__pmtmp_" + i + "__"), join(dirAbs, o.to)),
  );
  const paths = [...new Set([...order,...ops.map(op=>op.to)])];
  return { ok: true, changed: ops.length, undo: paths.map(name=>({path:pmRel(join(dirAbs,name)),raw:before.get(name) ?? null})) };
}

function opCreate(b) {
  const dirAbs = resolveInside(PM_DIR, b.dir || "");
  if (!existsSync(dirAbs)) mkdirSync(dirAbs, { recursive: true });
  let clean = sanitizeBaseName(b.name);
  if (!clean) throw fail(400, "invalid name");
  if (b.kind === "folder") {
    clean = uniqueName(dirAbs, clean);
    mkdirSync(join(dirAbs, clean));
    return { ok: true, path: pmRel(join(dirAbs, clean)), kind: "folder" };
  }
  let stem = clean.replace(/\.md$/i, "");
  let fname;
  if (listDirMd(dirAbs).some(isNumbered) && !isNumbered(stem)) {
    fname = nextPrefix(listDirMd(dirAbs)) + " - " + stem + ".md";
  } else {
    fname = stem + ".md";
  }
  fname = uniqueName(dirAbs, fname);
  writeFileSync(join(dirAbs, fname), fileStub(stripNumPrefix(stem)), "utf8");
  return { ok: true, path: pmRel(join(dirAbs, fname)), kind: "file" };
}

function opDelete(b) {
  const abs = resolveInside(PM_DIR, b.path);
  if (!existsSync(abs)) throw fail(404, "not found");
  if (abs === PM_DIR) throw fail(400, "refusing to delete root");
  const trash = join(PM_DIR, ".trash");
  mkdirSync(trash, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = join(trash, stamp + "__" + basename(abs));
  renameSync(abs, dest);
  return { ok: true, trashed: pmRel(dest) };
}

function opAppend(b) {
  const abs = resolveInside(PM_DIR, b.file);
  if (!existsSync(abs)) throw fail(404, "file not found");
  const line = String(b.line == null ? "" : b.line);
  if (!line.trim()) throw fail(400, "empty line");
  const raw = readFileSync(abs, "utf8");
  const headingRe = b.afterHeading
    ? new RegExp("^#{1,6}\\s+" + escapeRe(b.afterHeading), "i")
    : /\u0000$^/;
  const out = appendUnderHeading(raw, headingRe, line);
  writeFileSync(abs, out, "utf8");
  return { ok: true, raw: out, undo: [{ path: b.file, raw }] };
}

// DLV-189: UAT sends the item back to Spec: its Acceptance lines change, guarded by the list the run started from.
function opSetAcceptance(b) {
  const campaign = String(b.campaign || "");
  if (!campaign || /[\\/]/.test(campaign) || campaign.startsWith(".")) throw fail(400, "invalid campaign");
  const rel = existsSync(resolveInside(PM_DIR, campaign)) ? masterBookRel(PM_DIR, campaign) : null;
  if (!rel) throw fail(404, "Master Book not found");
  const abs = resolveInside(PM_DIR, rel);
  const raw = readFileSync(abs, "utf8");
  const result = setAcceptance(raw, b.id, b.expected, b.lines);
  if (!result.ok) throw fail(409, result.reason);
  writeFileSync(abs, result.raw, "utf8");
  return { ok: true, path: rel, criteria: b.lines.length, undo: [{ path: rel, raw }] };
}

function opMoveTask(b) {
  const lane = String(b.toHeading || "");
  if (!["Now", "Next", "Later"].includes(lane)) throw fail(400, "invalid lane");
  const abs = resolveInside(PM_DIR, b.file);
  if (!existsSync(abs)) throw fail(404, "file not found");
  const raw = readFileSync(abs, "utf8");
  assertExpectedCheckbox(raw, b.cbidx, b.expectLine, { required: true, expectId: b.expectId });
  const result = moveCheckboxUnderHeading(raw, b.cbidx, lane, b.expectLine);
  if (!result.ok) throw fail(409, result.reason);
  writeFileSync(abs, result.raw, "utf8");
  return {
    ok: true,
    raw: result.raw,
    fromHeading: result.fromHeading,
    toHeading: result.toHeading,
    undo: [{ path: b.file, raw }],
  };
}

// Ship / Discard: a checklist item leaves the queue and becomes a dated stamp
// elsewhere (Master Book › Shipped Log, or _Archive/Cancelled Log.md). Both
// return `undo` snapshots the client hands straight back to `restore`.
const ARCHIVE_CTX = { pmDir: PM_DIR, repoRoot: ROOT, pmRelFromRoot: PM_REL.replace(/\\/g, "/") };

function opShip(b) {
  assertExpectedCheckbox(readFileSync(resolveInside(PM_DIR, b.file), "utf8"), b.cbidx, b.expectLine, { required: true, expectId: b.expectId });
  return archiveItem({ ...ARCHIVE_CTX, file: b.file, cbidx: b.cbidx, mode: "ship" });
}
function opDiscard(b) {
  assertExpectedCheckbox(readFileSync(resolveInside(PM_DIR, b.file), "utf8"), b.cbidx, b.expectLine, { required: true, expectId: b.expectId });
  return archiveItem({ ...ARCHIVE_CTX, file: b.file, cbidx: b.cbidx, mode: "discard", reason: b.reason });
}
function opRestore(b) {
  const snapshots = Array.isArray(b.snapshots) ? b.snapshots : [];
  if (!snapshots.length) throw fail(400, "nothing to restore");
  for (const snapshot of snapshots) resolveInside(PM_DIR, snapshot.path); // path-traversal guard
  assertRestoreCurrent(PM_DIR, snapshots);
  return restoreSnapshots(PM_DIR, snapshots);
}

const MUTATIONS = {
  toggle: opToggle,
  ship: opShip,
  discard: opDiscard,
  restore: opRestore,
  move: opMove,
  rename: opRename,
  reorder: opReorder,
  create: opCreate,
  delete: opDelete,
  append: opAppend,
  "move-task": opMoveTask,
  "set-acceptance": opSetAcceptance,
};

function mutatePm(op, body) {
  suppressUntil = Date.now() + 700;
  const result = guardUndo(PM_DIR, MUTATIONS[op](body));
  broadcast(); // The filesystem watch is muted; notify all open views explicitly.
  return result;
}
const phonePm = createPhonePmCommands(PM_DIR, { run: mutatePm });

// ---- SSE live-reload (fs.watch -> debounced broadcast) ----
const sseClients = new Set();
let suppressUntil = 0;
let watchTimer = null;
function observeSprints() {
  // This is the explicit-write / filesystem-watcher path. GET /api/data remains
  // read-only; changes made from CLI/chat are observed here, without backdating.
  try { observePlanningProgress({ root: ROOT, pmDir: PM_DIR, data: buildPlanningData() }); }
  catch (error) { console.error("[pm] sprint observation failed:", error.message); }
}
let eraSyncing = null;
/** One sync at a time; a change to the Hub & ERA files reloads open views. */
function runEraIssueSync() {
  if (!eraSyncing) {
    suppressUntil = Date.now() + 700;
    eraSyncing = syncEraIssues({ PM_DIR })
      .then((result) => {
        if (result.imported.length) broadcast();
        return result;
      })
      .finally(() => {
        eraSyncing = null;
      });
  }
  return eraSyncing;
}
let uatSyncing = null;
/**
 * R77 — submitted UAT "Needs changes" feedback becomes linked campaign work. Runs
 * once at startup, after the corpus is readable; it only writes work items.
 */
function runUatFeedbackSync() {
  if (!uatSyncing) {
    suppressUntil = Date.now() + 700;
    uatSyncing = syncUatFeedback({ root: ROOT, pmDir: PM_DIR })
      .then((result) => {
        if (result.imported?.length || result.amended?.length) broadcast();
        return result;
      })
      .finally(() => {
        uatSyncing = null;
      });
  }
  return uatSyncing;
}
function broadcast() {
  snapshotReader.invalidate();
  observeSprints();
  for (const res of sseClients) {
    try {
      res.write("data: reload\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
  driveSchedule("pm");
}
function broadcastUi(onlyOlder = false) {
  const current = appWatcher?.status().build ?? null;
  for (const res of sseClients) {
    if (onlyOlder && res.pmTab?.build === current) continue;
    try {
      res.write("event: ui\ndata: rebuild\n\n");
    } catch {
      sseClients.delete(res);
    }
  }
}

// Derived OS observations refresh local views only. They must not enter the PM
// document observation or Drive publication paths used by explicit PM writes.
function broadcastCockpit() {
  for(const res of sseClients){
    try{res.write("data: reload\n\n");}catch{sseClients.delete(res);}
  }
}
try {
  watch(PM_DIR, { recursive: true }, () => {
    snapshotReader.invalidate();
    if (Date.now() < suppressUntil) return; // ignore our own writes
    clearTimeout(watchTimer);
    watchTimer = setTimeout(broadcast, 250);
  });
} catch {
  // recursive watch unsupported on this platform — manual refresh still works.
}
// Establish observed-now coverage for an already-started sprint after restart.
// This explicit startup worker is separate from every HTTP read path.
setImmediate(observeSprints);

let appWatcher;
try {
  appWatcher = await createAppWatcher(() => broadcastUi(), () => desktop?.versionChanged());
} catch (error) {
  throw new Error(`PM UI build failed. Run pnpm install, then retry. ${error.message}`);
}

// ---- Delivery SSE (named `event: delivery` frames on the same connection) ----
// Second debounced watcher over `.delivery/sessions/`, wrapped in the same
// try/catch fallback as the PM watcher (doc 2 §6). Deliberately does NOT set
// `suppressUntil` — the Accept-writeback checkbox tick should trigger the
// normal PM `data: reload` for every open dashboard.
const deliveryDirty = new Set();
let deliveryWatchTimer = null;
function broadcastDelivery() {
  try {
    performPendingWritebacks(deliveryCtx);
  } catch {
    // best-effort; a failed writeback attempt is retried on the next tick
  }
  const sessionIds = Array.from(deliveryDirty);
  deliveryDirty.clear();
  for (const sessionId of sessionIds) {
    const frame = `event: delivery\ndata: ${JSON.stringify({ sessionId })}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  }
  driveSchedule("delivery");
}
try {
  mkdirSync(deliveryCtx.SESSIONS_DIR, { recursive: true });
  performPendingWritebacks(deliveryCtx); // catch up on any pending writeback from before a restart
  watch(deliveryCtx.SESSIONS_DIR, { recursive: true }, (eventType, filename) => {
    const sessionId = sessionIdFromWatchPath(filename);
    if (sessionId) deliveryDirty.add(sessionId);
    clearTimeout(deliveryWatchTimer);
    deliveryWatchTimer = setTimeout(broadcastDelivery, 250);
  });
} catch {
  // recursive watch unsupported on this platform — delivery UI falls back to manual refresh.
}

// ---- HTTP plumbing ----
function sendJson(res, status, obj, extraHeaders = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > 5_000_000) {
        reject(fail(413, "payload too large"));
        req.destroy();
        return;
      }
      data += c;
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

let activeRequests = 0;
let restarting = false;
const server = createServer(async (req, res) => {
  if (restarting) return sendJson(res, 503, { error: "PM is restarting" });
  activeRequests++;
  try {
    const access = pmRequestAccess({ headers: req.headers, method: req.method, peer: req.socket.remoteAddress, lan: LAN_MODE, tailscale });
    if (!access) return sendJson(res, 403, { error: "forbidden host, origin or identity" });
    const phone = access === "tailscale";
    const u = new URL(req.url, "http://127.0.0.1");
    const path = u.pathname;
    if (phone) {
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
      if (!phoneRouteAllowed(req.method, path)) return sendJson(res, 403, { error: "desktop-only" });
    }

    if (req.method === "GET" && path === "/") {
      const html = buildAppShell({ phone });
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      return res.end(html);
    }

    if (req.method === "GET" && path.startsWith("/app/assets/")) {
      const asset = appAsset(path, appWatcher.current());
      if (!asset) return sendJson(res, 404, { error: "not found" });
      res.writeHead(200, { "Content-Type": asset.type, "Cache-Control": "no-store" });
      return res.end(asset.body);
    }
    if (routeHealth(req, res)) return;

    if (
      req.method === "GET" &&
      (path.startsWith("/assets/") || path === "/sw.js" || path === "/manifest.webmanifest")
    ) {
      const rel =
        path === "/sw.js" ? "sw.js"
        : path === "/manifest.webmanifest" ? "pm.webmanifest"
        : path.slice("/assets/".length);
      let abs;
      try {
        abs = resolveInside(ASSET_DIR, rel);
      } catch {
        return sendJson(res, 400, { error: "bad path" });
      }
      if (!existsSync(abs) || !statSync(abs).isFile())
        return sendJson(res, 404, { error: "not found" });
      res.writeHead(200, {
        "Content-Type": ASSET_TYPES[extname(abs).toLowerCase()] || "application/octet-stream",
        "Cache-Control": "no-store",
      });
      return res.end(readFileSync(abs));
    }

    if (req.method === "GET" && path === "/api/data") {
      return sendJson(res, 200, await buildData());
    }

    if (req.method === "GET" && path === "/api/source") {
      const rel = u.searchParams.get("path") || "";
      if (phone && !publishedPhoneSource(ROOT, rel, (await snapshotReader.read()).sourceKeys))
        return sendJson(res, 404, { error: "not embedded" });
      const src = readSourceFile(ROOT, rel);
      if (!src) return sendJson(res, 404, { error: "not embedded" });
      return sendJson(res, 200, src);
    }

    if (req.method === "GET" && path === "/api/library/record") {
      const record = await readLibraryRecord(PM_DIR, u.searchParams.get("campaign"), u.searchParams.get("id"));
      return sendJson(res, 200, record);
    }

    if (req.method === "GET" && path === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write("retry: 2000\n\n");
      // The tab names the bundle it runs, so the desktop panel can flag an older one.
      res.pmTab = { build: tabBuild(u.searchParams.get("build")), since: new Date().toISOString() };
      sseClients.add(res);
      desktop?.versionChanged();
      req.on("close", () => { sseClients.delete(res); desktop?.versionChanged(); });
      return;
    }

    if (req.method === "POST" && path === "/api/delivery/v2/cockpit/rescan") {
      let body;
      try { body = JSON.parse(await readBody(req)); }
      catch { return sendJson(res, 400, { error: "invalid json" }); }
      const result = await routeCockpitRescan({ root: ROOT, reader: cockpitReader,
        headers: req.headers, body,
        loopbackPeer: access === "desktop" });
      return sendJson(res, result.status, result.json);
    }

    if (path.startsWith("/api/delivery/")) {
      let body = {};
      if (req.method === "POST") {
        const raw = await readBody(req);
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          return sendJson(res, 400, { error: "invalid json" });
        }
      }
      // V2 S1.4. Checked before the V1 router so the two surfaces cannot collide
      // on a path, and given the raw headers — the Origin/Sec-Fetch-Site checks
      // are the reason loopback binding alone is not the authentication story.
      if (path.startsWith("/api/delivery/v2/")) {
        if (phone && req.method === "POST" && path !== "/api/delivery/v2/session/pair") {
          const auth = authenticateLocal({ root: ROOT, headers: req.headers, allowedOrigins: privateOrigins });
          if (!auth.ok) return sendJson(res, auth.status, { error: auth.refusal.code, detail: auth.refusal.detail });
          if (auth.kind !== "browser") return sendJson(res, 403, { error: "paired-owner-browser-required" });
          if (path.startsWith("/api/delivery/v2/pm/"))
            return sendJson(res, 200, phonePm(path.slice("/api/delivery/v2/pm/".length), body, auth.session_id));
        }
        if (phone) {
          const selectedFile = req.method === "GET" ? u.searchParams.get("file") : body?.file;
          const starting = req.method === "POST" && (path.endsWith("/deliver") || path.endsWith("/local") && body?.action === "start");
          if ((selectedFile || starting) && !(isCampaignChecklist(selectedFile) && plainPmPath(PM_DIR, selectedFile)))
            return sendJson(res, 400, { error: "Choose a campaign checklist" });
        }
        if (path === "/api/delivery/v2/planning" && req.method === "POST") {
          const result = routePlanning({ headers: req.headers, body }, { root: ROOT, pmDir: PM_DIR, data: buildPlanningData(), allowedOrigins: phone ? privateOrigins : [] });
          if (result.status === 200) broadcast();
          return sendJson(res, result.status, result.json);
        }
        const v2 = await routeDeliveryV2(
          { method: req.method, path, query: u.searchParams, body, headers: req.headers,
            loopbackPeer: access === "desktop", privatePhone: phone },
          deliveryV2Ctx,
        );
        // A recorded UAT result, sign-off or report changes the mirrored status.
        // DLV-193: a sign-off starts preparing that run's merge in the background.
        if (v2 && req.method === "POST" && path === "/api/delivery/v2/uat" && v2.status === 200) {
          driveSchedule("delivery");
          if (deliveryV2Ctx.hasStore()) deliveryV2Ctx.local.prepareSigned().catch(() => {});
        }
        // DLV-194: a flag at Review becomes a follow-up item once its undo window has passed.
        if (v2 && req.method === "POST" && path === "/api/delivery/v2/local" && body?.action === "flag" && v2.status === 200) {
          driveSchedule("delivery");
          setTimeout(() => { runUatFeedbackSync().catch(() => {}); }, FEEDBACK_UNDO_MS + 5_000).unref();
        }
        if (v2) return sendJson(res, v2.status, v2.json, v2.headers || {});
        return sendJson(res, 404, { error: "unknown delivery route" });
      }
      const result = await routeDelivery(
        { method: req.method, path, query: u.searchParams, body },
        deliveryCtx,
      );
      if (result) return sendJson(res, result.status, result.json);
      return sendJson(res, 404, { error: "unknown delivery route" });
    }

    // R72 — pull ERA chat reports into Hub & ERA (the Sprints "Refresh" button).
    if (req.method === "POST" && path === "/api/era-issues/sync") {
      const result = await runEraIssueSync();
      return sendJson(res, result.ok ? 200 : 502, result);
    }

    if (req.method === "POST" && path.startsWith("/api/")) {
      const op = path.slice(5);
      if (!Object.hasOwn(MUTATIONS, op)) return sendJson(res, 404, { error: "unknown op" });
      const raw = await readBody(req);
      let body;
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return sendJson(res, 400, { error: "invalid json" });
      }
      return sendJson(res, 200, mutatePm(op, body));
    }

    if (path === "/favicon.ico") {
      const icon = join(ASSET_DIR, "pm-192.png");
      if (existsSync(icon)) {
        res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
        return res.end(readFileSync(icon));
      }
      res.writeHead(204);
      return res.end();
    }

    sendJson(res, 404, { error: "not found" });
  } catch (err) {
    const status = err && err.status ? err.status : 500;
    sendJson(res, status, { error: String((err && err.message) || err) });
  } finally {
    activeRequests--;
  }
});

function startDesktopControls(port) {
  desktop = createDesktopLifecycle({
    dir: join(ROOT, ".pm", "desktop"), instance: desktopInstance, port, phone: Boolean(tailscale),
    describe: () => ({
      started_at: startedAt,
      code: loadedCode,
      app: appWatcher.status(),
      tabs: [...sseClients].map(res => res.pmTab ?? { build: null, since: null }),
    }),
    reloadTabs: () => broadcastUi(true),
    blocker() {
      if (activeRequests) return "PM is handling a request. Try again in a moment.";
      if (eraSyncing || uatSyncing || drive?.isBusy()) return "PM is syncing. Try again in a moment.";
      return deliveryRestartBlocker(deliveryV2Ctx);
    },
    shutdown() {
      // Admission and the idle check run in the same event-loop turn.
      restarting = true;
      drive?.stop();
      cockpitReader.stop();
      server.close();
      for (const client of sseClients) client.end();
      server.closeAllConnections();
      void appWatcher.dispose().finally(() => process.exit(0));
    },
  });
  process.once("exit", desktop.stop);
}

function openBrowser(url) {
  const cmd =
    process.platform === "win32"
      ? 'start "" "' + url + '"'
      : process.platform === "darwin"
        ? 'open "' + url + '"'
        : 'xdg-open "' + url + '"';
  exec(cmd, () => {});
}

function listen(port, attemptsLeft) {
  server.once("error", (e) => {
    if (e.code === "EADDRINUSE" && attemptsLeft > 0) {
      listen(port + 1, attemptsLeft - 1);
    } else {
      console.error("Server error:", e.message);
      process.exit(1);
    }
  });
  server.listen(port, HOST, () => {
    const url = "http://127.0.0.1:" + port + "/";
    console.log("PM Command Center  →  " + url);
    if (LAN_MODE) {
      for (const addrs of Object.values(networkInterfaces())) {
        for (const a of addrs || []) {
          if (a.family === "IPv4" && !a.internal)
            console.log("      on your LAN  →  http://" + a.address + ":" + port + "/");
        }
      }
      console.log(
        "  ⚠ LAN mode: the write API and delivery controls are reachable by any device on this network. Use only on trusted Wi-Fi.",
      );
    }
    console.log("Watching: " + PM_DIR);
    // V2 commands need a paired browser. The code is printed only here, in the
    // owner's terminal when this installation uses V2 or the private phone.
    if (tailscale || readDispatchMode({ root: ROOT }).mode === "v2") {
      try {
        const pairing = issuePairingCode({ root: ROOT });
        console.log("Delivery pairing code: " + pairing.code + " (10 minutes; `pnpm pm:pair` for another)");
      } catch (error) {
        console.log("[delivery-v2] pairing code unavailable: " + String((error && error.message) || error));
      }
    }
    console.log("Press Ctrl+C to stop.");
    // DLV-193: a signed-off Local run whose merge was never prepared, or was interrupted, resumes now.
    if (deliveryV2Ctx.hasStore()) deliveryV2Ctx.local.prepareSigned()
      .then((started) => { if (started.length) console.log("[delivery] preparing merge for " + started.join(", ")); })
      .catch(() => {});
    // R72 — reports filed from the ERA chat while away land in Hub & ERA now.
    // R77 — owner UAT feedback follows, never beside it: both write campaign files.
    runEraIssueSync()
      .then((r) => {
        if (!r.ok) console.log("[era-issues] skipped: " + r.error);
        else if (r.imported.length) console.log("[era-issues] imported " + r.imported.map((i) => i.workId).join(", "));
      })
      .catch(() => {})
      .then(() => runUatFeedbackSync())
      .then((r) => {
        if (!r.ok) console.log("[uat-feedback] skipped: " + r.error);
        for (const item of r.imported) console.log("[uat-feedback] imported " + item.workId + " (" + item.campaign + ")");
        for (const item of r.amended) console.log("[uat-feedback] updated " + item.workId);
        for (const item of r.blocked) console.log("[uat-feedback] blocked " + item.thread_id + ": " + item.cause);
      })
      .catch((error) => console.log("[uat-feedback] skipped: " + (error?.message || error)));
    if (drive) {
      console.log("[pm-drive] mirroring to " + DRIVE_ROOT);
      drive.schedule("startup");
      // Run state also changes in the supervisor store (no file event): a cheap status-only poll.
      setInterval(() => drive.schedule("poll"), 15_000).unref();
      try {
        watch(join(ROOT, "docs"), () => drive.schedule("pm"));
      } catch {
        // docs/ changes are picked up by the next PM change or restart
      }
      try {
        // The whole vault mirrors to "04 - ERA Notes". Dot-folders (.obsidian editor state) are not
        // published, so their constant churn must not trigger passes.
        watch(join(ROOT, "ERA Notes"), { recursive: true }, (_event, filename) => {
          if (filename && /(?:^|[\\/])\./u.test(String(filename))) return;
          drive.schedule("pm");
        });
      } catch {
        // vault changes are picked up by the next PM change or restart
      }
    }
    if (argv.includes("--bridge") || process.env.PM_BRIDGE === "1") {
      console.log("[pm-bridge] Phone sync is suspended. Local PM is running.");
    }
    if (desktopInstance) startDesktopControls(port);
    if (!noOpen) openBrowser(url);
  });
}

// Monthly checklist sweep (_Conventions §2): on the first boot of each calendar
// month, every ticked `[x]` item is moved into its campaign's Shipped Log with
// its git-derived completion date and deleted from the checklist. Guarded by a
// stamp in `.pm/archive-stamp.json`, and reversible with `pnpm pm:archive --undo`.
try {
  const sweep = monthlySweep(ARCHIVE_CTX);
  if (sweep?.swept.length) {
    console.log(`Monthly sweep: archived ${sweep.swept.length} shipped item(s) into their Master Books.`);
    for (const entry of sweep.swept) console.log("  " + entry.campaign + "  " + entry.stamp);
    console.log("  Undo with: pnpm pm:archive --undo");
  }
  for (const error of sweep?.errors || []) console.error(`  ! sweep skipped ${error.campaign}: ${error.error}`);
} catch (error) {
  console.error("Monthly sweep failed (checklists untouched):", error.message);
}

listen(PORT, desktopInstance || tailscale ? 0 : 10);
