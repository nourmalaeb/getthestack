import { beforeEach, describe, expect, test, vi } from "vitest";
import { DiffTooLarge, GitHubError } from "@/lib/core/types";
import * as github from "@/lib/github";
import { countDiff, fitsSum, loadStackDiff, MAX_DIFF_LINES } from "@/lib/stack";
import { merged, pull, sha, stack } from "../build";

vi.mock("@/lib/github", { spy: true });

const diff = `diff --git a/a.ts b/a.ts
index 1..2 100644
--- a/a.ts
+++ b/a.ts
@@ -1,3 +1,3 @@
 same
-old
+new
+++counter;
-- sql comment
diff --git a/b.ts b/b.ts
--- a/b.ts
+++ b/b.ts
@@ -1 +1 @@
+b
\\ No newline at end of file
`;

test("countDiff counts inside hunks only, even lines that look like headers", () => {
  expect(countDiff(diff)).toEqual({ additions: 3, deletions: 2 });
  expect(countDiff("")).toEqual({ additions: 0, deletions: 0 });
});

test("fitsSum needs both to fit", () => {
  const sum = { additions: 3, deletions: 2 };
  expect(fitsSum(sum, sum)).toBe(true);
  expect(fitsSum({ additions: 4, deletions: 0 }, sum)).toBe(false);
  expect(fitsSum({ additions: 0, deletions: 3 }, sum)).toBe(false);
});

describe("loadStackDiff", () => {
  const compare = vi.mocked(github.getCompareDiff);

  /** Serves a stack of two pull requests that add this many lines each. */
  function serve(additions: number, over: Parameters<typeof pull>[1] = {}) {
    const pulls = [1, 2].map((n) => pull(n, { additions, deletions: 2, ...over }));
    vi.mocked(github.getStack).mockResolvedValue({ ...stack(pulls), fetched_at: "" });
    vi.mocked(github.getPull).mockImplementation(async (_o, _r, n) => ({
      ...pulls[n - 1],
      fetched_at: "",
    }));
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(github.getPullDiff).mockImplementation(async (_o, _r, n) => `layer ${n}\n`);
    compare.mockResolvedValue(diff);
  });

  const layers = "layer 1\nlayer 2\n";
  const load = () => loadStackDiff("o", "r", "7");

  test("compares the base to the top's head", async () => {
    serve(10);
    expect(await load()).toBe(diff);
    expect(compare).toHaveBeenCalledWith("o", "r", "main", sha(2));
  });

  test("compares merge commits once merged", async () => {
    serve(10, { ...merged, merge_commit_sha: "abc" });
    await load();
    expect(compare).toHaveBeenCalledWith("o", "r", "abc^", "abc");
  });

  test("gives each layer's diff when the compare has unrelated work in it", async () => {
    serve(1);
    expect(await load()).toBe(layers);
  });

  test.each([404, 422])("gives each layer's diff when the compare is a %i", async (status) => {
    serve(10);
    compare.mockRejectedValue(new GitHubError(status, "no"));
    expect(await load()).toBe(layers);
  });

  test("doesn't ask again after a rate limit", async () => {
    serve(10);
    compare.mockRejectedValue(new GitHubError(403, "slow down", 30));
    await expect(load()).rejects.toThrow("slow down");
    expect(github.getPullDiff).not.toHaveBeenCalled();
  });

  test("refuses more than MAX_DIFF_LINES without asking GitHub", async () => {
    serve(MAX_DIFF_LINES / 2 - 2);
    await expect(load()).resolves.toBe(diff);
    compare.mockClear();
    serve(MAX_DIFF_LINES / 2 - 1);
    await expect(load()).rejects.toThrow(DiffTooLarge);
    expect(compare).not.toHaveBeenCalled();
  });
});
