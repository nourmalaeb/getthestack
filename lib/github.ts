import "server-only";
import { createHash } from "node:crypto";
import { GitHubError, type PullRequest, type Readiness, type Stack } from "./core/types";
import { API, getGitHubToken, invalidateGitHubToken } from "./github-token";

export { GitHubError };
export type { PullRequest, Stack, StackPullRef } from "./core/types";

// Stacks change as PRs are pushed/merged, but not second-to-second.
const REVALIDATE_SECONDS = 60;

/**
 * Cache tags for the data behind a stack, so a reader can ask for it fresh
 * (see lib/stack.ts). Lowercase: GitHub ignores case in owner and repo.
 */
export const cacheTag = {
  stack: (owner: string, repo: string, n: number) => `stack:${owner}/${repo}/${n}`.toLowerCase(),
  pull: (owner: string, repo: string, n: number) => `pull:${owner}/${repo}/${n}`.toLowerCase(),
  branch: (owner: string, repo: string, branch: string) =>
    // Tags are capped at 256 characters, and owner, repo and branch together
    // can be longer. A hash keeps every branch's tag short and its own.
    `branch:${owner}/${repo}/`.toLowerCase() +
    createHash("sha256").update(branch).digest("base64url").slice(0, 22),
};

type Options = {
  accept?: string;
  tags?: string[];
  /** A JSON body, sent as a POST (GraphQL). Cached like a GET all the same. */
  body?: unknown;
};

/**
 * A GitHub API response, and when GitHub sent it. Responses are cached, so
 * that may be up to REVALIDATE_SECONDS ago.
 */
async function ghFetched<T>(
  path: string,
  { accept = "application/vnd.github+json", tags, body }: Options = {},
): Promise<{ data: T; fetchedAt: string }> {
  const request = (token: string | undefined) => {
    const headers: HeadersInit = { Accept: accept };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${API}${path}`, {
      headers,
      ...(body === undefined
        ? {}
        : // Next caches a POST only when told to.
          { method: "POST", body: JSON.stringify(body), cache: "force-cache" as const }),
      next: { revalidate: REVALIDATE_SECONDS, tags },
    });
  };

  const token = await getGitHubToken();
  let res = await request(token);
  // A revoked installation token: mint a fresh one and retry once.
  if (res.status === 401 && invalidateGitHubToken(token)) {
    res = await request(await getGitHubToken());
  }

  if (!res.ok) {
    // Primary limit: remaining hits 0, reset is an epoch time. Secondary
    // limits: 403/429 with retry-after in seconds.
    const retryAfter = Number(res.headers.get("retry-after"));
    if (retryAfter > 0) {
      throw new GitHubError(
        res.status,
        "GitHub API rate limit exceeded",
        retryAfter,
      );
    }
    if (res.headers.get("x-ratelimit-remaining") === "0") {
      const reset = Number(res.headers.get("x-ratelimit-reset"));
      throw new GitHubError(
        res.status,
        "GitHub API rate limit exceeded",
        Math.max(1, Math.ceil(reset - Date.now() / 1000)) || 60,
      );
    }
    throw new GitHubError(res.status, `GitHub API ${res.status} for ${path}`);
  }
  // The cache keeps GitHub's headers, so this is when GitHub answered, not
  // when the cached copy was read.
  const date = Date.parse(res.headers.get("date") ?? "");
  const fetchedAt = new Date(Number.isNaN(date) ? Date.now() : date).toISOString();
  return { data: await res.json(), fetchedAt };
}

async function gh<T>(path: string, options?: Options): Promise<T> {
  return (await ghFetched<T>(path, options)).data;
}

// owner/repo arrive URL-decoded from route params and are interpolated into
// API paths and redirects, so only allow what GitHub itself allows.
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;

export function isValidOwner(owner: string) {
  return OWNER.test(owner);
}

function assertRepo(owner: string, repo: string) {
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") {
    throw new GitHubError(404, "Invalid repository");
  }
}

export function getUser(owner: string) {
  if (!OWNER.test(owner)) throw new GitHubError(404, "Invalid owner");
  // Covers organizations too.
  return gh<{ login: string }>(`/users/${owner}`);
}

/**
 * A public repo. Private ones throw the same 404 as a missing one: the token
 * may be able to read them, and saying which is which would reveal that they
 * exist.
 */
export async function getRepo(owner: string, repo: string) {
  assertRepo(owner, repo);
  const found = await gh<{ full_name: string; private: boolean }>(`/repos/${owner}/${repo}`);
  if (found.private) throw new GitHubError(404, "Not found");
  return found;
}

export async function getStack(owner: string, repo: string, number: number) {
  assertRepo(owner, repo);
  // The stack API doesn't say whether the repo is private, so check the repo
  // first. A private repo then fails exactly like a missing one, before
  // anything about its stacks is asked, and a failed repo call (e.g. rate
  // limited) fails the same way whether or not the stack exists.
  await getRepo(owner, repo);
  const { data, fetchedAt } = await ghFetched<Stack>(`/repos/${owner}/${repo}/stacks/${number}`, {
    tags: [cacheTag.stack(owner, repo, number)],
  });
  return { ...data, fetched_at: fetchedAt };
}

// The compare API lists at most this many files, with no marker when it stops.
const COMPARE_MAX_FILES = 300;

/**
 * Lines changed from the merge base of `base` and `head` to `head`. Null when
 * there are too many files for GitHub to list them all.
 */
export async function compareLines(
  owner: string,
  repo: string,
  base: string,
  head: string,
) {
  assertRepo(owner, repo);
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  // per_page limits the commits, which aren't needed; files are unaffected.
  const { files = [] } = await gh<{
    files?: { additions: number; deletions: number }[];
  }>(`/repos/${owner}/${repo}/compare/${range}?per_page=1`);
  if (files.length >= COMPARE_MAX_FILES) return null;
  return {
    additions: files.reduce((sum, f) => sum + f.additions, 0),
    deletions: files.reduce((sum, f) => sum + f.deletions, 0),
  };
}

export async function getPull(owner: string, repo: string, number: number) {
  assertRepo(owner, repo);
  // full+json adds body_html alongside the raw markdown body.
  const { data: pr, fetchedAt } = await ghFetched<PullRequest>(
    `/repos/${owner}/${repo}/pulls/${number}`,
    { accept: "application/vnd.github.full+json", tags: [cacheTag.pull(owner, repo, number)] },
  );
  // Only public repos are supported. The token may be able to read private
  // ones, so don't rely on GitHub to hide them.
  if (pr.base.repo.private) throw new GitHubError(404, "Not found");
  return { ...pr, fetched_at: fetchedAt };
}

/**
 * Pull requests from `branch`, newest first. Head branches in forks aren't
 * matched: GitHub needs the fork's owner for those.
 */
export async function getBranchPulls(
  owner: string,
  repo: string,
  branch: string,
  state: "open" | "closed",
) {
  assertRepo(owner, repo);
  const head = encodeURIComponent(`${owner}:${branch}`);
  // Only numbers: getPull fetches each in full, and checks the repo is public.
  const { data, fetchedAt } = await ghFetched<{ number: number }[]>(
    `/repos/${owner}/${repo}/pulls?head=${head}&state=${state}&sort=created&direction=desc&per_page=10`,
    { tags: [cacheTag.branch(owner, repo, branch)] },
  );
  return { pulls: data.map(({ number }) => ({ number })), fetched_at: fetchedAt };
}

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

/**
 * CI, review and merge state for open pull requests: one GraphQL request for
 * all of them. Needs a token, as GraphQL always does.
 */
export async function getReadiness(owner: string, repo: string, pulls: PullRequest[]) {
  assertRepo(owner, repo);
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
  const query = `query($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) { ${fields.join("\n")} }
  }`;
  const { data: res, fetchedAt } = await ghFetched<{
    data?: { repository: Record<string, GraphQLPull | null> | null };
    errors?: { message: string; path?: (string | number)[] }[];
  }>("/graphql", {
    body: { query, variables: { owner, repo } },
    tags: pulls.map((p) => cacheTag.pull(owner, repo, p.number)),
  });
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
