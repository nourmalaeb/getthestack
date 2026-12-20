import { describe, expect, test } from "vitest";
import { containDescription, selectDescription } from "@/lib/core/description";

const lines = (...text: string[]) => text.join("\n");

describe("selectDescription", () => {
  const first = (body: string) => selectDescription(body, "first-paragraph")?.text;

  test("is null for none, or an empty one", () => {
    expect(selectDescription("text", "none")).toBeNull();
    for (const empty of [null, undefined, "", " \r\n "]) {
      expect(selectDescription(empty, "full")).toBeNull();
    }
    expect(selectDescription("<!-- template -->", "first-paragraph")).toBeNull();
  });

  test("full is all of it, with plain newlines", () => {
    expect(selectDescription("a\r\n\r\nb\r\n", "full")).toEqual({ text: "a\n\nb", trimmed: false });
  });

  test("first-paragraph says whether it left anything out", () => {
    expect(selectDescription("a\nb\n\nc", "first-paragraph")).toEqual({ text: "a\nb", trimmed: true });
    expect(selectDescription("a\nb", "first-paragraph")).toEqual({ text: "a\nb", trimmed: false });
  });

  test("first-paragraph skips headings and comments", () => {
    expect(first("## Why\n\nBecause.")).toBe("Because.");
    expect(first("## Why\nBecause.")).toBe("Because.");
    expect(first("Why\n===\n\nBecause.")).toBe("Because.");
    expect(first("<!-- one\n\ntwo -->\n\nBecause.")).toBe("Because.");
    expect(first("Be<!-- no -->cause.")).toBe("Because.");
  });

  test("first-paragraph keeps a code block whole", () => {
    const block = lines("```js", "a", "", "# b", "```");
    expect(first(`${block}\n\nAfter.`)).toBe(block);
    expect(first("```\nnever closed")).toBe("```\nnever closed\n```");
  });

  test("a list's own rule line isn't a heading", () => {
    expect(first("- a\n---\n\nb")).toBe("- a\n---");
  });
});

describe("containDescription", () => {
  test("pushes headings down, no further than six", () => {
    expect(containDescription("# a\n#### b\n#not", 3)).toBe("#### a\n###### b\n#not");
    expect(containDescription("a\n===\nb\n---", 3)).toBe("#### a\n##### b");
  });

  test("leaves a rule that isn't a heading's underline", () => {
    expect(containDescription("a\n\n---\n- b\n---", 3)).toBe("a\n\n---\n- b\n---");
  });

  test("drops comments, across lines and unclosed", () => {
    expect(containDescription("a <!-- x -->b\n<!-- y -->\nc", 3)).toBe("a b\nc");
    expect(containDescription("a\n<!-- x\ny --> b\nc <!-- d\ne", 3)).toBe("a\n b\nc ");
  });

  test("leaves code alone, and closes it", () => {
    const code = lines("```md", "# a", "<!-- b -->", "~~~", "```");
    expect(containDescription(code, 3)).toBe(code);
    expect(containDescription("````\n```\n# a", 3)).toBe("````\n```\n# a\n````");
  });
});
