// Table-driven behavior lock for the ERA root intent router (HUB-1).
//
// The router is deliberately impure: rootIntentRouter.parse reads
// useEraStore.getState().activeFaceKey to decide which per-face router gets the
// first crack, then falls back across the other faces. Each row therefore pins
// `active` and we set the store before parsing so both the active-face path AND
// the cross-face fallback ordering are exercised deterministically (AC2).
//
// This suite asserts the FINAL post-HUB-1 behavior: common intents route to the
// right kind + slots, while weak / ambiguous / hostile inputs resolve to a
// clarify/unknown outcome that fires NO action (no draftTransaction, no
// confident face switch on a soft match) — AC1 + AC3.
import { beforeEach, describe, expect, it } from "vitest";
import type { FaceKey, Intent } from "../types";
import { useEraStore } from "../useEraStore";
import { formatReply } from "../replyFormatter";
import { rootIntentRouter } from "./index";

interface RouteCase {
  /** Human-readable label for the it.each row. */
  readonly name: string;
  /** Utterance fed to the router verbatim. */
  readonly text: string;
  /** activeFaceKey pinned in the store before parsing. */
  readonly active: FaceKey;
  /** Expected discriminant. */
  readonly kind: Intent["kind"];
  // Optional slot assertions — only checked when present.
  readonly reason?: "ambiguous" | "weak";
  readonly face?: FaceKey;
  readonly amount?: number;
  readonly currency?: string;
  readonly scope?: "self" | "partner" | "household";
  readonly categoryHint?: RegExp;
  readonly dish?: string;
  /** Exact reminder title — the router stores the parsed CLEAN title. */
  readonly title?: string;
  readonly query?: RegExp;
  readonly label?: RegExp;
  /**
   * For `todaySchedule` rows that name a specific day (HUB Stage 0 fix):
   * asserts `intent.dateISO` resolves to this day-of-week (0=Sun..6=Sat)
   * rather than pinning an exact date, since "Saturday" resolves relative
   * to whatever day the suite runs on.
   */
  readonly dayOfWeek?: number;
}

const CASES: readonly RouteCase[] = [
  // ── Budget — active-face path ────────────────────────────────────────────
  {
    name: "real spend with currency drafts a transaction",
    text: "I paid $25 on fuel",
    active: "budget",
    kind: "draftTransaction",
    amount: 25,
  },
  {
    name: "monthly spend, self scope",
    text: "how much did I spend this month",
    active: "budget",
    kind: "monthSpend",
    scope: "self",
  },
  {
    name: "monthly spend, partner scope",
    text: "how much did my partner spend this month",
    active: "budget",
    kind: "monthSpend",
    scope: "partner",
  },
  {
    name: "monthly spend, household scope + category hint",
    text: "how much did we spend on groceries this month",
    active: "budget",
    kind: "monthSpend",
    scope: "household",
    categoryHint: /groceries/,
  },
  {
    name: "show my budget → analytics",
    text: "show my budget",
    active: "budget",
    kind: "showAnalytics",
  },
  // ── Budget — regression guards (AC3) ─────────────────────────────────────
  {
    name: "REGRESSION: 'spent 2 hours studying' never drafts money",
    text: "spent 2 hours studying",
    active: "budget",
    kind: "unknown",
  },
  {
    name: "REGRESSION: weak money word does not confidently act",
    text: "I need some money",
    active: "budget",
    kind: "clarify",
    reason: "weak",
  },
  {
    name: "REGRESSION: a weak local clarify does not block a strong cross-face reminder",
    text: "remind me to buy groceries",
    active: "budget",
    kind: "draftReminder",
    face: "schedule",
    title: "Buy groceries",
  },
  // ── Budget — cross-face fallback (active is NOT budget) ───────────────────
  {
    // HUB-79 — a balance question is now answered, not just a face switch.
    name: "cross-face: balance question reads the balance",
    text: "show my account balance",
    active: "schedule",
    kind: "balanceRead",
    face: "budget",
  },

  // ── Schedule — active-face path ──────────────────────────────────────────
  {
    name: "today's schedule query",
    text: "what do I have to do today",
    active: "schedule",
    kind: "todaySchedule",
  },
  {
    name: "this week's schedule query",
    text: "what's on my schedule this week",
    active: "schedule",
    kind: "todaySchedule",
  },
  {
    // Stage 0 fix: this used to always answer for TODAY regardless of the
    // day named in the utterance — the regex matched on "schedule" alone.
    name: "named-day schedule query resolves that day, not today",
    text: "what's on my schedule Saturday?",
    active: "schedule",
    kind: "todaySchedule",
    dayOfWeek: 6,
  },
  {
    name: "remind me → reminder draft strips the lead-in, keeping the clean title",
    text: "remind me to call the bank",
    active: "schedule",
    kind: "draftReminder",
    title: "Call the bank",
  },
  // ── Schedule — Stage 1 focus-memory follow-ups (pronoun-gated) ────────────
  {
    name: "change it to <time> → reschedule",
    text: "Change it to 11.",
    active: "schedule",
    kind: "reminderReschedule",
  },
  {
    name: "move that to <time> → reschedule",
    text: "Could you move that to tomorrow at 5?",
    active: "schedule",
    kind: "reminderReschedule",
  },
  {
    name: "mark it done → complete",
    text: "Mark it done.",
    active: "schedule",
    kind: "reminderComplete",
  },
  {
    name: "delete that one → delete",
    text: "Delete that one.",
    active: "schedule",
    kind: "reminderDelete",
  },
  {
    name: "appointment noun switches to schedule",
    text: "add a dentist appointment",
    active: "schedule",
    kind: "switchFace",
    face: "schedule",
  },
  // ── Schedule — cross-face fallback (active is budget) ─────────────────────
  {
    name: "cross-face: 'due today' routes to schedule from budget",
    text: "what do I have due today",
    active: "budget",
    kind: "todaySchedule",
  },
  // REGRESSION (found via real usage 2026-08-27): brainRouter's broad "what's
  // X" recall pattern used to ALSO match this exact phrase (as a memory
  // recall for the literal string "on my schedule this saturday"), so with a
  // non-schedule active face the root router saw two confident cross-face
  // hits and asked the user to clarify instead of answering. The existing
  // "named-day schedule query" row above only ever exercised this with
  // Schedule already active, which short-circuits before the cross-face
  // ambiguity check ever runs — this row is the one that actually catches
  // it. HUB-26's acceptance phrase must resolve uniquely through the FULL
  // root router, not just in scheduleRouter isolation.
  {
    name: "REGRESSION: 'what's on my schedule this Saturday' resolves uniquely to Schedule, not an ambiguous clarify",
    text: "what's on my schedule this Saturday",
    active: "budget",
    kind: "todaySchedule",
    dayOfWeek: 6,
  },
  // REGRESSION (same session): the bare word "schedule" matched nothing in
  // scheduleRouter (todaySchedule needs a question word too; the generic
  // switch list had every schedule-domain noun EXCEPT "schedule" itself),
  // so it fell all the way through to "unknown" instead of selecting the
  // Schedule face.
  {
    name: "REGRESSION: bare 'Schedule' selects the Schedule face",
    text: "Schedule",
    active: "budget",
    kind: "switchFace",
    face: "schedule",
  },

  // ── Chef — active-face path ──────────────────────────────────────────────
  {
    name: "cook X → recipe search",
    text: "I want to cook lasagna",
    active: "chef",
    kind: "recipeSearch",
    dish: "lasagna",
  },
  {
    name: "recipe for X → recipe search",
    text: "recipe for chicken soup",
    active: "chef",
    kind: "recipeSearch",
    dish: "chicken soup",
  },
  {
    name: "what's the recipe for X → recipe search",
    text: "what's the recipe for pancakes",
    active: "chef",
    kind: "recipeSearch",
    dish: "pancakes",
  },
  {
    name: "dinner noun switches to chef",
    text: "what should I make for dinner",
    active: "chef",
    kind: "switchFace",
    face: "chef",
  },
  // ── Chef — cross-face fallback (active is budget) ─────────────────────────
  {
    name: "cross-face: 'cook pasta tonight' routes to chef from budget",
    text: "I want to cook pasta tonight",
    active: "budget",
    kind: "recipeSearch",
    dish: "pasta",
  },

  // ── Brain — active-face path ─────────────────────────────────────────────
  {
    name: "remember X is Y → memory save",
    text: "remember that my locker code is 4821",
    active: "brain",
    kind: "memorySave",
    label: /locker/,
  },
  {
    name: "what's my X → memory recall",
    text: "what's my wifi password",
    active: "brain",
    kind: "memoryRecall",
    query: /wifi/,
  },
  {
    name: "inventory noun switches to brain",
    text: "check the inventory",
    active: "brain",
    kind: "switchFace",
    face: "brain",
  },
  // ── Brain — cross-face fallback (active is budget) ────────────────────────
  {
    name: "cross-face: 'do we have …' routes to brain recall from budget",
    text: "do we have any milk in stock",
    active: "budget",
    kind: "memoryRecall",
    query: /milk/,
  },

  // ── Greetings (any face) ─────────────────────────────────────────────────
  { name: "hello → greeting", text: "hello", active: "budget", kind: "greeting" },
  {
    name: "good evening → greeting",
    text: "good evening",
    active: "schedule",
    kind: "greeting",
  },
  {
    name: "what's up → greeting",
    text: "what's up",
    active: "chef",
    kind: "greeting",
  },

  // ── Explicit face-switch commands (win regardless of active face) ─────────
  {
    name: "open schedule → switchFace schedule",
    text: "open schedule",
    active: "budget",
    kind: "switchFace",
    face: "schedule",
  },
  {
    name: "switch to chef → switchFace chef",
    text: "switch to chef",
    active: "budget",
    kind: "switchFace",
    face: "chef",
  },
  {
    name: "go to brain → switchFace brain",
    text: "go to brain",
    active: "budget",
    kind: "switchFace",
    face: "brain",
  },
  {
    name: "open budget → switchFace budget (from another face)",
    text: "open budget",
    active: "schedule",
    kind: "switchFace",
    face: "budget",
  },

  // ── Confidence tiering: a strong slot-filled hit beats a generic keyword ──
  // echo from another face — NOT ambiguous. "dinner" trips chef's generic
  // switchFace sniff, but schedule's "remind me" pattern is a confident,
  // fully slot-filled draftReminder and should win outright.
  {
    name: "strong beats weak: reminder wins over chef's generic 'dinner' echo",
    text: "remind me to buy dinner ingredients",
    active: "budget",
    kind: "draftReminder",
    face: "schedule",
    title: "Buy dinner ingredients",
  },
  // ── Ambiguous → clarify (more than one non-active face matches) ───────────
  {
    name: "ambiguous: schedule + chef + brain all match → clarify",
    text: "save the dinner meeting note",
    active: "budget",
    kind: "clarify",
    reason: "ambiguous",
  },

  // ── Hostile / gibberish → unknown (no action) ────────────────────────────
  {
    name: "gibberish → unknown",
    text: "asdfghjkl qwerty",
    active: "budget",
    kind: "unknown",
  },
  {
    name: "hostile chatter → unknown",
    text: "you are completely useless",
    active: "budget",
    kind: "unknown",
  },
  {
    name: "empty string → unknown",
    text: "",
    active: "budget",
    kind: "unknown",
  },
  {
    name: "whitespace only → unknown",
    text: "   ",
    active: "schedule",
    kind: "unknown",
  },

  // ── Chef — meal planning (Slice 5) ───────────────────────────────────────
  {
    name: "list recipes",
    text: "what recipes do I have",
    active: "chef",
    kind: "listRecipes",
  },
  {
    name: "show my recipes",
    text: "show my recipes",
    active: "chef",
    kind: "listRecipes",
  },
  {
    name: "assign a meal to a day and meal type",
    text: "assign chicken to thursday dinner",
    active: "chef",
    kind: "assignMeal",
    dish: "chicken",
  },
  {
    name: "assign a meal, alternate phrasing",
    text: "put the chicken parm on thursday for dinner",
    active: "chef",
    kind: "assignMeal",
    dish: "chicken parm",
  },
  {
    name: "meal plan gaps",
    text: "what's unassigned this week for meals",
    active: "chef",
    kind: "mealPlanGaps",
  },
  {
    name: "meal plan gaps, alternate phrasing",
    text: "any gaps in the meal plan this week",
    active: "chef",
    kind: "mealPlanGaps",
  },

  // ── Budget — Slice 2 capabilities ────────────────────────────────────────
  {
    name: "transfer between own accounts",
    text: "transfer 50 from wallet to savings",
    active: "budget",
    kind: "transfer",
    amount: 50,
  },
  {
    name: "transfer with trailing dollar sign on the amount",
    text: "Transfer 2$ from my account to drawer",
    active: "budget",
    kind: "transfer",
    amount: 2,
  },
  {
    name: "record a debt",
    text: "John owes me $30 for lunch",
    active: "budget",
    kind: "recordDebt",
    amount: 30,
  },
  {
    name: "list pending drafts",
    text: "what drafts do I have",
    active: "budget",
    kind: "listDrafts",
  },
  {
    name: "confirm a draft by hint",
    text: "confirm the fuel draft",
    active: "budget",
    kind: "confirmDraft",
  },

  // ── HUB-35 coverage pass — Schedule: creation lead-ins ────────────────────
  {
    name: "add a reminder to X → draftReminder, ERA-level lead-in stripped",
    text: "add a reminder to call mom",
    active: "schedule",
    kind: "draftReminder",
    title: "Call mom",
  },
  {
    name: "set a reminder to X → draftReminder, leftover 'to' connector stripped",
    text: "set a reminder to call mom",
    active: "schedule",
    kind: "draftReminder",
    title: "Call mom",
  },
  {
    name: "don't forget to X <day> → draftReminder",
    text: "don't forget to pay rent Friday",
    active: "schedule",
    kind: "draftReminder",
  },
  {
    name: "ping me to X <day> → draftReminder",
    text: "ping me to call the bank tomorrow",
    active: "schedule",
    kind: "draftReminder",
  },
  {
    name: "note to self: X → draftReminder",
    text: "note to self: renew passport",
    active: "schedule",
    kind: "draftReminder",
  },
  // REGRESSION guard: bare "reminder(s)" mention alone must NEVER imply
  // creation (owner decision 2026-08-31) — "check my reminders" is a QUERY.
  {
    name: "bare 'reminders' mention is a query, never a silent create",
    text: "check my reminders",
    active: "schedule",
    kind: "todaySchedule",
  },

  // ── HUB-35 coverage pass — Schedule: widened query gates ──────────────────
  {
    name: "what do I have tomorrow → todaySchedule",
    text: "what do I have tomorrow",
    active: "schedule",
    kind: "todaySchedule",
  },
  {
    name: "anything due tomorrow → todaySchedule",
    text: "anything due tomorrow",
    active: "schedule",
    kind: "todaySchedule",
  },
  {
    name: "am I free <day> → todaySchedule, resolves that day",
    text: "am I free Saturday",
    active: "schedule",
    kind: "todaySchedule",
    dayOfWeek: 6,
  },
  {
    name: "anything overdue → todaySchedule",
    text: "anything overdue",
    active: "schedule",
    kind: "todaySchedule",
  },

  // ── HUB-35 coverage pass — Schedule: follow-up verb widening ──────────────
  {
    name: "make it <time> → reschedule (elliptical, no literal 'to')",
    text: "make it 11",
    active: "schedule",
    kind: "reminderReschedule",
  },
  {
    name: "snooze it to <time> → reschedule",
    text: "snooze it to 7",
    active: "schedule",
    kind: "reminderReschedule",
  },
  {
    name: "check it off → complete",
    text: "check it off",
    active: "schedule",
    kind: "reminderComplete",
  },
  {
    name: "get rid of that one → delete",
    text: "get rid of that one",
    active: "schedule",
    kind: "reminderDelete",
  },

  // ── HUB-35 coverage pass — Budget: positional/marked amounts ──────────────
  {
    name: "unmarked amount, strong verb + 'for' → draftTransaction",
    text: "I paid 25 for fuel",
    active: "budget",
    kind: "draftTransaction",
    amount: 25,
  },
  {
    name: "unmarked amount, strong verb + 'on' → draftTransaction",
    text: "spent 40 on groceries",
    active: "budget",
    kind: "draftTransaction",
    amount: 40,
  },
  {
    name: "unmarked amount, strong verb, sentence-final → draftTransaction",
    text: "I spent 25",
    active: "budget",
    kind: "draftTransaction",
    amount: 25,
  },
  {
    name: "log phrasing widening → draftTransaction",
    text: "log $12 for coffee",
    active: "budget",
    kind: "draftTransaction",
    amount: 12,
  },
  {
    name: "thousands-grouped amount ($2,000) → draftTransaction",
    text: "I paid $2,000 for rent",
    active: "budget",
    kind: "draftTransaction",
    amount: 2000,
  },
  {
    name: "recordDebt tolerates a trailing dollar sign (Pain Inventory fix)",
    text: "John owes me 30$ for lunch",
    active: "budget",
    kind: "recordDebt",
    amount: 30,
  },
  {
    name: "transfer, reversed 'to … from' ordering",
    text: "transfer $50 to savings from wallet",
    active: "budget",
    kind: "transfer",
    amount: 50,
  },

  // ── HUB-75 — household amount notation through the shared extractor ─────
  {
    name: "HUB-75: suffix dollar sign before 'on' (`12$`)",
    text: "spent 12$ on coffee",
    active: "budget",
    kind: "draftTransaction",
    amount: 12,
    currency: "USD",
  },
  {
    name: "HUB-75: sentence-final suffix dollar (`300$`)",
    text: "paid 300$",
    active: "budget",
    kind: "draftTransaction",
    amount: 300,
  },
  {
    name: "HUB-75: verbless marked capture on Budget (`coffee 4$`)",
    text: "coffee 4$",
    active: "budget",
    kind: "draftTransaction",
    amount: 4,
  },
  {
    name: "HUB-75: `500k lbp` reads as 500,000 native LBP",
    text: "500k lbp groceries",
    active: "budget",
    kind: "draftTransaction",
    amount: 500000,
    currency: "LBP",
  },
  {
    name: "HUB-75: suffix dollar reaches Budget from another face",
    text: "spent 12$ on coffee",
    active: "schedule",
    kind: "draftTransaction",
    amount: 12,
  },
  {
    name: "HUB-75: transfer with `k` shorthand",
    text: "move 500k lbp from drawer to wallet",
    active: "budget",
    kind: "transfer",
    amount: 500000,
    currency: "LBP",
  },

  // ── HUB-35 coverage pass — Chef: consolidated recipe patterns ─────────────
  {
    name: "'show me a recipe for X' — unanchored RECIPE_FOR_RE",
    text: "show me a recipe for pasta",
    active: "chef",
    kind: "recipeSearch",
    dish: "pasta",
  },
  {
    name: "'how do I bake X' — bake verb added",
    text: "how do I bake focaccia",
    active: "chef",
    kind: "recipeSearch",
    dish: "focaccia",
  },
  {
    name: "'what can I cook' → listRecipes",
    text: "what can I cook",
    active: "chef",
    kind: "listRecipes",
  },
  {
    name: "assignMeal — 'plan X for <day> <meal>' phrasing",
    text: "plan pasta for tomorrow dinner",
    active: "chef",
    kind: "assignMeal",
    dish: "pasta",
  },

  // ── HUB-35 — capability-gap guards: pinned as switchFace, never masked ────
  {
    name: "REGRESSION: appointment creation stays switchFace, never draftReminder (owner decision)",
    text: "schedule a dentist appointment tomorrow at 5",
    active: "schedule",
    kind: "switchFace",
    face: "schedule",
  },
  {
    name: "REGRESSION: 'what's for dinner' stays switchFace, never assignMeal/mealPlanGaps (no plan-read resolver)",
    text: "what's for dinner tonight",
    active: "chef",
    kind: "switchFace",
    face: "chef",
  },
];

describe("rootIntentRouter", () => {
  beforeEach(() => {
    useEraStore.getState().reset();
  });

  it("covers at least 30 utterances", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
  });

  it.each(CASES)(
    "$name  [active=$active]",
    ({ text, active, kind, ...expected }) => {
      // Deterministically pin the impure activeFaceKey dependency (AC2).
      useEraStore.setState({ activeFaceKey: active });

      const intent = rootIntentRouter.parse(text);

      expect(intent.kind).toBe(kind);

      if (expected.reason !== undefined) {
        expect(intent).toMatchObject({ reason: expected.reason });
      }
      if (expected.face !== undefined) {
        expect(intent).toMatchObject({ face: expected.face });
      }
      if (expected.amount !== undefined) {
        expect(intent).toMatchObject({ amount: expected.amount });
      }
      if (expected.currency !== undefined) {
        expect(intent).toMatchObject({ currency: expected.currency });
      }
      if (expected.scope !== undefined) {
        expect(intent).toMatchObject({ scope: expected.scope });
      }
      if (expected.dish !== undefined) {
        expect(intent).toMatchObject({ dish: expected.dish });
      }
      if (expected.title !== undefined) {
        expect(intent).toMatchObject({ title: expected.title });
      }
      if (expected.categoryHint !== undefined) {
        expect(
          (intent as Extract<Intent, { kind: "monthSpend" }>).categoryHint ?? "",
        ).toMatch(expected.categoryHint);
      }
      if (expected.query !== undefined) {
        expect(
          (intent as Extract<Intent, { kind: "memoryRecall" }>).query,
        ).toMatch(expected.query);
      }
      if (expected.label !== undefined) {
        expect(
          (intent as Extract<Intent, { kind: "memorySave" }>).label,
        ).toMatch(expected.label);
      }
      if (expected.dayOfWeek !== undefined) {
        const dateISO = (intent as Extract<Intent, { kind: "todaySchedule" }>)
          .dateISO;
        expect(dateISO).toBeDefined();
        expect(new Date(`${dateISO}T12:00:00`).getDay()).toBe(
          expected.dayOfWeek,
        );
      }
    },
  );

  it("REGRESSION: 'spent 2 hours studying' produces no money draft", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("spent 2 hours studying");
    expect(intent.kind).not.toBe("draftTransaction");
    expect(intent).not.toHaveProperty("amount");
  });

  // HUB-78 — engine pilot grammar.
  it.each([
    ["I took 300$ from Drawer", "budget", { kind: "transfer", amount: 300, fromHint: "Drawer" }],
    ["put 200 in savings", "budget", { kind: "transfer", amount: 200, toHint: "savings" }],
    ["add 5 eggs to the shopping list", "budget", { kind: "addShopping" }],
    ["add milk and eggs to the shopping list", "chef", { kind: "addShopping", items: ["Milk", "Eggs"] }],
    ["we're out of olive oil", "schedule", { kind: "addShopping", items: ["Olive oil"] }],
    ["move the dentist to Friday", "schedule", { kind: "reminderReschedule", itemId: null, targetHint: "the dentist" }],
    ["done with laundry", "schedule", { kind: "reminderComplete", itemId: null, targetHint: "laundry" }],
    ["delete water", "schedule", { kind: "reminderDelete", itemId: null, targetHint: "water" }],
    ["taxi 250k", "budget", { kind: "draftTransaction", amount: 250000 }],
    ["Gaz yaris 38", "budget", { kind: "draftTransaction", amount: 38 }],
    ["15$ pharmacy folic acid vitamin d muscerol", "budget", { kind: "draftTransaction", amount: 15 }],
    ["Hello ERA", "budget", { kind: "greeting" }],
    ["Cordon bleu", "chef", { kind: "recipeSearch", dish: "Cordon bleu" }],
  ] as const)("HUB-78: %s [active=%s]", (text, active, expected) => {
    useEraStore.setState({ activeFaceKey: active });
    expect(rootIntentRouter.parse(text)).toMatchObject(expected);
  });

  // HUB-97 — owner transcript 2026-10-05: the store named before "shopping
  // list" is the group, "shopping chat" is the list, and a stray "." splits nothing.
  it.each([
    ["Add BBQ sauce, Small Pepsi Can, bread, cheese, eggs. To spinneys shopping list", { items: ["BBQ sauce", "Small Pepsi Can", "Bread", "Cheese", "Eggs"], groupHint: "spinneys" }],
    ["Add BBQ sauce, Small Pepsi Can, bread, cheese, and eggs to spinneys shopping list", { items: ["BBQ sauce", "Small Pepsi Can", "Bread", "Cheese", "Eggs"], groupHint: "spinneys" }],
    ["Add BBQ Sauce to shopping chat", { items: ["BBQ Sauce"] }],
    ["add to the spinneys shopping list salt", { items: ["Salt"], groupHint: "spinneys" }],
    ["add milk to the shopping list under Spinneys", { items: ["Milk"], groupHint: "Spinneys" }],
  ] as const)("HUB-97: %s", (text, expected) => {
    useEraStore.setState({ activeFaceKey: "budget" });
    expect(rootIntentRouter.parse(text)).toMatchObject({ kind: "addShopping", ...expected });
  });

  // HUB-123 — owner transcript 2026-11-25: a sentence naming a contact files
  // it under a Catalogue category, whichever face is open; never a list edit.
  it.each([
    ["Move Racha Contact under Family Category", { kind: "moveContact", name: "Racha", categoryHint: "Family" }],
    ["In Catalogue, move Racha Contact under Family Category", { kind: "moveContact", name: "Racha", categoryHint: "Family" }],
    ["move contact Racha to the Friends category", { kind: "moveContact", name: "Racha", categoryHint: "Friends" }],
    ["put Racha in my Family contacts", { kind: "moveContact", name: "Racha", categoryHint: "Family" }],
    ["Add Racha as a Contact", { kind: "addContact", name: "Racha" }],
    ["Add Laura as a contact under Friends", { kind: "addContact", name: "Laura", categoryHint: "Friends" }],
    ["add Laura to my contacts in the Work category", { kind: "addContact", name: "Laura", categoryHint: "Work" }],
    ["Add Laura as a family contact", { kind: "addContact", name: "Laura", categoryHint: "family" }],
    ["add Laura to my work contacts", { kind: "addContact", name: "Laura", categoryHint: "work" }],
  ] as const)("HUB-123: %s", (text, expected) => {
    for (const face of ["budget", "chef", "schedule", "brain"] as const) {
      useEraStore.setState({ activeFaceKey: face });
      expect(rootIntentRouter.parse(text)).toMatchObject(expected);
    }
  });

  it.each([
    ["Add Laura as a new contact", { kind: "addContact", name: "Laura" }],
    ["move salt under Spinneys group", { kind: "amendLast", targetHint: "salt" }],
  ] as const)("HUB-123: %s keeps its meaning", (text, expected) => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse(text);
    expect(intent).toMatchObject(expected);
    expect(intent).not.toHaveProperty("categoryHint");
  });

  it.each([
    "Add Mop Chores today",
    "add mop chore today",
  ])("HUB-87: %s is a chore, not a page request", (text) => {
    for (const face of ["budget", "chef", "schedule", "brain"] as const) {
      useEraStore.setState({ activeFaceKey: face });
      expect(rootIntentRouter.parse(text)).toMatchObject({
        kind: "addChore",
        name: "Mop",
        dateISO: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      });
    }
  });

  it("HUB-87: a timed chore keeps its title, day and time", () => {
    useEraStore.setState({ activeFaceKey: "brain" });
    expect(rootIntentRouter.parse("add a chore: mop the hallway tomorrow at 6pm")).toMatchObject({
      kind: "addChore",
      name: "Mop the hallway",
      dateISO: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      time: "18:00",
    });
  });

  it("HUB-87: a negated chore sentence writes nothing", () => {
    useEraStore.setState({ activeFaceKey: "schedule" });
    expect(rootIntentRouter.parse("Don't add Mop Chores today")).toMatchObject({ kind: "clarify" });
  });

  it("HUB-87: a bare chores page request still navigates", () => {
    useEraStore.setState({ activeFaceKey: "schedule" });
    expect(rootIntentRouter.parse("what are my chores")).not.toMatchObject({ kind: "addChore" });
  });

  it("HUB-117: the reported sentence is an event-location command, not a miss", () => {
    useEraStore.setState({ activeFaceKey: "brain" });
    expect(rootIntentRouter.parse("Location for Women's night is Kobeize")).toEqual({
      kind: "setEventLocation",
      face: "schedule",
      targetHint: "Women's night",
      place: "Kobeize",
      rawText: "Location for Women's night is Kobeize",
    });
  });

  it.each([
    ["Location for Women's night is Kobeize", "Women's night", "Kobeize"],
    ["location for the Women's night is Kobeize.", "Women's night", "Kobeize"],
    ["Women's night location is Kobeize", "Women's night", "Kobeize"],
    ["Women's night event venue will be Rami's place", "Women's night", "Rami's place"],
    ["Set the location of Trip to Byblos to Kobeize", "Trip to Byblos", "Kobeize"],
    ["please change the location for dinner to Spinneys Achrafieh", "dinner", "Spinneys Achrafieh"],
  ])("HUB-117: %s sets an event's place", (text, targetHint, place) => {
    for (const face of ["budget", "chef", "schedule", "brain"] as const) {
      useEraStore.setState({ activeFaceKey: face });
      expect(rootIntentRouter.parse(text)).toMatchObject({ kind: "setEventLocation", targetHint, place });
    }
  });

  it.each([
    "Don't set the location of Women's night to Kobeize",
    "Never change the location for dinner to Spinneys",
  ])("HUB-117: negated %s writes nothing", (text) => {
    useEraStore.setState({ activeFaceKey: "schedule" });
    expect(rootIntentRouter.parse(text)).toMatchObject({ kind: "clarify", blocked: "setEventLocation" });
  });

  it.each([
    "my location is Beirut",
    "Where is the location for Women's night?",
    "Location for it is Kobeize",
    "Location for Women's night is not Kobeize",
    "What is the location of the party",
    "Women's night is at Kobeize",
  ])("HUB-117: %s is not an event-location command", (text) => {
    useEraStore.setState({ activeFaceKey: "schedule" });
    expect(rootIntentRouter.parse(text)).not.toMatchObject({ kind: "setEventLocation" });
  });

  it("HUB-123: only an asked-for switch is explicit; a keyword echo says nothing was done", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const asked = rootIntentRouter.parse("open brain");
    expect(asked).toMatchObject({ kind: "switchFace", face: "brain", explicit: true });
    expect(formatReply(asked)).not.toMatch(/^Nothing/);
    const echo = rootIntentRouter.parse("what's for dinner tonight");
    expect(echo).toMatchObject({ kind: "switchFace", face: "chef" });
    expect(echo).not.toHaveProperty("explicit");
    expect(formatReply(echo)).toMatch(/^Nothing (done|changed)/);
  });

  it("HUB-123: a negated contact move writes nothing", () => {
    useEraStore.setState({ activeFaceKey: "brain" });
    expect(["clarify", "unknown"]).toContain(rootIntentRouter.parse("Don't move Racha contact to Family").kind);
  });

  it.each([
    ["add bread to our weekly shopping list"],
    ["add milk and eggs to the shopping list"],
  ])("HUB-97: %s names no store group", (text) => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse(text);
    expect(intent.kind).toBe("addShopping");
    expect(intent).not.toHaveProperty("groupHint");
  });

  it.each([
    ["Nudge it to 7pm!", "7pm"],
    ["Postpone the reminder to 6pm.", "6pm"],
  ])("HUB-78: pronoun follow-up %s reschedules the focus item", (text, when) => {
    useEraStore.setState({ activeFaceKey: "schedule" });
    useEraStore.getState().pushFocusEntity({ id: "rem-test", type: "reminder", title: "Test", addedAt: Date.now() });
    expect(rootIntentRouter.parse(text)).toMatchObject({ kind: "reminderReschedule", itemId: "rem-test", whenText: when });
  });

  it.each([
    ["room 12", "budget"],
    ["7awwel 100$ men el drawer 3al wallet", "budget"],
    ["I took 300$ from Drawer", "budget"],
  ])("HUB-78: %s never drafts a spend", (text, active) => {
    useEraStore.setState({ activeFaceKey: active as "budget" });
    expect(rootIntentRouter.parse(text).kind).not.toBe("draftTransaction");
  });

  // HUB-76 — speech-act gate: none of these may produce a write intent.
  it.each([
    ["Don't transfer $300 from Drawer to Wallet", "budget", "negated", "transfer"],
    ["What if I transfer $300 from Drawer to Wallet?", "budget", "hypothetical", "transfer"],
    ["If I paid 50 for gas", "budget", "conditional", "draftTransaction"],
    ["Rita said she spent 20$", "budget", "reported", "draftTransaction"],
    ["don't delete it", "schedule", "negated", undefined],
  ] as const)("HUB-76: %s [active=%s] → clarify(%s), no write", (text, active, act, blocked) => {
    useEraStore.setState({ activeFaceKey: active });
    const intent = rootIntentRouter.parse(text);
    expect(intent.kind).toBe("clarify");
    expect(intent).toMatchObject({ reason: "speechAct", act });
    if (blocked) expect(intent).toMatchObject({ blocked });
  });

  it.each([
    ["Transfer $300 from Drawer to Wallet", "budget", "transfer"],
    ["don't forget to call mom tomorrow at 5pm", "schedule", "draftReminder"],
    ["can you remind me to call mom tomorrow at 5pm?", "schedule", "draftReminder"],
    ["remind me to check if the oven is off at 9pm", "schedule", "draftReminder"],
    ["how much did I spend this month?", "budget", "monthSpend"],
  ] as const)("HUB-76: plain command or read passes: %s", (text, active, kind) => {
    useEraStore.setState({ activeFaceKey: active });
    expect(rootIntentRouter.parse(text).kind).toBe(kind);
  });

  it.each([
    ["spent 2 hours studying", "budget"],
    ["I bought 2 shirts", "budget"],
    ["rent is 500$", "budget"],
    ["coffee 4$", "schedule"],
    ["is 50$ too much for shoes?", "budget"],
    // HUB-77 Gym: verbless capture must not swallow a transfer or a correction.
    ["I took 300$ from Drawer", "budget"],
    ["make it 20$ instead", "budget"],
  ] as const)("HUB-75: %s [active=%s] creates no draft", (text, active) => {
    useEraStore.setState({ activeFaceKey: active });
    expect(rootIntentRouter.parse(text).kind).not.toBe("draftTransaction");
  });

  it("REGRESSION: a weak money word does not confidently switch faces", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("I need some money");
    expect(intent.kind).not.toBe("switchFace");
    expect(intent.kind).toBe("clarify");
  });

  // Stage 1 focus-memory follow-ups are pronoun-gated specifically so
  // "move"/"cancel" keep meaning what they already mean elsewhere.
  it("REGRESSION: 'move $100 to savings' (no pronoun) is not a reminder reschedule", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("move $100 to savings");
    expect(intent.kind).not.toBe("reminderReschedule");
  });

  it("REGRESSION: 'move dinner to Wednesday' (no pronoun) is not a reminder reschedule", () => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse("move dinner to Wednesday");
    expect(intent.kind).not.toBe("reminderReschedule");
  });

  // ── HUB-35 — money-wrong false positives ──────────────────────────────────
  it("REGRESSION: 'I bought 2 shirts' does not draft a money transaction (count, not spend)", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("I bought 2 shirts");
    expect(intent.kind).not.toBe("draftTransaction");
    expect(intent).not.toHaveProperty("amount");
  });

  it("REGRESSION: 'bought 3 coffees' does not draft a money transaction", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("bought 3 coffees");
    expect(intent.kind).not.toBe("draftTransaction");
    expect(intent).not.toHaveProperty("amount");
  });

  it("REGRESSION: 'I got paid $2000' does not draft an expense (there is no income write path)", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("I got paid $2000");
    expect(intent.kind).not.toBe("draftTransaction");
  });

  it("REGRESSION: 'I owe John 30' is not recordDebt (recordDebt is a receivable only, wrong direction)", () => {
    useEraStore.setState({ activeFaceKey: "budget" });
    const intent = rootIntentRouter.parse("I owe John 30");
    expect(intent.kind).not.toBe("recordDebt");
  });

  // ── HUB-35 — Chef cross-face collision guards ─────────────────────────────
  it("REGRESSION: 'make it 11' with Chef active still resolves to Schedule's reschedule, not a recipe search", () => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse("make it 11");
    expect(intent.kind).toBe("reminderReschedule");
  });

  it("REGRESSION: 'make a reminder for tomorrow' with Chef active still resolves to Schedule's draftReminder", () => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse("make a reminder for tomorrow");
    expect(intent.kind).toBe("draftReminder");
  });

  it("REGRESSION: 'plan the dentist for Monday' is never an assignMeal (schedule-domain word blocks it)", () => {
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse("plan the dentist for Monday");
    expect(intent.kind).not.toBe("assignMeal");
  });
});

// HUB-35 — the named-target reschedule/complete/delete branches are
// otherwise-unbounded string captures ("move (.+?) to (.+)", "delete
// (.+?)"); their ONLY prior guard was `resolveEntityRef` returning null,
// which is RUNTIME STATE — it only "worked" because these regression tests
// (above, in the base describe block) happen to run with an EMPTY focus
// memory. Seeding a colliding reminder first proves the guard is lexical
// (OTHER_FACE_RE), not accidental.
describe("rootIntentRouter — Stage 1 named-target guard holds even WITH a colliding reminder in focus", () => {
  beforeEach(() => {
    useEraStore.getState().reset();
    useEraStore.setState({ activeFaceKey: "budget" });
  });

  it("a reminder titled 'Savings plan' in focus does not turn 'move $100 to savings' into a reschedule", () => {
    useEraStore.getState().pushFocusEntity({
      id: "savings-plan-id",
      type: "reminder",
      title: "Savings plan",
      addedAt: Date.now(),
    });
    const intent = rootIntentRouter.parse("move $100 to savings");
    expect(intent.kind).not.toBe("reminderReschedule");
  });

  it("a reminder titled 'Dinner with John' in focus does not turn 'move dinner to Wednesday' into a reschedule", () => {
    useEraStore.getState().pushFocusEntity({
      id: "dinner-john-id",
      type: "reminder",
      title: "Dinner with John",
      addedAt: Date.now(),
    });
    useEraStore.setState({ activeFaceKey: "chef" });
    const intent = rootIntentRouter.parse("move dinner to Wednesday");
    expect(intent.kind).not.toBe("reminderReschedule");
  });

  it("a reminder titled 'Pasta night' in focus does not turn 'delete the pasta recipe' into a delete", () => {
    useEraStore.getState().pushFocusEntity({
      id: "pasta-night-id",
      type: "reminder",
      title: "Pasta night",
      addedAt: Date.now(),
    });
    useEraStore.setState({ activeFaceKey: "schedule" });
    const intent = rootIntentRouter.parse("delete the pasta recipe");
    expect(intent.kind).not.toBe("reminderDelete");
  });
});

describe("rootIntentRouter — Stage 1 focus-memory resolution", () => {
  beforeEach(() => {
    useEraStore.getState().reset();
    useEraStore.setState({ activeFaceKey: "schedule" });
  });

  it("resolves the pronoun to the most recently focused reminder", () => {
    useEraStore.getState().pushFocusEntity({
      id: "item-123",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now(),
    });

    const intent = rootIntentRouter.parse("Change it to 11.");
    expect(intent).toMatchObject({
      kind: "reminderReschedule",
      itemId: "item-123",
      title: "Water the plants",
      whenText: "11",
    });
  });

  it("resolves itemId to null (not a guess) when nothing is in focus", () => {
    const intent = rootIntentRouter.parse("Delete that one.");
    expect(intent).toMatchObject({ kind: "reminderDelete", itemId: null });
  });
});

// Stage 4 (HUB-30) — Layer 2 taught-phrase matching. Only reached after
// every built-in router (Layer 1) has missed — these utterances are
// deliberately NOT phrasings any built-in router regex would catch.
describe("rootIntentRouter — Stage 4 taught-phrase matching (Layer 2)", () => {
  beforeEach(() => {
    useEraStore.getState().reset();
    useEraStore.setState({ activeFaceKey: "budget" }); // deliberately NOT schedule — a template match shouldn't need it
  });

  it("matches a taught phrase only after every built-in router has missed, and resolves its focus reference", () => {
    useEraStore.getState().pushFocusEntity({
      id: "item-123",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now(),
    });
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "shunt it to {whenText}",
        slotNames: ["whenText"],
        enabled: true,
      },
    ]);

    const intent = rootIntentRouter.parse("shunt it to 5pm");
    expect(intent).toMatchObject({
      kind: "capabilityAction",
      face: "schedule",
      capabilityId: "reminder.reschedule",
      slots: { itemId: "item-123", whenText: "5pm", title: "Water the plants" },
      sourceTemplateId: "tpl-1",
    });
  });

  it("falls through to unknown, not a dead end, when the entity reference can't be resolved", () => {
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "shunt it to {whenText}",
        slotNames: ["whenText"],
        enabled: true,
      },
    ]);
    // No focus entity pushed — nothing to resolve "it" against.
    const intent = rootIntentRouter.parse("shunt it to 5pm");
    expect(intent.kind).toBe("unknown");
  });

  it("never matches a disabled template", () => {
    useEraStore.getState().pushFocusEntity({
      id: "item-123",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now(),
    });
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "shunt it to {whenText}",
        slotNames: ["whenText"],
        enabled: false,
      },
    ]);
    expect(rootIntentRouter.parse("shunt it to 5pm").kind).toBe("unknown");
  });

  it("a confident built-in match wins even when a template would also match", () => {
    useEraStore.getState().pushFocusEntity({
      id: "item-123",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now(),
    });
    useEraStore.setState({ activeFaceKey: "schedule" });
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "change it to {whenText}",
        slotNames: ["whenText"],
        enabled: true,
      },
    ]);
    // The built-in schedule router already handles this phrasing (Stage 1) —
    // Layer 2 must never get a chance to override a confident Layer 1 hit.
    const intent = rootIntentRouter.parse("change it to 5pm");
    expect(intent.kind).toBe("reminderReschedule");
  });

  // HUB-34 regression — a template that captured a NAMED reference must act
  // on the entity that name matches, not just whatever was touched most
  // recently. Before this fix, matchAgainstTemplates discarded the captured
  // reference entirely and always resolved "it" against focus memory.
  //
  // Uses "nudge" rather than "shift" as the verb: the HUB-35 coverage pass
  // taught scheduleRouter's own built-in named-target matching the verbs
  // change/move/push/reschedule/shift/postpone/snooze/delay/bump, so
  // "shift the dentist reminder to 5pm" is now a genuine Layer 1 hit and
  // would never reach Layer 2's template matcher at all. "nudge" stays
  // outside Layer 1's verb list, keeping this a true Layer-2-only case.
  it("resolves a {target}-captured reference by name, not by recency", () => {
    useEraStore.getState().pushFocusEntity({
      id: "recent-id",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now() - 100,
    });
    useEraStore.getState().pushFocusEntity({
      id: "dentist-id",
      type: "reminder",
      title: "Call the dentist",
      addedAt: Date.now() - 500, // older than the reminder above
    });
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "shunt {target} to {whenText}",
        slotNames: ["target", "whenText"],
        enabled: true,
      },
    ]);

    const intent = rootIntentRouter.parse("shunt the dentist reminder to 5pm");
    expect(intent).toMatchObject({
      kind: "capabilityAction",
      capabilityId: "reminder.reschedule",
      slots: { itemId: "dentist-id", whenText: "5pm", title: "Call the dentist" },
      sourceTemplateId: "tpl-1",
    });
  });

  it("a legacy {title}-captured reference (taught before HUB-34) still resolves by name", () => {
    useEraStore.getState().pushFocusEntity({
      id: "recent-id",
      type: "reminder",
      title: "Water the plants",
      addedAt: Date.now() - 100,
    });
    useEraStore.getState().pushFocusEntity({
      id: "dentist-id",
      type: "reminder",
      title: "Call the dentist",
      addedAt: Date.now() - 500,
    });
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.reschedule",
        patternText: "shunt {title} to {whenText}",
        slotNames: ["title", "whenText"],
        enabled: true,
      },
    ]);

    const intent = rootIntentRouter.parse("shunt the dentist reminder to 5pm");
    expect(intent).toMatchObject({
      kind: "capabilityAction",
      slots: { itemId: "dentist-id" },
    });
  });

  // A1 regression — a taught template must not be shadowed by the active
  // face's own weak "clarify" (previously Layer 2 ran only after that weak
  // fallback, so this template was unreachable whenever budget was active).
  it("a taught template wins over the active face's own weak clarify", () => {
    useEraStore.getState().setTemplates([
      {
        id: "tpl-1",
        capabilityId: "reminder.create",
        patternText: "grocery run",
        slotNames: [],
        enabled: true,
      },
    ]);
    // Budget's own weak-money-word clarify would otherwise fire on "grocery".
    const intent = rootIntentRouter.parse("grocery run");
    expect(intent).toMatchObject({
      kind: "capabilityAction",
      capabilityId: "reminder.create",
      sourceTemplateId: "tpl-1",
    });
  });
});
