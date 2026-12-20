import { describe, expect, test } from "vitest";
import {
  pullLookupToMarkdown,
  stackListToMarkdown,
  stackToMarkdown,
} from "@/lib/core/markdown";
import {
  PULL_FIELDS,
  pullLookupToJson,
  type StackList,
  stackListToJson,
  stackToJson,
} from "@/lib/core/stack";
import { InvalidOption, type Readiness } from "@/lib/core/types";
import { closed, loaded, merged, pull, readiness, stack } from "../build";

const at = "2026-01-05T00:00:00.000Z";

const busy: Partial<Readiness> = {
  checks: "failure",
  review_decision: "review_required",
  mergeable: "conflicting",
  needs_rebase: true,
  threads: [
    { path: "a.ts", line: 3, author: "bob", body: "Why\nthis?", url: "https://t/1" },
    { path: "b`.ts", line: null, author: null, body: "x".repeat(600), url: "https://t/2" },
  ],
  check_runs: [
    { name: "test", result: "failure", url: "https://ci/1" },
    { name: "deploy", result: "pending", url: null },
    { name: "lint", result: "success", url: "https://ci/2" },
    { name: "types", result: "success", url: "https://ci/3" },
    { name: "docs", result: "skipped", url: null },
  ],
  checks_total: 8,
  deployments: [
    {
      environment: "Preview",
      state: "success",
      url: "https://branch.example",
      deployment_url: "https://own.example",
      log_url: "https://log.example",
      created_at: at,
    },
    {
      environment: "Docs",
      state: "failure",
      url: null,
      deployment_url: null,
      log_url: "https://log.example/docs",
      created_at: at,
    },
  ],
};

/** Merged, then blocked for several reasons, then ready. */
const example = loaded(
  [
    pull(1, { ...merged, fetched_at: at }),
    pull(2, {
      title: "Pipes | and `code`",
      body: "# Why\n\nFirst `part`.\n\nSecond part.\n\n## Later\n\n```sh\nopen fence",
      comments: 1,
      review_comments: 2,
      changed_files: 4,
      readiness: readiness(busy),
      fetched_at: at,
    }),
    pull(3, { body: null, fetched_at: at }),
  ],
  { fetched_at: at },
);

const everything = { focus: 2, threads: true, checks: true, deployments: true };

describe("Markdown", () => {
  test("a stack, by default", () => {
    expect(stackToMarkdown(example)).toMatchSnapshot();
  });

  test("a stack, with everything", () => {
    expect(stackToMarkdown(example, everything)).toMatchSnapshot();
  });

  test("first paragraphs and no descriptions", () => {
    const first = stackToMarkdown(example, { bodies: "first-paragraph" });
    expect(first).toContain("First `part`.");
    expect(first).not.toContain("Second part.");
    expect(first).toContain("_First paragraph only. Full description: https://github.com/o/r/pull/2_");
    expect(stackToMarkdown(example, { bodies: "none" })).not.toContain("### Description");
  });

  test("says when every open layer can merge", () => {
    expect(stackToMarkdown(loaded([pull(1), pull(2)]))).toContain("**Ready:**");
    expect(stackToMarkdown(loaded([pull(1, { readiness: null })]))).not.toContain("**Ready:**");
  });

  test("a pull request that isn't in a stack", () => {
    expect(pullLookupToMarkdown("o", "r", { pull: pull(9), loaded: null })).toMatchSnapshot();
  });

  test("a pull request's stack is focused on it", () => {
    const lookup = { pull: example.pulls[2], loaded: example };
    // ?focus= is ignored: the pull request looked up is the focus.
    expect(pullLookupToMarkdown("o", "r", lookup, { focus: 1 })).toContain(
      "You are looking at #3, layer 3 of 3 (top). It builds on #2, and nothing builds on it.",
    );
  });
});

describe("JSON", () => {
  test("a stack, by default", () => {
    expect(stackToJson(example)).toMatchSnapshot();
  });

  test("threads, checks and deployments come only when asked for", () => {
    const [, plain] = stackToJson(example).pull_requests;
    expect(plain).toMatchObject({ checks: "failure", open_threads: 2 });
    for (const key of ["threads", "check_runs", "checks_total", "deployments"]) {
      expect(plain).not.toHaveProperty(key);
    }
    const full = stackToJson(example, everything);
    expect(full.focus).toEqual({ number: 2, position: 2 });
    expect(full.pull_requests[1]).toMatchObject({
      check_runs: busy.check_runs,
      checks_total: 8,
      deployments: busy.deployments,
      threads: [{ body: "Why\nthis?" }, { body: `${"x".repeat(500)}…` }],
    });
    // Asked for, but a merged pull request has none.
    expect(full.pull_requests[0]).toMatchObject({ threads: null, check_runs: null, deployments: null });
  });

  test("bodies", () => {
    const bodies = (value: "none" | "first-paragraph") =>
      stackToJson(example, { bodies: value }).pull_requests.map((p) => p.body);
    expect(bodies("none")).toEqual([null, null, null]);
    expect(bodies("first-paragraph")).toEqual(["What 1 does.", "First `part`.", null]);
  });

  test("fields keeps only those named", () => {
    expect(stackToJson(example, { fields: ["position", "number"] }).pull_requests).toEqual([
      { position: 1, number: 1 },
      { position: 2, number: 2 },
      { position: 3, number: 3 },
    ]);
    expect(() => stackToJson(example, { fields: ["number", "nope"] })).toThrow(InvalidOption);
    expect(() => stackToJson(example, { fields: ["nope"] })).toThrow('Unknown field "nope"');
  });

  test("PULL_FIELDS lists every field there is", () => {
    const [first] = stackToJson(example, everything).pull_requests;
    expect(Object.keys(first)).toEqual([...PULL_FIELDS]);
  });

  test("owner and repo are in GitHub's casing", () => {
    expect(stackToJson({ ...example, owner: "O", repo: "R" })).toMatchObject({ owner: "o", repo: "r" });
  });

  test("a pull request, in a stack and not", () => {
    expect(pullLookupToJson("o", "r", { pull: example.pulls[0], loaded: example })).toMatchObject({
      stacked: true,
      number: 7,
      focus: { number: 1, position: 1 },
    });
    expect(pullLookupToJson("O", "R", { pull: pull(9), loaded: null }, { fields: ["number"] })).toEqual({
      stacked: false,
      owner: "o",
      repo: "r",
      fetched_at: null,
      pull_request: { number: 9 },
    });
  });

  test("a pull request that just left its stack has no focus", () => {
    expect(pullLookupToJson("o", "r", { pull: pull(9), loaded: example })).toMatchObject({ focus: null });
  });
});

describe("a list of stacks", () => {
  const list: StackList = {
    owner: "o",
    repo: "r",
    stacks: [
      stack([pull(3), pull(4, { draft: true })], { number: 2 }),
      stack([pull(1, merged), pull(2, closed)], { number: 1, base: { ref: "dev" } }),
    ],
    complete: false,
    fetched_at: at,
    filter: { state: "all", author: "ann" },
    titles: { 3: "Pipes | here" },
  };

  test("as JSON", () => {
    expect(stackListToJson(list)).toMatchSnapshot();
  });

  test("as Markdown", () => {
    expect(stackListToMarkdown(list)).toMatchSnapshot();
  });

  test("an empty one has no table", () => {
    const empty = { ...list, stacks: [], complete: true, filter: { state: "open" as const } };
    expect(stackListToMarkdown(empty)).toContain("Open stacks, newest first: 0 stacks.");
    expect(stackListToMarkdown(empty)).not.toContain("| Stack |");
  });
});
