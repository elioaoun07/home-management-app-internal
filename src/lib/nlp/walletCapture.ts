// src/lib/nlp/walletCapture.ts
// HUB-127 (pre-gate) — what Send would do with one message in a private
// Budget thread bound to a Wallet. Pure and deterministic: no AI, no I/O,
// no money effect. The composer shows this preview; posting stays disabled
// until HUB-127's dependencies (BUD-64, HUB-67, HUB-120) prove one
// authorized debit across retries and draft confirmation.
//
// Outcomes:
//   post    — one marked amount in the Wallet's currency, a matched category,
//             a past-or-today date: one posted expense.
//   draft   — a clear paid amount missing something (category, or a currency
//             marker): one paid draft. Posted stays, expected cash drops.
//   review  — looks like money but must not touch the Wallet unattended
//             (card, other currency, competing amounts, refund/transfer,
//             predates the last cash check, no Wallet bound). Zero effect.
//   message — not an expense (question, plan, no amount). Zero effect.
//
// The amount comes from the shared extractor (src/lib/nlp/amount.ts) and the
// category from the Hub parser, so chat, ERA and manual conversion read the
// same sentence the same way.

import type { AmountCurrency, LocatedAmount } from "./amount";
import { locateAmount } from "./amount";
import { parseMessageForTransaction } from "./messageTransactionParser";
import { classifySpeechAct } from "@/features/era/intents/speechAct";

export type WalletCaptureOutcome = "post" | "draft" | "review" | "message";

export type WalletCaptureReason =
  | "complete"
  | "no_category"
  | "unmarked_currency"
  | "bare_amount"
  | "no_amount"
  | "question"
  | "future"
  | "not_spend"
  | "competing_amounts"
  | "card"
  | "currency"
  | "ambiguous_currency"
  | "before_check"
  | "no_wallet";

export interface WalletCaptureWallet {
  id: string;
  currency: string;
}

export interface WalletCaptureCategory {
  id: string;
  name: string;
  parent_id?: string | null;
  subcategories?: Array<{ id: string; name: string }>;
}

export interface WalletCaptureOptions {
  /** An explicit payer nomination can describe the other household member paying. */
  sharedPayer?: boolean;
  /** The thread's bound Wallet, already validated by the caller; null = unbound/invalid. */
  wallet: WalletCaptureWallet | null;
  categories: WalletCaptureCategory[];
  /** Sender's local date, YYYY-MM-DD. */
  today: string;
  /** Local date of the Wallet's latest cash check, YYYY-MM-DD; null = never checked. */
  lastCheckDate?: string | null;
}

export interface WalletCapturePreview {
  outcome: WalletCaptureOutcome;
  reason: WalletCaptureReason;
  amount: number | null;
  /** Marked currency, or the Wallet's for an unmarked amount; null when unknown. */
  currency: string | null;
  categoryId: string | null;
  subcategoryId: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  /** Local expense date, YYYY-MM-DD. */
  date: string;
  /** True when the sentence named the date ("yesterday", "dec 3"). */
  dateExplicit: boolean;
  description: string;
}

const QUESTION_START_RE =
  /^(?:could|can|should|would|will|shall|is|are|was|were|do|does|did|how|what|when|why|where|who|which|any)\b/;

// Plans, wishes and conditions: nothing has been paid yet.
const FUTURE_RE =
  /\b(?:tomorrow|tonight|next|later|soon|need|needs|gonna|going to|will|plan|planning|want|wanna|would|should|have to|has to|must|budget for|remind|expect|expecting|estimate|maybe|might|if|in \d+ (?:days?|weeks?))\b/;

// Money that moves but is not a cash spend from this Wallet.
const NOT_SPEND_RE =
  /\b(?:refund|refunded|returned|got back|received|receive|earned|salary|income|owe|owes|owed|lent|lend|borrowed|borrow|split|transfer|transferred|withdrew|withdraw|deposit|deposited|sent|send)\b/;

// Paid by something other than cash.
const CARD_RE =
  /\b(?:card|visa|mastercard|master card|amex|credit|debit|bank|online|apple pay|google pay|paypal|whish|omt)\b/;

const PRICE_OR_OTHER_PAYER_RE =
  /\b(?:costs?|priced?|quote[ds]?|on sale|worth|gave|handed|handing|would pay|did not|not paid)\b|\b(?!i\b)(?:[\p{L}]+\s+)(?:paid|spent|bought)\b/iu;

const MONTHS: Record<string, number> = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3,
  may: 4, june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7, september: 8,
  sep: 8, sept: 8, october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
};
const MONTH_NAMES = Object.keys(MONTHS).join("|");

const DAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5,
  fri: 5, saturday: 6, sat: 6,
};
const FULL_DAYS = Object.keys(DAYS).filter((d) => d.endsWith("day")).join("|");
// "sat", "wed", "sun" are ordinary words; abbreviations count only after last/on/this.
const SHORT_DAYS = Object.keys(DAYS).filter((d) => !d.endsWith("day")).join("|");
const WEEKDAY_RE = new RegExp(
  String.raw`\b(?:(last|this|on)\s+)?(${FULL_DAYS})\b|\b(last|this|on)\s+(${SHORT_DAYS})\b`,
);

// Numbers that are times or dates, never amounts.
const NON_AMOUNT_RES = [
  /\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/g,
  /\b\d{1,2}:\d{2}\b/g,
  /\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g,
  new RegExp(String.raw`\b(?:${MONTH_NAMES})\s+\d{1,2}(?:st|nd|rd|th)?\b`, "g"),
  new RegExp(String.raw`\b\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTH_NAMES})\b`, "g"),
];

// Any remaining number token, including `k` shorthand ("500k").
const NUMBER_TOKEN_RE =
  /(?<![\w.,])(?:\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:k(?![a-z]))?(?![\w])/g;

const blank = (s: string) => " ".repeat(s.length);

function blankSpan(text: string, index: number, length: number): string {
  return text.slice(0, index) + " ".repeat(length) + text.slice(index + length);
}

function parseIso(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * The expense date named in the sentence, read toward the PAST: "friday"
 * means the last Friday, "dec 3" the most recent Dec 3. Returns null when
 * the sentence names no date (the caller uses today).
 */
export function expenseDate(text: string, today: string): string | null {
  const base = parseIso(today);
  const shift = (days: number) => {
    const d = new Date(base);
    d.setUTCDate(d.getUTCDate() + days);
    return toIso(d);
  };
  if (/\btoday\b/.test(text)) return today;
  if (/\byesterday\b/.test(text)) return shift(-1);

  const monthDay =
    text.match(new RegExp(String.raw`\b(${MONTH_NAMES})\s+(\d{1,2})(?:st|nd|rd|th)?\b`)) ??
    null;
  const dayMonth =
    text.match(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?\s+(${MONTH_NAMES})\b`)) ??
    null;
  if (monthDay || dayMonth) {
    const month = MONTHS[(monthDay ? monthDay[1] : dayMonth![2])];
    const day = Number(monthDay ? monthDay[2] : dayMonth![1]);
    if (day >= 1 && day <= 31) {
      let year = base.getUTCFullYear();
      let d = new Date(Date.UTC(year, month, day));
      if (d.getUTCMonth() !== month) return null;
      if (d > base) {
        year -= 1;
        d = new Date(Date.UTC(year, month, day));
      }
      return toIso(d);
    }
  }

  const weekday = text.match(WEEKDAY_RE);
  if (weekday) {
    const prefix = weekday[1] ?? weekday[3];
    const target = DAYS[weekday[2] ?? weekday[4]];
    let diff = target - base.getUTCDay();
    // "this friday" later in the week is a plan, not a past spend.
    if (prefix === "this" && diff >= 0) return shift(diff);
    if (diff > 0) diff -= 7;
    if (prefix === "last" && diff === 0) diff = -7;
    return shift(diff);
  }
  return null;
}

/** Every currency-marked amount in the text, earliest first. */
function markedAmounts(text: string): { amounts: LocatedAmount[]; rest: string } {
  const amounts: LocatedAmount[] = [];
  let rest = text;
  for (let i = 0; i < 6; i++) {
    const found = locateAmount(rest);
    if (!found || !found.marked) break;
    amounts.push(found);
    rest = blankSpan(rest, found.index, found.length);
  }
  return { amounts, rest };
}

export function classifyWalletCapture(
  message: string,
  opts: WalletCaptureOptions,
): WalletCapturePreview {
  const description = message.trim();
  const text = description.toLowerCase();

  const named = expenseDate(text, opts.today);
  const base = {
    amount: null as number | null,
    currency: null as string | null,
    categoryId: null as string | null,
    subcategoryId: null as string | null,
    categoryName: null as string | null,
    subcategoryName: null as string | null,
    date: named ?? opts.today,
    dateExplicit: named !== null,
    description,
  };
  const result = (outcome: WalletCaptureOutcome, reason: WalletCaptureReason, extra = {}) => ({
    ...base,
    ...extra,
    outcome,
    reason,
  });

  if (text.includes("?") || QUESTION_START_RE.test(text)) return result("message", "question");
  if (FUTURE_RE.test(text) || base.date > opts.today) return result("message", "future");
  const intentText = opts.sharedPayer
    ? text.replace(/^(?:she|he|you|they|my (?:wife|husband|partner))\s+(?=paid\b|spent\b|bought\b)/i, "I ")
    : text;
  if (classifySpeechAct(text.replace(/’/g, "'"), { strict: true }) !== "command" ||
      PRICE_OR_OTHER_PAYER_RE.test(intentText)) return result("review", "not_spend");

  // Times and dates are not amounts; blank them before reading numbers.
  let scrub = text;
  for (const re of NON_AMOUNT_RES) scrub = scrub.replace(re, blank);

  const { amounts: marked, rest } = markedAmounts(scrub);
  const others = rest.match(NUMBER_TOKEN_RE) ?? [];

  let amount: LocatedAmount | undefined;
  if (marked.length > 1 || (marked.length === 1 && others.length > 0)) {
    return result("review", "competing_amounts", { amount: marked[0].value, currency: marked[0].currency });
  }
  if (marked.length === 1) {
    amount = marked[0];
  } else if (others.length > 1) {
    return result("review", "competing_amounts");
  } else if (others.length === 1) {
    amount = locateAmount(scrub, { allowBare: true });
  }
  if (!amount) return result("message", "no_amount");

  // Paid evidence: a currency marker, or a paid/spent/bought verb before the
  // number. A bare number ("12 coffee") is paid evidence only with a category.
  const positional = !amount.marked && locateAmount(scrub) !== undefined;
  const parsed = parseMessageForTransaction(description, opts.categories);
  const category = {
    categoryId: parsed.categoryId,
    subcategoryId: parsed.subcategoryId,
    categoryName: parsed.categoryName,
    subcategoryName: parsed.subcategoryName,
  };
  const walletCurrency = opts.wallet?.currency ?? null;
  const withAmount = {
    amount: amount.value,
    currency: amount.currency ?? walletCurrency,
    ...category,
  };

  if (NOT_SPEND_RE.test(text)) return result("review", "not_spend", withAmount);
  if (CARD_RE.test(text)) return result("review", "card", withAmount);
  if (!opts.wallet) return result("review", "no_wallet", withAmount);
  if (amount.marked && amount.currency !== (opts.wallet.currency as AmountCurrency)) {
    return result("review", "currency", withAmount);
  }
  // "500k" with no marker reads as thousands of LBP; never guess that into
  // a dollar Wallet.
  if (!amount.marked && amount.kShorthand && opts.wallet.currency !== "LBP") {
    return result("review", "ambiguous_currency", withAmount);
  }
  if (opts.lastCheckDate && (base.date < opts.lastCheckDate ||
      (base.date === opts.lastCheckDate && /\b(?:earlier|this morning|before (?:lunch|the count|the check)|last night)\b/.test(text)))) {
    return result("review", "before_check", withAmount);
  }

  // The Hub parser also accepts fuzzy matches (first three letters, letters
  // in order). Those stay as a suggestion on a draft; posting needs the
  // category's name as a whole word.
  const matchedName = parsed.subcategoryName ?? parsed.categoryName;
  const hasCategory =
    matchedName !== null &&
    new RegExp(String.raw`\b${matchedName.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\b`).test(text);
  if (amount.marked) {
    return hasCategory
      ? result("post", "complete", withAmount)
      : result("draft", "no_category", withAmount);
  }
  if (positional) return result("draft", "unmarked_currency", withAmount);
  return hasCategory
    ? result("draft", "bare_amount", withAmount)
    : result("message", "no_amount");
}
