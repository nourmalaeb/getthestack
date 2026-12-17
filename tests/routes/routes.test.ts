import { revalidateTag } from "next/cache";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { RECORDED, REPO } from "../github";
import { get, location, stubGitHub } from "../site";

// It only works inside a Next request.
vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

const { owner, repo, merged, open, single, missing } = RECORDED;
const site = `/${owner}/${repo}`;
const STACK = `${site}/stacks/${merged.stack}`;
const [, middle] = merged.pulls;

// Fixed, so that asking twice gives the same body: it says when its data is from.
beforeEach(() => void stubGitHub({ date: new Date("2026-01-01T00:00:00Z") }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const json = async (path: string) => (await get(path)).json();

describe("what each URL gives", () => {
  test("a stack as JSON", async () => {
    const res = await get(`${STACK}.json`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toMatchObject({
      owner,
      repo,
      number: merged.stack,
      pull_requests: merged.pulls.map((number, i) => ({ position: i + 1, number, status: "merged" })),
    });
  });

  test("a stack as Markdown, by extension or by Accept", async () => {
    const res = await get(`${STACK}.md`);
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    const body = await res.text();
    expect(body).toMatch(`# Stack #${merged.stack} · ${owner}/${repo}`);
    const asked = await get(STACK, { accept: "text/markdown, text/html;q=0.5" });
    expect(await asked.text()).toBe(body);
  });

  test("a pull request gives its stack, focused on it", async () => {
    for (const path of [`${site}/pull/${middle}.json`, `${site}/branch/${merged.branch}.json`]) {
      expect(await json(path)).toMatchObject({
        stacked: true,
        number: merged.stack,
        focus: { number: middle, position: 2 },
      });
    }
    const md = await get(`${site}/pull/${middle}`, { accept: "text/markdown" });
    expect(await md.text()).toContain(`You are looking at #${middle}, layer 2 of 3.`);
  });

  test("a pull request that isn't stacked says so", async () => {
    expect(await json(`${site}/pull/${single.pull}.json`)).toMatchObject({
      stacked: false,
      pull_request: { number: single.pull },
    });
    const md = await get(`${site}/branch/${single.branch}.md`);
    expect(await md.text()).toContain("This pull request isn't part of a stack.");
  });

  test("the options reach the output", async () => {
    const query = "fields=number,body,check_runs&bodies=none&checks=1&deployments=true&threads";
    const { focus, pull_requests } = await json(
      `${site}/stacks/${open.stack}.json?focus=${open.pulls[1]}&${query}`,
    );
    expect(focus).toEqual({ number: open.pulls[1], position: 2 });
    expect(Object.keys(pull_requests[0])).toEqual(["number", "body", "check_runs"]);
    expect(pull_requests[0].body).toBeNull();
    expect(pull_requests[0].check_runs.length).toBeGreaterThan(0);
  });

  test("the list of stacks", async () => {
    expect(await json(`${site}/stacks.json?state=closed&author=@${owner}`)).toMatchObject({
      state: "closed",
      author: owner,
      stacks: expect.arrayContaining([expect.objectContaining({ number: merged.stack, status: "merged" })]),
    });
    const md = await get(`${site}/stacks.md`);
    expect(await md.text()).toContain(`# Stacks · ${owner}/${repo}`);
  });

  test("diffs, as plain text", async () => {
    for (const path of [`${STACK}.diff`, `${STACK}/2.diff`, `${site}/pull/${single.pull}.diff`]) {
      const res = await get(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(await res.text()).toMatch(/^diff --git /);
    }
  });
});

const DATA = [
  `${STACK}.json`,
  `${STACK}.md`,
  `${STACK}.diff`,
  `${STACK}/2.diff`,
  `${site}/pull/${middle}.json`,
  `${site}/pull/${middle}.md`,
  `${site}/pull/${single.pull}.diff`,
  `${site}/branch/${merged.branch}.json`,
  `${site}/stacks.json`,
  `${site}/stacks.md`,
];

describe.each(DATA)("%s", (path) => {
  test("is a 304 for a client that has it", async () => {
    const first = await get(path);
    const etag = first.headers.get("etag") ?? "";
    expect(etag).toMatch(/^"[\w-]{27}"$/);
    expect(first.headers.get("cache-control")).toBe("no-cache");
    for (const tags of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
      const again = await get(path, { "if-none-match": tags });
      expect(again.status, tags).toBe(304);
      expect(await again.text()).toBe("");
      expect(again.headers.get("etag")).toBe(etag);
    }
    expect((await get(path, { "if-none-match": '"other"' })).status).toBe(200);
  });

  test("can be fetched by any site", async () => {
    const { headers } = await get(path);
    expect(headers.get("access-control-allow-origin")).toBe("*");
    expect(headers.get("access-control-allow-headers")).toContain("If-None-Match");
    expect(headers.get("access-control-expose-headers")).toBe("ETag, Retry-After");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
  });
});

describe("errors", () => {
  test.each([
    [`${site}/stacks/${missing.number}.json`, 404, "not_found", "Stack not found"],
    [`${site}/pull/${missing.number}.json`, 404, "not_found", "Pull request not found"],
    [
      `${site}/branch/${missing.branch}.json`,
      404,
      "not_found",
      `No pull request from branch ${missing.branch}`,
    ],
    [`/${owner}/${missing.repo}/stacks.json`, 404, "not_found", "Repository not found"],
    [`${STACK}.json?focus=1`, 400, "invalid_parameter", "Pull request #1 isn't in this stack"],
    [`${STACK}.json?focus=x`, 400, "invalid_parameter", 'focus must be a pull request number, not "x"'],
    [
      `${STACK}.json?bodies=some`,
      400,
      "invalid_parameter",
      "bodies must be one of none, first-paragraph, full",
    ],
    [`${STACK}.json?checks=yes`, 400, "invalid_parameter", "checks must be 1 or 0"],
    [`${site}/stacks.json?state=merged`, 400, "invalid_parameter", "state must be one of open, closed, all"],
  ])("%s is a %i %s", async (path, status, code, error) => {
    const res = await get(path);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error, code });
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    // The same in words where the body isn't JSON.
    const text = await get(path.replace(".json", ".md"));
    expect(text.status).toBe(status);
    expect(await text.text()).toBe(`${error}\n`);
  });

  test("an unknown field lists the ones there are", async () => {
    const res = await get(`${STACK}.json?fields=nope`);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("Fields: position, number, title");
  });

  test("a missing layer", async () => {
    const res = await get(`${STACK}/4.diff`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Stack or layer not found\n");
  });

  test("a pull request missing from a stack is named", async () => {
    stubGitHub({ overrides: { [`${REPO}/pulls/${middle}`]: { status: 404, body: {} } } });
    expect((await json(`${STACK}.json`)).error).toBe(`Pull request #${middle} in the stack not found`);
  });

  test("a diff GitHub won't make, or that's too large, is a 422", async () => {
    const asked = stubGitHub();
    await get(`${STACK}.diff`);
    const { href } = new URL(String(asked.mock.calls.at(-1)?.[0]));
    const compare = href.replace("https://api.github.com", "");
    expect(compare).toContain("/compare/");
    const huge = "x".repeat(10 * 1024 * 1024 + 1);
    for (const answer of [
      { status: 406, body: {} },
      { status: 200, body: huge },
    ]) {
      stubGitHub({ overrides: { [compare]: answer } });
      const res = await get(`${STACK}.diff`);
      expect(res.status).toBe(422);
      expect(await res.text()).toContain("too large");
    }
  });

  test("a rate limit is a 503 that says when to come back", async () => {
    stubGitHub({ overrides: { [REPO]: { status: 429, headers: { "retry-after": "30" }, body: {} } } });
    const res = await get(`${STACK}.json`);
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("30");
    expect(await res.json()).toMatchObject({ code: "rate_limited", retry_after: 30 });
  });

  test("GitHub failing is a 502", async () => {
    stubGitHub({ overrides: { [REPO]: { status: 500, body: {} } } });
    const res = await get(`${STACK}.json`);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "upstream_error" });
  });
});

describe("?fresh=1", () => {
  const expired = () => vi.mocked(revalidateTag).mock.calls.map(([tag]) => tag);
  const old = new Date(Date.now() - 60_000);

  test("expires everything behind a stack that's old enough", async () => {
    stubGitHub({ date: old });
    await get(`${STACK}.json?fresh=1`);
    expect(expired()).toEqual([
      `stack:${owner}/${repo}/${merged.stack}`,
      ...merged.pulls.map((n) => `pull:${owner}/${repo}/${n}`),
    ]);
  });

  test("leaves recent data alone", async () => {
    stubGitHub();
    await get(`${STACK}.json?fresh=1`);
    expect(expired()).toEqual([]);
  });

  test("looks again for a branch that had no pull request", async () => {
    const fetch = stubGitHub({ date: old });
    expect((await get(`${site}/branch/${missing.branch}.json?fresh=1`)).status).toBe(404);
    expect(expired()).toEqual([expect.stringMatching(`^branch:${owner}/${repo}/`)]);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});

describe("redirects", () => {
  test.each([
    [`${site}/stack/58`, `${site}/stacks/58`],
    [`${site}/stack/58.json`, `${site}/stacks/58.json`],
    [`${site}/stack/58.diff`, `${site}/stacks/58.diff`],
    [`${site}/stack/58?focus=56`, `${site}/stacks/58?focus=56`],
    [`${site}/tree/${merged.branch}`, `${site}/branch/${merged.branch}`],
    ["/go?q=o/r%2312", "/o/r/pull/12"],
    ["/go?q=https://github.com/o/r/pull/12/files", "/o/r/pull/12"],
    ["/go?q=https://github.com/o/r/stack/3", "/o/r/stacks/3"],
    ["/go?q=https://github.com/o/r/tree/a/b", "/o/r/branch/a/b"],
    ["/go?q=o/r", "/o/r/stacks"],
    ["/go?q=https://github.com/o/r.git", "/o/r/stacks"],
    ["/go?q=two words", "/?error=two%20words"],
    ["/go", "/?error="],
  ])("%s goes to %s", async (from, to) => {
    const res = await get(from);
    expect(res.status).toBe(307);
    expect(location(res)).toBe(to);
  });
});
