import { describe, expect, test } from "vitest";
import { parseBodies, parseList, parsePositive } from "@/lib/core/options";
import { InvalidOption } from "@/lib/core/types";
import { parseRepo, parseTarget, parseTargetParts } from "@/lib/parse";

describe("parseTargetParts", () => {
  const pull = { owner: "o", repo: "r", kind: "pull", number: "12" };
  const stack = { owner: "o", repo: "r", kind: "stack", number: "3" };
  const branch = (name: string) => ({ owner: "o", repo: "r", kind: "branch", branch: name });

  test.each([
    ["https://github.com/o/r/pull/12", pull],
    ["https://github.com/o/r/pull/12/files#diff-1", pull],
    ["http://github.com/o/r/pull/12?w=1", pull],
    ["github.com/o/r/pull/12", pull],
    ["  o/r/pull/12\n", pull],
    ["o/r#12", pull],
    ["https://getthestack.vercel.app/o/r/pull/12.json", pull],
    ["https://github.com/o/r/stack/3", stack],
    ["o/r/stacks/3", stack],
    ["http://localhost.test:3000/o/r/stacks/3?focus=12", stack],
    ["https://github.com/o/r/tree/main", branch("main")],
    ["o/r/branch/feat/a/b", branch("feat/a/b")],
    ["o/r/tree/feat/a/?x=1", branch("feat/a")],
    ["o/r/tree/v1.2#readme", branch("v1.2")],
  ])("reads %j", (input, target) => {
    expect(parseTargetParts(input)).toEqual(target);
  });

  test.each(["", "hello", "12", "#12", "o/r", "o/r/issues/12", "o/r/pull/", "o/r/pull/x", "o/r#x"])(
    "isn't fooled by %j",
    (input) => {
      expect(parseTargetParts(input)).toBeNull();
    },
  );

  test("keeps dots in a repository's name", () => {
    expect(parseTargetParts("vercel/next.js#1")).toMatchObject({ owner: "vercel", repo: "next.js" });
  });
});

describe("parseRepo", () => {
  test.each([
    "o/r",
    "o/r/",
    "https://github.com/o/r",
    "https://github.com/o/r.git",
    "https://github.com/o/r?tab=readme",
    "github.com/o/r/pulls",
    "https://getthestack.vercel.app/o/r/stacks",
  ])("reads %j", (input) => {
    expect(parseRepo(input)).toEqual({ owner: "o", repo: "r" });
  });

  test("keeps dots in the name, but not .git", () => {
    expect(parseRepo("vercel/next.js")).toEqual({ owner: "vercel", repo: "next.js" });
    expect(parseRepo("vercel/next.js.git")).toEqual({ owner: "vercel", repo: "next.js" });
  });

  test.each(["", "o", "https://github.com/o", "two words", "o/r/issues"])("refuses %j", (input) => {
    expect(parseRepo(input)).toBeNull();
  });
});

test.each([
  ["o/r#12", "/o/r/pull/12"],
  ["https://github.com/o/r/stack/3", "/o/r/stacks/3"],
  ["o/r/tree/feat/a", "/o/r/branch/feat/a"],
  ["o/r", "/o/r/stacks"],
  ["nonsense", null],
])("parseTarget sends %j to %j", (input, path) => {
  expect(parseTarget(input)).toBe(path);
});

describe("options", () => {
  test("are undefined when not given", () => {
    for (const none of [null, undefined]) {
      expect(parsePositive(none, "focus")).toBeUndefined();
      expect(parseBodies(none)).toBeUndefined();
      expect(parseList(none)).toBeUndefined();
    }
  });

  test("parsePositive takes whole numbers above zero", () => {
    expect(parsePositive("12", "focus")).toBe(12);
    for (const bad of ["", "0", "-1", "1.5", "1e3", "x", " 1"]) {
      expect(() => parsePositive(bad, "focus")).toThrow(InvalidOption);
    }
  });

  test("parseBodies takes its three values", () => {
    for (const ok of ["none", "first-paragraph", "full"]) expect(parseBodies(ok)).toBe(ok);
    expect(() => parseBodies("some")).toThrow("none, first-paragraph, full");
  });

  test("parseList trims and drops blanks", () => {
    expect(parseList(" a, b,,c ")).toEqual(["a", "b", "c"]);
    expect(parseList("")).toEqual([]);
  });
});
