// DLV-183: a Local run starts with the TypeScript incremental state of the last
// run's Seal, so its own Seal typecheck only rechecks what changed since then.
//
// tsc writes `tsconfig.tsbuildinfo` with paths relative to the worktree. Every
// run's dependencies live in its own private folder (`local-storage.mjs#prepare`),
// so the one path prefix that differs between runs is that folder; everything
// else (`./src/...`) is the same. tsc trusts nothing in the file blindly: a file
// whose content hash differs is rechecked, and another TypeScript version
// ignores the file. A wrong or stale cache costs time, never a missed error.
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const BUILD_INFO = "tsconfig.tsbuildinfo";
const CACHE = "tsbuildinfo.json";
// tsc stores canonical paths: lowercased where the file system ignores case.
const LOWER = process.platform === "win32" || process.platform === "darwin";

/** The worktree's dependency folder, written the way tsc writes it into the build info. */
export function modulesPrefix(workspace, lower = LOWER) {
  let path = relative(workspace, realpathSync(join(workspace, "node_modules"))).split(sep).join("/");
  if (!path.startsWith("../")) path = "./" + path;
  return lower ? path.toLowerCase() : path;
}

function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.tmp`;
  try { writeFileSync(temp, text); renameSync(temp, file); }
  finally { rmSync(temp, { force: true }); }
}

function readInfo(text) {
  const info = JSON.parse(text);
  if (!info || !Array.isArray(info.fileNames) || typeof info.version !== "string") throw new Error("not a TypeScript build info");
  return info;
}

export const hasTypecheckCache = cacheDir => existsSync(join(cacheDir, CACHE));

/** Keep this worktree's build info for the next run. Returns whether one was kept. */
export function saveTypecheckCache({ workspace, cacheDir, lower = LOWER }) {
  const source = join(workspace, BUILD_INFO);
  if (!existsSync(source)) return false;
  const info = readInfo(readFileSync(source, "utf8"));
  mkdirSync(cacheDir, { recursive: true });
  writeAtomic(join(cacheDir, CACHE), JSON.stringify({ modules: modulesPrefix(workspace, lower), info }));
  return true;
}

/** Give a fresh worktree the last kept build info, moved onto its own dependency folder. */
export function seedTypecheckCache({ workspace, cacheDir, lower = LOWER }) {
  const target = join(workspace, BUILD_INFO), cached = join(cacheDir, CACHE);
  if (existsSync(target)) return { seeded: false, reason: "present" };
  if (!existsSync(cached)) return { seeded: false, reason: "empty" };
  const { modules: from, info: raw } = JSON.parse(readFileSync(cached, "utf8"));
  const info = readInfo(JSON.stringify(raw));
  if (typeof from !== "string" || !from) throw new Error("typecheck cache has no dependency folder");
  const to = modulesPrefix(workspace, lower);
  let moved = 0;
  info.fileNames = info.fileNames.map(name => {
    if (typeof name !== "string" || (name !== from && !name.startsWith(from + "/"))) return name;
    moved++;
    return to + name.slice(from.length);
  });
  writeAtomic(target, JSON.stringify(info));
  return { seeded: true, files: info.fileNames.length, moved };
}
