// scripts/pm/scan.mjs
// Shared filesystem scanning for the PM dashboard (static build + live server).
// Zero dependencies — Node built-ins only.

import { existsSync, lstatSync, realpathSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

// Directories never walked (trash, anything hidden, and the PM archive).
// `_Archive/` holds superseded PM docs (frozen FABLED layers, retired audits). It stays in
// git for history/grep but is invisible to every PM tool: board, static build, bridge, lint.
const SKIP_DIR = /^\.|^_Archive$/;

/** Directory facts for Library file operations, including empty folders. */
export function walkDirectories(dir, base = "") {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (!entry.isDirectory() || entry.isSymbolicLink() || SKIP_DIR.test(entry.name)) return [];
    const rel = base + entry.name;
    return [rel, ...walkDirectories(join(dir,entry.name), rel + "/")];
  });
}

// Explicit read-only history projection. The archive is never traversed or
// added to files/tasks/search; this one canonical receipt feeds Outcomes only.
export function readCancelledLog(pmDir) {
  const path = join(realpathSync(pmDir), "_Archive", "Cancelled Log.md");
  return existsSync(path) && realpathSync(path) === path ? readFileSync(path, "utf8") : "";
}

/**
 * Recursively collect every .md file under `dir`.
 * Returns [{ relPath, raw, mtimeMs, absDir }] with POSIX-style relPaths.
 */
export function walk(dir, base = "") {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (SKIP_DIR.test(entry)) continue; // skip .trash, .git, _Archive, etc.
      out.push(...walk(full, base + entry + "/"));
    } else if (st.isFile() && /\.md$/i.test(entry)) {
      out.push({
        relPath: base + entry,
        raw: readFileSync(full, "utf8"),
        mtimeMs: st.mtimeMs,
        absDir: dir,
      });
    }
  }
  return out;
}

const TEXT_EXTS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".sql",
  ".css",
  ".scss",
  ".json",
  ".html",
  ".htm",
  ".xml",
  ".sh",
  ".bash",
  ".yml",
  ".yaml",
]);
const MAX_SRC_BYTES = 140000;

// Pull every `](href)` link target and `` `inline code` `` token out of a doc.
function candidatesFrom(raw) {
  const set = new Set();
  raw.replace(/\]\((<[^>]+>|[^)\s]+)\)/g, (m, h) => {
    set.add(h);
    return m;
  });
  raw.replace(/`([^`\n]+)`/g, (m, c) => {
    set.add(c);
    return m;
  });
  return set;
}

// Resolve a candidate string to an absolute repo path, or null if it isn't a path.
function candAbs(cand, absDir, root) {
  let c = cand.trim().replace(/^<|>$/g, "");
  const lm = c.match(/:(\d+)(-\d+)?$/);
  if (lm) c = c.slice(0, c.length - lm[0].length); // drop :line / :line-line
  if (!c || /\s/.test(c) || /^https?:|^mailto:|^#/.test(c) || /\.md$/i.test(c))
    return null;
  if (!c.includes("/")) return null;
  return /^(src|migrations|scripts|public|docs|ERA Notes)\//i.test(c)
    ? join(root, c)
    : resolve(absDir, c);
}

/**
 * Find every source file referenced by the docs and (optionally) read its code.
 * @param {Array} files  output of walk()
 * @param {string} root  repo root absolute path
 * @param {{ keysOnly?: boolean }} [opts]  keysOnly skips reading file bodies (server lazy-load)
 * @returns {Object} map of repoRelPath -> { code, truncated }  (code is "" when keysOnly)
 */
export function collectSources(files, root, opts = {}) {
  const keysOnly = !!opts.keysOnly;
  const sources = {};
  const checked = new Set();
  function addSource(rel, abs) {
    if (sources[rel]) return;
    if (keysOnly) {
      sources[rel] = { code: "", truncated: false };
      return;
    }
    let code = readFileSync(abs, "utf8");
    let truncated = false;
    if (code.length > MAX_SRC_BYTES) {
      code = code.slice(0, MAX_SRC_BYTES);
      truncated = true;
    }
    sources[rel] = { code, truncated };
  }
  for (const f of files) {
    for (const cand of candidatesFrom(f.raw)) {
      const abs = candAbs(cand, f.absDir, root);
      if (!abs || !TEXT_EXTS.has(extname(abs).toLowerCase()) || checked.has(abs)) continue;
      checked.add(abs);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;
      const rel = relative(root, abs).replace(/\\/g, "/");
      if (rel.startsWith("..")) continue; // outside the repo
      addSource(rel, abs);
    }
  }
  return sources;
}

/**
 * Read a single referenced source file on demand (server preview panel).
 * Validates the extension and truncates large files. Returns null if missing/disallowed.
 */
export function readSourceFile(root, repoRel) {
  const abs = resolve(root, repoRel);
  const rel = relative(root, abs).replace(/\\/g, "/");
  if (rel.startsWith("..")) return null; // outside the repo
  if (!TEXT_EXTS.has(extname(abs).toLowerCase())) return null;
  if (!existsSync(abs)) return null;
  let st;
  try {
    st = statSync(abs);
  } catch {
    return null;
  }
  if (!st.isFile()) return null;
  let code = readFileSync(abs, "utf8");
  let truncated = false;
  if (code.length > MAX_SRC_BYTES) {
    code = code.slice(0, MAX_SRC_BYTES);
    truncated = true;
  }
  return { code, truncated };
}
