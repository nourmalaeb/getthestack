import "server-only";
import { API, getGitHubToken, invalidateGitHubToken } from "./github-token";

// Stacks change as PRs are pushed/merged, but not second-to-second.
const REVALIDATE_SECONDS = 60;

export class GitHubError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Seconds until the rate limit resets, when that's why the call failed. */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

async function gh<T>(
  path: string,
  accept = "application/vnd.github+json",
): Promise<T> {
  const request = (token: string | undefined) => {
    const headers: HeadersInit = { Accept: accept };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(`${API}${path}`, {
      headers,
      next: { revalidate: REVALIDATE_SECONDS },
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
  return res.json();
}

export type StackPullRef = {
  number: number;
  state: "open" | "closed";
  draft: boolean;
  merged_at: string | null;
  head: { ref: string; sha: string };
};

export type Stack = {
  id: number;
  number: number;
  base: { ref: string };
  open: boolean;
  created_at: string;
  /** Ordered bottom of the stack (closest to base) to top. */
  pull_requests: StackPullRef[];
};

export type PullRequest = {
  number: number;
  title: string;
  /** Raw markdown of the description. */
  body?: string | null;
  /** GitHub-rendered, sanitized HTML of the description. */
  body_html?: string | null;
  html_url: string;
  state: "open" | "closed";
  draft: boolean;
  merged_at: string | null;
  /** The landed commit once merged; a test merge before that. */
  merge_commit_sha: string | null;
  head: { ref: string; sha: string };
  base: { ref: string; repo: { full_name: string; private: boolean } };
  user: { login: string; avatar_url: string; html_url: string };
  additions: number;
  deletions: number;
  changed_files: number;
  comments: number;
  review_comments: number;
  updated_at: string;
  stack?: {
    id: number;
    number: number;
    position: number;
    size: number;
    base: { ref: string; sha: string };
  } | null;
};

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
  // too. Otherwise a private repo's stacks would show, or at least be
  // confirmed to exist. One after the other, so a missing stack is a plain
  // 404 and never depends on the repo call (e.g. when that's rate limited).
  const stack = await gh<Stack>(`/repos/${owner}/${repo}/stacks/${number}`);
  await getRepo(owner, repo);
  return stack;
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
  const pr = await gh<PullRequest>(
    `/repos/${owner}/${repo}/pulls/${number}`,
    "application/vnd.github.full+json",
  );
  // Only public repos are supported. The token may be able to read private
  // ones, so don't rely on GitHub to hide them.
  if (pr.base.repo.private) throw new GitHubError(404, "Not found");
  return pr;
}
