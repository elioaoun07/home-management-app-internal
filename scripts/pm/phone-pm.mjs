import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import { CANCELLED_LOG, masterBookRel } from "./archive.mjs";
import { resolveInside } from "./mutations.mjs";
import { phonePmOperations } from "./net.mjs";

const refusal = message => Object.assign(new Error(message), { status: 403 });
const checklist = /^[A-Za-z][A-Za-z0-9 &'()-]*\/4 - Checklist\.md$/u;
export function isCampaignChecklist(file) {
  return typeof file === "string" && checklist.test(file);
}

/** Check the physical path too: a junction inside PM is not part of the vault. */
export function plainPmPath(root, file) {
  const target = resolveInside(realpathSync(root), file);
  const existing = existsSync(target) ? target : dirname(target);
  return existsSync(existing) && realpathSync(existing) === existing;
}

export function publishedPhoneSource(root, file, keys) {
  return keys.includes(file) && /^(?:src|scripts|tests|migrations)\//u.test(file) &&
    !file.split("/").some(part => part.startsWith(".")) && plainPmPath(root, file);
}

/** The client receives an opaque, session-bound Undo receipt. Only server
 * snapshots can reach restore, which still checks every file for later edits. */
export function createPhonePmCommands(root, { run, clock = Date.now }) {
  const receipts = new Map();
  return function execute(op, body, session) {
    if (!phonePmOperations.has(op) || !body || !session) throw refusal("Phone action unavailable");
    for (const [key, record] of receipts) if (record.expires <= clock()) receipts.delete(key);
    if (op === "restore") {
      const token = body.snapshots?.length === 1 && body.snapshots[0]?.receipt;
      const record = receipts.get(token);
      if (!record || record.session !== session) throw refusal("Undo expired or belongs to another browser");
      if (!record.snapshots.every(s => plainPmPath(root, s.path))) throw refusal("PM file unavailable");
      const result = run(op, { snapshots: record.snapshots });
      receipts.delete(token);
      return result;
    }
    if (op === "append") {
      if (body.file !== "0 - Inbox.md" || typeof body.line !== "string" ||
          !body.line.trim() || body.line.length > 4000 || /[\r\n]/u.test(body.line)) throw refusal("Use one inbox entry");
      body = { file: body.file, line: body.line, afterHeading: "New" };
    } else if (!isCampaignChecklist(body.file)) {
      throw refusal("Choose a campaign checklist");
    }
    if (!plainPmPath(root, body.file)) throw refusal("PM file unavailable");
    if (op === "ship") {
      const target = masterBookRel(root, body.file.split("/")[0]);
      if (!target || !plainPmPath(root, target)) throw refusal("Master Book unavailable");
    }
    if (op === "discard" && !plainPmPath(root, CANCELLED_LOG)) throw refusal("Cancelled Log unavailable");
    const result = run(op, body);
    if (!Array.isArray(result.undo)) return result;
    const receipt = randomUUID();
    if (receipts.size >= 32) receipts.delete(receipts.keys().next().value);
    receipts.set(receipt, { snapshots: result.undo, session, expires: clock() + 5 * 60_000 });
    return { ...result, undo: [{ receipt }] };
  };
}
