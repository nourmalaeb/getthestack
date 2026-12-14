// Shared by the site and anything else that renders a stack (e.g. a CLI), so
// no Next.js or server-only imports here or anywhere under lib/core.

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

/**
 * GitHub has the stack, but a pull request in it 404s (e.g. deleted). Still a
 * 404, so the API routes treat it as not found.
 */
export class StackPullMissing extends GitHubError {
  constructor(public pull: number) {
    super(404, `Pull request #${pull} in the stack not found`);
  }
}

/** A diff too large to serve: GitHub refused it, or it's over our limit. */
export class DiffTooLarge extends GitHubError {
  constructor() {
    super(406, "This diff is too large to serve. Fetch the branches and use git diff.");
  }
}

/**
 * No pull request from a branch. Unlike other 404s it can come from cached
 * data (an empty list), so it says when that was fetched.
 */
export class NoBranchPull extends GitHubError {
  constructor(
    branch: string,
    public fetchedAt?: string,
  ) {
    super(404, `No pull request from branch ${branch}`);
  }
}

/** A request option (e.g. a query parameter) that can't be used. */
export class InvalidOption extends Error {
  constructor(
    /** The option's name, e.g. "focus". */
    public option: string,
    message: string,
  ) {
    super(message);
  }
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
  /** Not GitHub's: when the source got this from GitHub (ISO 8601). */
  fetched_at?: string;
};

/** An unresolved review thread: the work left on a pull request. */
export type ReviewThread = {
  path: string;
  /** Null when the code it was on has changed since (an outdated thread). */
  line: number | null;
  /** Who started it. Null for a deleted account. */
  author: string | null;
  /** Its first comment, as Markdown. */
  body: string;
  url: string;
};

/** One check on a pull request's head commit: a check run or a commit status. */
export type Check = {
  name: string;
  result: "success" | "failure" | "pending" | "cancelled" | "skipped" | "neutral";
  /** Its details, e.g. the CI job's log. */
  url: string | null;
};

/** The latest deployment of a pull request's head commit to one environment. */
export type Deployment = {
  /** E.g. "Preview". */
  environment: string;
  /** "inactive" once a newer deployment replaced it, or it was torn down. */
  state: "success" | "failure" | "pending" | "inactive";
  /**
   * The live site. For a Vercel preview, the branch's URL, which always shows
   * its latest deployment; otherwise this deployment's own.
   */
  url: string | null;
  /** This deployment's own URL, for this commit. */
  deployment_url: string | null;
  /** Its build log. */
  log_url: string | null;
  created_at: string;
};

/** What decides whether an open pull request can merge. */
export type Readiness = {
  /** The CI rollup on the head commit; "none" when nothing reports. */
  checks: "success" | "failure" | "pending" | "none";
  /** Null when the repo doesn't require a review. */
  review_decision: "approved" | "changes_requested" | "review_required" | null;
  /** "unknown" while GitHub is still working it out. */
  mergeable: "mergeable" | "conflicting" | "unknown";
  /** The base branch has commits the head doesn't; null if the base is gone. */
  needs_rebase: boolean | null;
  /** Unresolved review threads, oldest first (of the first 100). */
  threads: ReviewThread[];
  /** Each check, failing ones first (of the first 100). */
  check_runs: Check[];
  /** How many checks there are, including any past the first 100. */
  checks_total: number;
  /** The head commit's latest deployment to each environment, newest first. */
  deployments: Deployment[];
  /** When the source got this from GitHub (ISO 8601). */
  fetched_at?: string;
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
  /** Not GitHub's: when the source got this from GitHub (ISO 8601). */
  fetched_at?: string;
  /**
   * Not GitHub's: added by loadStack and loadPull for an open pull request.
   * Null when it's closed or merged, or the source couldn't get it.
   */
  readiness?: Readiness | null;
};

/** Which stack a pull request is in, from GitHub's stacks?pull_request= answer. */
export type PullStack = { number: number | null; fetched_at?: string };

/**
 * Where stack data comes from. The site reads GitHub with its own app token
 * and serves public repos only; a CLI could read through `gh api` instead.
 * Both throw GitHubError, with status 404 for anything not found.
 */
export interface StackSource {
  getStack(owner: string, repo: string, number: number): Promise<Stack>;
  getPull(owner: string, repo: string, number: number): Promise<PullRequest>;
  /**
   * The number of the stack pull request `number` is in, or null if it isn't
   * in one (or the repo has no stacks). Doesn't check the repo is public:
   * call it alongside getPull, which does.
   */
  findPullStack(owner: string, repo: string, number: number): Promise<PullStack>;
  /** Pull requests from `branch` in the repo itself (not forks), newest first. */
  getBranchPulls(
    owner: string,
    repo: string,
    branch: string,
    state: "open" | "closed",
  ): Promise<{ pulls: { number: number }[]; fetched_at?: string }>;
  /** Readiness for each of `pulls` (all open), by number, in one request. */
  getReadiness(
    owner: string,
    repo: string,
    pulls: PullRequest[],
  ): Promise<Map<number, Readiness>>;
}
