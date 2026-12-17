import { describe, expect, test } from "vitest";
import { assertRepo, isValidOwner } from "@/lib/core/repo";
import { GitHubError } from "@/lib/core/types";

describe("assertRepo", () => {
  test.each([
    ["nourmalaeb", "getthestack"],
    ["vercel", "next.js"],
    ["a-b", "_x-1.y"],
  ])("allows %s/%s", (owner, repo) => {
    expect(() => assertRepo(owner, repo)).not.toThrow();
  });

  // They go into API paths, so anything that could change the path must fail.
  test.each([
    ["o", ".."],
    ["o", "."],
    ["o", "a/b"],
    ["o", "a?b"],
    ["o", ""],
    ["-o", "r"],
    ["o.o", "r"],
    ["o".repeat(40), "r"],
    ["o", "r".repeat(101)],
  ])("refuses %j/%j as a 404", (owner, repo) => {
    expect(() => assertRepo(owner, repo)).toThrow(GitHubError);
    expect(() => assertRepo(owner, repo)).toThrow(expect.objectContaining({ status: 404 }));
  });
});

test("isValidOwner allows GitHub logins only", () => {
  expect(isValidOwner("op-bot-common")).toBe(true);
  expect(isValidOwner("next.js")).toBe(false);
  expect(isValidOwner("a b")).toBe(false);
});
