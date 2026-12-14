import "server-only";
import { createHash } from "node:crypto";
import { DiffTooLarge, GitHubError, type PullRequest, type Readiness, type Stack } from "./core/types";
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
  stacks: (owner: string, repo: string) => `stacks:${owner}/${repo}`.toLowerCase(),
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
 * The most diff we serve. GitHub will send a 100 MB compare; past this it's
 * a job for git, and it would only sit in memory.
 */
const MAX_DIFF_BYTES = 10 * 1024 * 1024;

/**
 * A successful GitHub API response, unread, and when GitHub sent it.
 * Responses are cached, so that may be up to REVALIDATE_SECONDS ago.
 */
async function ghResponse(
  path: string,
  { accept = "application/vnd.github+json", tags, body }: Options = {},
) {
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
  return { res, fetchedAt };
}

/** A GitHub API response's JSON, and when GitHub sent it. */
async function ghFetched<T>(path: string, options?: Options) {
  const { res, fetchedAt } = await ghResponse(path, options);
  return { data: (await res.json()) as T, fetchedAt, link: res.headers.get("link") };
}

/**
 * A diff as text, refusing more than MAX_DIFF_BYTES. Cached like the rest, so
 * a diff URL can't be used to run down the rate limit. The cache reads the
 * whole body to store it, so the cap bounds what's served, not what's read:
 * callers check a diff's likely size first where they can.
 */
async function ghDiff(path: string, tags?: string[]) {
  let res: Response;
  try {
    ({ res } = await ghResponse(path, { accept: "application/vnd.github.diff", tags }));
  } catch (e) {
    // A diff GitHub won't generate: too many files or lines.
    if (e instanceof GitHubError && e.status === 406) throw new DiffTooLarge();
    throw e;
  }
  if (Number(res.headers.get("content-length")) > MAX_DIFF_BYTES) {
    await res.body?.cancel();
    throw new DiffTooLarge();
  }
  // No length given (compressed or chunked): count as it arrives.
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DIFF_BYTES) {
      await reader.cancel();
      throw new DiffTooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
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

/** Pages of stacks to read, 100 a page. Past this, a list says it's incomplete. */
const MAX_STACK_PAGES = 10;

/**
 * A public repo's stacks, newest first. GitHub has no filters for them, so
 * this is all of them, up to MAX_STACK_PAGES pages read at once.
 */
export async function getStacks(owner: string, repo: string) {
  assertRepo(owner, repo);
  await getRepo(owner, repo);
  const page = (n: number) =>
    ghFetched<Stack[]>(`/repos/${owner}/${repo}/stacks?per_page=100&page=${n}`, {
      tags: [cacheTag.stacks(owner, repo)],
    });
  const first = await page(1);
  // Link: <...&page=5>; rel="last" says how many pages there are.
  const last = Number(first.link?.match(/[?&]page=(\d+)>; rel="last"/)?.[1] ?? 1);
  const rest = await Promise.all(
    Array.from({ length: Math.min(last, MAX_STACK_PAGES) - 1 }, (_, i) => page(i + 2)),
  );
  const pages = [first, ...rest];
  // Pages are cached apart, so one fetched after a new stack was made and one
  // fetched before can share a stack at their edge. Keep it once.
  const stacks = [...new Map(pages.flatMap((p) => p.data).map((s) => [s.number, s])).values()];
  return {
    stacks,
    complete: last <= MAX_STACK_PAGES,
    // The oldest page's time, as for a stack.
    fetched_at: pages.map((p) => p.fetchedAt).sort()[0],
  };
}

/**
 * Who opened each of these pull requests, by number: GraphQL, 100 to a
 * request, all at once. Null for a deleted account.
 */
export async function getPullAuthors(owner: string, repo: string, numbers: number[]) {
  assertRepo(owner, repo);
  // In order, so a new pull request changes only the last request and the
  // rest stay cached.
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const chunks = Array.from({ length: Math.ceil(sorted.length / 100) }, (_, i) =>
    sorted.slice(i * 100, i * 100 + 100),
  );
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      // Numbers come from GitHub, but they're written into the query.
      if (!chunk.every(Number.isInteger)) throw new GitHubError(502, "Unexpected pull request");
      const fields = chunk.map((n) => `p${n}: pullRequest(number: ${n}) { author { login } }`);
      const { data: res } = await ghFetched<{
        data?: { repository: Record<string, { author: { login: string } | null } | null> | null };
        errors?: { message: string }[];
      }>("/graphql", {
        body: {
          query: `query($owner: String!, $repo: String!) {
            repository(owner: $owner, name: $repo) { ${fields.join("\n")} }
          }`,
          variables: { owner, repo },
        },
        tags: [cacheTag.stacks(owner, repo)],
      });
      const repository = res.data?.repository;
      if (!repository) {
        throw new GitHubError(502, res.errors?.[0]?.message ?? "GitHub GraphQL failed");
      }
      return chunk.map((n) => [n, repository[`p${n}`]?.author?.login ?? null] as const);
    }),
  );
  return new Map(results.flat());
}

// The compare API lists at most this many files, with no marker when it stops.
const COMPARE_MAX_FILES = 300;

/** A file in a compare or a pull request. `patch` is missing for binary or huge files. */
export type DiffFile = {
  filename: string;
  /** The old name, for a renamed file. */
  previous_filename?: string;
  status: "added" | "removed" | "modified" | "renamed" | "copied" | "changed" | "unchanged";
  additions: number;
  deletions: number;
  patch?: string;
};

/**
 * The files changed from the merge base of `base` and `head` to `head`, with
 * their patches. `complete` is false when there are too many for GitHub to
 * list them all.
 */
export async function getCompareFiles(owner: string, repo: string, base: string, head: string) {
  assertRepo(owner, repo);
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  // per_page limits the commits, which aren't needed; files are unaffected.
  const { files = [] } = await gh<{ files?: DiffFile[] }>(
    `/repos/${owner}/${repo}/compare/${range}?per_page=1`,
  );
  return { files, complete: files.length < COMPARE_MAX_FILES };
}

/**
 * The files a pull request changes, up to GitHub's limit of 3,000. Its
 * changed_files says how many pages to ask for, all at once.
 */
export async function getPullFiles(owner: string, repo: string, number: number, changedFiles: number) {
  assertRepo(owner, repo);
  const pages = Math.min(30, Math.max(1, Math.ceil(changedFiles / 100)));
  const batches = await Promise.all(
    Array.from({ length: pages }, (_, i) =>
      gh<DiffFile[]>(`/repos/${owner}/${repo}/pulls/${number}/files?per_page=100&page=${i + 1}`, {
        tags: [cacheTag.pull(owner, repo, number)],
      }),
    ),
  );
  return batches.flat();
}

/** A pull request's own diff, against its base. GitHub refuses huge ones. */
export async function getPullDiff(owner: string, repo: string, number: number) {
  assertRepo(owner, repo);
  return ghDiff(`/repos/${owner}/${repo}/pulls/${number}`, [cacheTag.pull(owner, repo, number)]);
}

/**
 * The diff from the merge base of `base` and `head` to `head`. Unlike a pull
 * request's, GitHub sends this however large it is, so check its size with
 * compareLines first.
 */
export async function getCompareDiff(owner: string, repo: string, base: string, head: string) {
  assertRepo(owner, repo);
  const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`;
  return ghDiff(`/repos/${owner}/${repo}/compare/${range}`);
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
