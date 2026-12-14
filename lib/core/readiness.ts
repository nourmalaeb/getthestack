import { GitHubError, type PullRequest, type Readiness } from "./types";

/*
 * The GraphQL query for pull requests' merge state, and what its answer
 * means. Shared by every source: the site sends it with its app token, the
 * CLI through `gh api graphql`.
 */

type GraphQLPull = {
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  commits: { nodes: { commit: { statusCheckRollup: { state: string } | null } }[] };
  baseRef: { compare: { behindBy: number } | null } | null;
  reviewThreads: {
    nodes: {
      isResolved: boolean;
      path: string;
      line: number | null;
      comments: { nodes: { author: { login: string } | null; body: string; url: string }[] };
    }[];
  };
};

const CHECKS: Record<string, Readiness["checks"]> = {
  SUCCESS: "success",
  FAILURE: "failure",
  ERROR: "failure",
  PENDING: "pending",
  EXPECTED: "pending",
};

const REVIEW: Record<NonNullable<GraphQLPull["reviewDecision"]>, Readiness["review_decision"]> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  REVIEW_REQUIRED: "review_required",
};

const MERGEABLE: Record<GraphQLPull["mergeable"], Readiness["mergeable"]> = {
  MERGEABLE: "mergeable",
  CONFLICTING: "conflicting",
  UNKNOWN: "unknown",
};

/** The answer to readinessQuery. */
export type ReadinessResponse = {
  data?: { repository: Record<string, GraphQLPull | null> | null };
  errors?: { message: string; path?: (string | number)[] }[];
};

/**
 * One query for CI, review and merge state of all of `pulls`. It takes
 * $owner and $repo as variables.
 */
export function readinessQuery(pulls: PullRequest[]) {
  // Numbers and SHAs come from GitHub, but they're written into the query,
  // so check them.
  const fields = pulls.map(({ number, head: { sha } }) => {
    if (!Number.isInteger(number) || !/^[0-9a-f]{40}$/.test(sha)) {
      throw new GitHubError(502, `Unexpected pull request ${number}`);
    }
    return `p${number}: pullRequest(number: ${number}) {
      mergeable
      reviewDecision
      commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      baseRef { compare(headRef: "${sha}") { behindBy } }
      reviewThreads(first: 100) {
        nodes {
          isResolved
          path
          line
          comments(first: 1) { nodes { author { login } body url } }
        }
      }
    }`;
  });
  return `query($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) { ${fields.join("\n")} }
  }`;
}

/** Readiness for each of `pulls`, by number, from readinessQuery's answer. */
export function parseReadiness(res: ReadinessResponse, pulls: PullRequest[], fetchedAt?: string) {
  const repository = res.data?.repository;
  if (!repository) throw new GitHubError(502, res.errors?.[0]?.message ?? "GitHub GraphQL failed");
  // Errors can come with partial data, the failed fields null. A null field
  // would read as a real value (no CI, say), so drop those pull requests.
  const failed = new Set(res.errors?.map((e) => e.path?.[1]));

  const readiness = new Map<number, Readiness>();
  for (const { number } of pulls) {
    const pr = repository[`p${number}`];
    if (!pr || failed.has(`p${number}`)) continue;
    const rollup = pr.commits.nodes[0]?.commit.statusCheckRollup;
    const compare = pr.baseRef?.compare;
    readiness.set(number, {
      checks: rollup ? (CHECKS[rollup.state] ?? "pending") : "none",
      review_decision: pr.reviewDecision ? (REVIEW[pr.reviewDecision] ?? null) : null,
      mergeable: MERGEABLE[pr.mergeable] ?? "unknown",
      needs_rebase: compare ? compare.behindBy > 0 : null,
      threads: pr.reviewThreads.nodes.flatMap(({ isResolved, path, line, comments }) => {
        const first = comments.nodes[0];
        if (isResolved || !first) return [];
        return [{ path, line, author: first.author?.login ?? null, body: first.body, url: first.url }];
      }),
      fetched_at: fetchedAt,
    });
  }
  return readiness;
}
