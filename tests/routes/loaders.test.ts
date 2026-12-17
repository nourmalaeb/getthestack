import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { GitHubError, NoBranchPull, StackPullMissing } from "@/lib/core/types";
import { diagnose } from "@/lib/diagnose";
import { loadBranch, loadLayerDiff, loadPull, loadStack, loadStackFiles, loadStacks, stackLines } from "@/lib/stack";
import { answer, RECORDED, REPO } from "../github";
import { stubGitHub } from "../site";

const { owner, repo, merged, open, single, missing } = RECORDED;
const notFound = { status: 404, body: { message: "Not Found" } };

beforeEach(() => void stubGitHub());
afterEach(() => void vi.unstubAllGlobals());

const numbers = (pulls: readonly { number: number }[] | undefined) => pulls?.map((p) => p.number);

describe("loadStack", () => {
  test("loads its pull requests, bottom first", async () => {
    const { stack, pulls } = await loadStack(owner, repo, String(merged.stack));
    expect(stack).toMatchObject({ number: merged.stack, open: false, base: { ref: "main" } });
    expect(numbers(pulls)).toEqual(merged.pulls);
    // Merged: there's no readiness to ask for.
    expect(pulls.map((p) => p.readiness)).toEqual([null, null, null]);
  });

  test("gives open ones their readiness", async () => {
    const { pulls } = await loadStack(owner, repo, String(open.stack));
    const [bottom] = pulls;
    expect(numbers(pulls)).toEqual(open.pulls);
    expect(bottom.readiness).toMatchObject({ checks: "success", mergeable: "mergeable" });
    expect(bottom.readiness?.check_runs).toContainEqual(expect.objectContaining({ name: "check" }));
    expect(bottom.readiness?.deployments).toMatchObject([
      { environment: "Preview", url: "https://getthestack-git-tests-runner-nrmlb.vercel.app" },
    ]);
  });

  test("still loads when GitHub won't give readiness", async () => {
    stubGitHub({ overrides: { "/graphql": { status: 502, body: {} } } });
    const { pulls } = await loadStack(owner, repo, String(open.stack));
    expect(pulls.map((p) => p.readiness)).toEqual([null, null]);
  });

  test("names a pull request that's missing from it", async () => {
    const [, gone] = merged.pulls;
    stubGitHub({ overrides: { [`${REPO}/pulls/${gone}`]: notFound } });
    const error = await loadStack(owner, repo, String(merged.stack)).catch((e) => e);
    expect(error).toBeInstanceOf(StackPullMissing);
    expect(error).toMatchObject({ status: 404, pull: gone });
  });

  test.each(["0", "x", "1.5", String(missing.number)])("is a 404 for stack %s", async (number) => {
    await expect(loadStack(owner, repo, number)).rejects.toMatchObject({ status: 404 });
  });

  test("is a 404 for a private repository, before asking about its stacks", async () => {
    const fetch = stubGitHub({
      overrides: { [REPO]: { status: 200, body: { full_name: `${owner}/${repo}`, private: true } } },
    });
    await expect(loadStack(owner, repo, String(merged.stack))).rejects.toMatchObject({ status: 404 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("loadPull", () => {
  // #72: GitHub's pull request says which stack it's in, but once didn't.
  test("finds a pull request's stack without its word for it", async () => {
    const [, middle] = merged.pulls;
    const path = `${REPO}/pulls/${middle}`;
    const body = { ...(answer(path).body as object), stack: undefined };
    stubGitHub({ overrides: { [path]: { status: 200, body } } });
    const { pull, loaded } = await loadPull(owner, repo, String(middle));
    expect(pull.number).toBe(middle);
    expect(loaded?.stack.number).toBe(merged.stack);
  });

  test("has no stack for one that isn't in any", async () => {
    const { pull, loaded } = await loadPull(owner, repo, String(single.pull));
    expect(pull.number).toBe(single.pull);
    expect(loaded).toBeNull();
  });

  test("treats a repository without stacks as having none", async () => {
    stubGitHub({ overrides: { [`${REPO}/stacks?pull_request=${single.pull}`]: notFound } });
    expect((await loadPull(owner, repo, String(single.pull))).loaded).toBeNull();
  });

  test("is a 404 when it's missing or private", async () => {
    await expect(loadPull(owner, repo, String(missing.number))).rejects.toMatchObject({ status: 404 });
    const path = `${REPO}/pulls/${single.pull}`;
    const found = answer(path).body as { base: { repo: object } };
    const body = { ...found, base: { ...found.base, repo: { ...found.base.repo, private: true } } };
    stubGitHub({ overrides: { [path]: { status: 200, body } } });
    await expect(loadPull(owner, repo, String(single.pull))).rejects.toMatchObject({ status: 404 });
  });
});

describe("loadBranch", () => {
  test("falls back to a merged pull request, and finds its stack", async () => {
    const { pull, loaded } = await loadBranch(owner, repo, merged.branch);
    expect(pull.head.ref).toBe(merged.branch);
    expect(loaded?.stack.number).toBe(merged.stack);
  });

  test("works for one that isn't stacked", async () => {
    const { pull, loaded } = await loadBranch(owner, repo, single.branch);
    expect(pull.number).toBe(single.pull);
    expect(loaded).toBeNull();
  });

  test("throws NoBranchPull when there's none, saying when it looked", async () => {
    const error = await loadBranch(owner, repo, missing.branch).catch((e) => e);
    expect(error).toBeInstanceOf(NoBranchPull);
    expect(error.fetchedAt).toBeTruthy();
  });
});

describe("loadStacks", () => {
  const recorded = answer(`${REPO}/stacks?per_page=100&page=1`).body as { number: number; open: boolean }[];

  test("lists them with titles, filtered by state", async () => {
    const all = await loadStacks(owner, repo, { state: "all" });
    expect(numbers(all.stacks)).toEqual(numbers(recorded));
    expect(all).toMatchObject({ complete: true });
    expect(all.titles[merged.pulls[0]]).toBe("Fit the stack page's header into one stats line");
    const closed = await loadStacks(owner, repo, { state: "closed" });
    expect(numbers(closed.stacks)).toEqual(numbers(recorded.filter((s) => !s.open)));
  });

  test("filters by author, whatever the case", async () => {
    const by = async (author: string) => (await loadStacks(owner, repo, { state: "all", author })).stacks;
    expect(await by(owner.toUpperCase())).toHaveLength(recorded.length);
    expect(await by("someone-else")).toEqual([]);
  });

  test("reads every page, and keeps a stack on two of them once", async () => {
    const page = (n: number, body: unknown[]) => ({
      [`${REPO}/stacks?per_page=100&page=${n}`]: {
        status: 200,
        headers: { link: '<https://api.github.com/x?per_page=100&page=2>; rel="last"' },
        body,
      },
    });
    const overrides = { ...page(1, recorded.slice(0, 3)), ...page(2, recorded.slice(2)) };
    stubGitHub({ overrides });
    const { stacks } = await loadStacks(owner, repo, { state: "all" });
    expect(numbers(stacks)).toEqual(numbers(recorded));
  });

  test("lists them without titles when GraphQL fails", async () => {
    stubGitHub({ overrides: { "/graphql": { status: 401, body: {} } } });
    const list = await loadStacks(owner, repo, { state: "all" });
    expect(list.stacks).toHaveLength(recorded.length);
    expect(list.titles).toEqual({});
  });
});

describe("the whole stack's changes", () => {
  test("are counted from one compare", async () => {
    const loaded = await loadStack(owner, repo, String(merged.stack));
    const lines = await stackLines(loaded);
    expect(lines.exact).toBe(true);
    // Fewer than the layers' sum: some lines changed twice.
    expect(lines.additions).toBeLessThan(loaded.pulls.reduce((n, p) => n + p.additions, 0));
  });

  test("name the layers that changed each file", async () => {
    const { files } = await loadStackFiles(owner, repo, String(merged.stack));
    expect(files?.length).toBeGreaterThan(0);
    for (const { layers } of files ?? []) expect(layers.length).toBeGreaterThan(0);
    expect(new Set(files?.flatMap((f) => f.layers))).toEqual(new Set([1, 2, 3]));
  });

  test("follow a file renamed along the way", async () => {
    const file = (filename: string, previous_filename?: string) => ({
      filename,
      previous_filename,
      status: "modified",
      additions: 1,
      deletions: 0,
    });
    const changed = (n: number) => `${REPO}/pulls/${merged.pulls[n]}/files?per_page=100&page=1`;
    const [bottom, , top] = merged.pulls.map(
      (n) => (answer(`${REPO}/pulls/${n}`).body as { merge_commit_sha: string }).merge_commit_sha,
    );
    const compare = `${REPO}/compare/${bottom}%5E...${top}?per_page=1`;
    stubGitHub({
      overrides: {
        [compare]: { status: 200, body: { files: [file("new.ts", "old.ts")] } },
        [changed(0)]: { status: 200, body: [file("old.ts")] },
        [changed(1)]: { status: 200, body: [file("other.ts")] },
        [changed(2)]: { status: 200, body: [file("new.ts", "old.ts")] },
      },
    });
    const { files } = await loadStackFiles(owner, repo, String(merged.stack));
    expect(files).toMatchObject([{ filename: "new.ts", layers: [1, 3] }]);
  });

  test("are a layer's own for one layer", async () => {
    const diff = await loadLayerDiff(owner, repo, String(merged.stack), "2");
    expect(diff).toMatch(/^diff --git /);
    await expect(loadLayerDiff(owner, repo, String(merged.stack), "4")).rejects.toThrow("No layer 4");
  });
});

describe("diagnose", () => {
  test.each([
    [owner, repo, { owner: "ok", repo: "ok", number: "missing" }],
    [owner, missing.repo, { owner: "ok", repo: "missing", number: "unchecked" }],
    [missing.owner, missing.repo, { owner: "missing", repo: "unchecked", number: "unchecked" }],
  ])("%s/%s", async (o, r, diagnosis) => {
    expect(await diagnose(o, r)).toEqual(diagnosis);
  });

  test("blames nothing when GitHub is rate limiting", async () => {
    stubGitHub({ overrides: { [REPO]: { status: 403, headers: { "retry-after": "30" }, body: {} } } });
    const unchecked = { owner: "unchecked", repo: "unchecked", number: "unchecked", retryAfter: 30 };
    expect(await diagnose(owner, repo)).toEqual(unchecked);
  });
});

test("a rate limit says when it resets", async () => {
  const reset = String(Math.floor(Date.now() / 1000) + 100);
  const headers = { "x-ratelimit-remaining": "0", "x-ratelimit-reset": reset };
  stubGitHub({ overrides: { [REPO]: { status: 403, headers, body: {} } } });
  const error = await loadStack(owner, repo, String(merged.stack)).catch((e) => e);
  expect(error).toBeInstanceOf(GitHubError);
  expect(error.retryAfter).toBeGreaterThan(90);
  expect(error.retryAfter).toBeLessThanOrEqual(100);
});
