// DLV-186: the facts a supervisor needs from a host check, parsed from its
// recorded output. Raw output never leaves the laptop; only these counts,
// test names and Gym case ids do, and the caller credential-scans them.

const ANSI = /\u001b\[[\d;]*m/gu;
const MAX_NAMES = 20;

/** "Test Files  1 failed | 387 passed | 3 skipped (391)" → {failed:1, passed:387, skipped:3, total:391} */
function counts(line) {
  const out = {};
  for (const [, n, kind] of line.matchAll(/(\d+) (passed|failed|skipped|todo)/gu)) out[kind] = Number(n);
  const total = /\((\d+)\)\s*$/u.exec(line);
  if (total) out.total = Number(total[1]);
  return out;
}

/** The ERA Gym's printed report: fast-path misses, unrecorded replays and the plan decision. */
export function gymSummary(text) {
  const lines = text.replace(ANSI, "").split(/\r?\n/u);
  const misses = [];
  let unrecorded = null, decision = null, reported = false;
  for (const line of lines) {
    const miss = /^\s*B ✗ (\S+) "(.*)" → (\S+)/u.exec(line);
    if (miss) { misses.push({ id: miss[1], turn: miss[2].slice(0, 160), outcome: miss[3] }); continue; }
    const missing = /not recorded \(([^)]*)\)/u.exec(line);
    if (missing) { unrecorded = missing[1]; reported = true; continue; }
    const decided = /Decision \(plan §7\):\s*([^*]+)/u.exec(line);
    if (decided) { decision = decided[1].trim(); reported = true; }
  }
  if (!reported && !misses.length) return null;
  // The misses print after the report, so a visible report line means the list is whole.
  return { misses, unrecorded, decision, complete: reported };
}

/**
 * @param {{name:string, exit?:number|null, error?:string|null, stdout?:string, stderr?:string, reused?:string,
 *   started_at?:string, finished_at?:string}} check
 */
export function summarizeCheck(check) {
  const text = `${check.stdout || ""}\n${check.stderr || ""}`.replace(ANSI, "");
  const lines = text.split(/\r?\n/u);
  const started = Date.parse(check.started_at || ""), finished = Date.parse(check.finished_at || "");
  /** @type {Record<string, any>} */
  const summary = {
    reused: check.reused === "seal-hook" || check.reused === "seal-hook-related" ? check.reused : null,
    duration_s: Number.isFinite(started) && Number.isFinite(finished) && finished >= started ? Math.round((finished - started) / 1000) : null,
  };
  if (check.name === "test") {
    summary.scope = check.reused === "seal-hook-related" ? "related" : "full";
    const files = lines.find(line => /^\s*Test Files\s/u.test(line));
    const tests = lines.find(line => /^\s*Tests\s+\d/u.test(line));
    summary.files = files ? counts(files) : null;
    summary.tests = tests ? counts(tests) : null;
    summary.none_related = lines.some(line => /^Related tests: none|No test files found/u.test(line));
    summary.failed = [...new Set(lines.map(line => /^\s*FAIL\s+(.+?)\s*$/u.exec(line)?.[1]).filter(Boolean))].slice(0, MAX_NAMES);
    summary.gym = gymSummary(text);
  }
  if (check.name === "lint") {
    const problems = lines.map(line => /✖ \d+ problems? \((\d+) errors?, (\d+) warnings?\)/u.exec(line)).find(Boolean);
    summary.lint = problems ? { errors: Number(problems[1]), warnings: Number(problems[2]) } : check.exit === 0 ? { errors: 0, warnings: 0 } : null;
  }
  if (check.name === "typecheck") {
    const errors = lines.filter(line => /error TS\d+:/u.test(line));
    summary.typescript_errors = errors.length;
    summary.first_errors = errors.slice(0, 10).map(line => line.trim().slice(0, 240));
  }
  return summary;
}
