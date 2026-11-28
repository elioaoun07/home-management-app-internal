// R142: what the Windows panel shows about the code PM and its open tabs run.
// The server writes a version record into its private desktop mailbox; the
// panel's controller compares it with the checkout on disk.
import { createHash } from "node:crypto";

/** Identity of one published UI bundle. The served pm.js carries it. */
export function bundleId(bundle) {
  return createHash("sha256").update(bundle.js).update("\0").update(bundle.css).update("\0").update(bundle.room ?? "").digest("hex").slice(0, 12);
}

/** The build an open tab reports when it connects to /api/events. */
export function tabBuild(value) {
  return typeof value === "string" && /^[0-9a-f]{12}$/.test(value) ? value : null;
}

/**
 * @param {null | {started_at?:string, code?:{at:number,path:string|null}|null, app?:{build?:string|null, error?:string|null}, tabs?:{build:string|null}[]}} record
 * @param {null | {at:number, path:string|null}} disk newest server module now
 */
export function versionView(record, disk) {
  // A running desktop server without a record predates version tracking.
  if (!record) return { server: "restart", file: null, since: null, chrome: "unknown", tabs: 0, older: 0, build: null, build_error: null };
  const restart = !!(record.code && disk && disk.at > record.code.at);
  const tabs = Array.isArray(record.tabs) ? record.tabs : [];
  const build = record.app?.build ?? null;
  const older = tabs.filter(tab => !build || tab?.build !== build).length;
  const error = record.app?.error ?? null;
  return {
    server: !record.code || !disk ? "unknown" : restart ? "restart" : "current",
    file: restart ? disk.path : null,
    since: record.started_at ?? null,
    chrome: error ? "build-failed" : !tabs.length ? "none" : older ? "older" : "current",
    tabs: tabs.length,
    older,
    build,
    build_error: error,
  };
}
