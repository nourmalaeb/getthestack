import type { ReadinessResponse } from "@/lib/core/readiness";
import type { LoadedStack } from "@/lib/core/stack";
import type { PullRequest, Readiness, Stack } from "@/lib/core/types";

/*
 * Small hand-written data for tests. Each builder gives a plain, valid value;
 * a test passes only what it's about.
 */

/** A commit SHA that's valid, and different for each `n`. */
export const sha = (n: number) => n.toString(16).padStart(40, "0");

export function readiness(over: Partial<Readiness> = {}): Readiness {
  return {
    checks: "success",
    review_decision: null,
    mergeable: "mergeable",
    needs_rebase: false,
    threads: [],
    check_runs: [],
    checks_total: 0,
    deployments: [],
    ...over,
  };
}

/** An open pull request, ready to merge. */
export function pull(number: number, over: Partial<PullRequest> = {}): PullRequest {
  return {
    number,
    title: `Change ${number}`,
    body: `What ${number} does.`,
    html_url: `https://github.com/o/r/pull/${number}`,
    state: "open",
    draft: false,
    merged_at: null,
    merge_commit_sha: null,
    head: { ref: `branch-${number}`, sha: sha(number) },
    base: { ref: "main", repo: { full_name: "o/r", private: false } },
    user: { login: "ann", avatar_url: "https://example.com/a.png", html_url: "https://github.com/ann" },
    additions: 10,
    deletions: 2,
    changed_files: 1,
    comments: 0,
    review_comments: 0,
    updated_at: "2026-01-02T00:00:00Z",
    readiness: readiness(),
    ...over,
  };
}

export const merged = {
  state: "closed",
  merged_at: "2026-01-03T00:00:00Z",
  readiness: null,
} satisfies Partial<PullRequest>;

export const closed = { state: "closed", readiness: null } satisfies Partial<PullRequest>;

/** One of each status. */
export const STATUSES: Partial<PullRequest>[] = [merged, closed, { draft: true }, {}];

export type PullNode = NonNullable<NonNullable<ReadinessResponse["data"]>["repository"]>[string] & {};
type Commit = PullNode["commits"]["nodes"][number]["commit"];
export type Context = NonNullable<NonNullable<Commit["checkList"]>["contexts"]["nodes"][number]>;

/** GraphQL's answer for a pull request that's ready to merge. */
export function node({ commit, ...over }: Partial<PullNode> & { commit?: Partial<Commit> } = {}): PullNode {
  return {
    mergeable: "MERGEABLE",
    reviewDecision: null,
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: { state: "SUCCESS" },
            checkList: { contexts: { totalCount: 0, nodes: [] } },
            deployments: { nodes: [] },
            ...commit,
          },
        },
      ],
    },
    baseRef: { compare: { behindBy: 0 } },
    comments: { nodes: [] },
    reviewThreads: { nodes: [] },
    ...over,
  };
}

export const checkRun = (name: string, status: string, conclusion: string | null = null): Context => ({
  __typename: "CheckRun",
  name,
  status,
  conclusion,
  detailsUrl: `https://ci.example/${name}`,
});

export function stack(pulls: PullRequest[], over: Partial<Stack> = {}): Stack {
  return {
    id: 1,
    number: 7,
    base: { ref: "main" },
    open: pulls.some((p) => p.state === "open"),
    created_at: "2026-01-01T00:00:00Z",
    pull_requests: pulls.map(({ number, state, draft, merged_at, head }) => ({
      number,
      state,
      draft,
      merged_at,
      head,
    })),
    ...over,
  };
}

/** A stack of `pulls`, bottom first, each based on the one before it. */
export function loaded(pulls: PullRequest[], over: Partial<Stack> = {}): LoadedStack {
  const based = pulls.map((p, i) =>
    i ? { ...p, base: { ...p.base, ref: pulls[i - 1].head.ref } } : p,
  );
  return { owner: "o", repo: "r", stack: stack(based, over), pulls: based };
}
