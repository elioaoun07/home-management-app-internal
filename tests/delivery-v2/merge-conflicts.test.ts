import { describe, expect, it } from "vitest";
import { alignResolution, composeResolution, parseConflicts, parseMergePicks, pickText } from "../../scripts/delivery-v2/merge-conflicts.mjs";

const marked = [
  "a\n", "<<<<<<< HEAD\n", "left one\n", "||||||| base\n", "base one\n", "=======\n", "right one\n", ">>>>>>> delivery/X\n",
  "}\n",
  "<<<<<<< HEAD\n", "left two\n", "||||||| base\n", "=======\n", "right two\n", ">>>>>>> delivery/X\n", "end\n",
].join("");

describe("DLV-195 conflicts, one decision each", () => {
  it("reads every conflict with the text around it and where it starts", () => {
    const parsed = parseConflicts(marked);
    expect(parsed.fixed).toEqual(["a\n", "}\n", "end\n"]);
    expect(parsed.hunks).toEqual([
      { left: "left one\n", base: "base one\n", right: "right one\n", line: 2 },
      { left: "left two\n", base: "", right: "right two\n", line: 4 },
    ]);
    expect(composeResolution(parsed, [pickText(parsed.hunks[0], "left-right"), pickText(parsed.hunks[1], "right")]))
      .toBe("a\nleft one\nright one\n}\nright two\nend\n");
    expect(() => parseConflicts("<<<<<<< HEAD\nx\n")).toThrow("unterminated");
    // A bare ======= outside the base part is ordinary text (Markdown).
    expect(parseConflicts("Title\n=======\n").hunks).toEqual([]);
  });

  it("reads back what the agent put in each place, even when the text between repeats inside a resolution", () => {
    const parsed = parseConflicts(marked);
    expect(alignResolution(parsed, "a\nleft one\nright one\n}\nleft two\n}\nright two\nend\n")).toEqual(["left one\nright one\n", "left two\n}\nright two\n"]);
    // Two equally good readings: no guess.
    expect(alignResolution(parsed, "a\nboth one\n}\nstill }\n}\nboth two\nend\n")).toBeNull();
    expect(alignResolution(parsed, "a\nleft one\n}\nright two\nend\n")).toEqual(["left one\n", "right two\n"]);
    expect(alignResolution(parsed, "a\nx\nend\n")).toBeNull();
    expect(alignResolution(parsed, "changed\nx\n}\ny\nend\n")).toBeNull();
    expect(() => pickText(parsed.hunks[0], "merged", null)).toThrow("No combined version");
  });

  it("parses ERA's picks, with plain words for each choice", () => {
    const block = [
      "**🚀 HUB-117 · Merge · 2 conflicts**", "```text", "ERA ACTION", "run: local-a03860bb-37c8-48fb-8b23-fd9c2fe2a21a", "candidate: 6d0993ef", "do: merge",
      "- src/app/api/items/[id]/route.ts #1: left then right", "- yours:ERA Notes/x.md #2: Merged", "```",
    ].join("\n");
    expect(parseMergePicks(block)).toEqual({ ok: true, run: "local-a03860bb-37c8-48fb-8b23-fd9c2fe2a21a", candidate: "6d0993ef", picks: [
      { path: "src/app/api/items/[id]/route.ts", n: 1, choice: "left-right" }, { path: "yours:ERA Notes/x.md", n: 2, choice: "merged" }] });
    expect(parseMergePicks(block.replace("left then right", "sideways"))).toMatchObject({ ok: false, error: expect.stringContaining("Unknown choice") });
    expect(parseMergePicks(block.replace("do: merge", "do: fix"))).toMatchObject({ ok: false });
    expect(parseMergePicks("nothing here")).toMatchObject({ ok: false });
  });
});
