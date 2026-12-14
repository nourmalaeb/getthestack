import {
  GitHubError,
  type PullRequest,
  type Stack,
  type StackSource,
  StackPullMissing,
} from "./types";

export type LoadedStack = {
  owner: string;
  repo: string;
  stack: Stack;
  /** Ordered bottom of the stack (closest to base) to top. */
  pulls: PullRequest[];
};

function toNumber(number: string, what: string) {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) throw new GitHubError(404, `Invalid ${what} number`);
  return n;
}

/** Loads a stack and its pull requests, ordered bottom (closest to base) to top. */
export async function loadStack(
  source: StackSource,
  owner: string,
  repo: string,
  number: string,
): Promise<LoadedStack> {
  const stack = await source.getStack(owner, repo, toNumber(number, "stack"));
  const pulls = await Promise.all(
    stack.pull_requests.map((pr) =>
      source.getPull(owner, repo, pr.number).catch((e) => {
        if (e instanceof GitHubError && e.status === 404) throw new StackPullMissing(pr.number);
        throw e;
      }),
    ),
  );
  return { owner, repo, stack, pulls };
}

/**
 * A pull request and, if it's in one, its stack. `loaded` is null for a pull
 * request that isn't stacked.
 */
export async function loadPull(
  source: StackSource,
  owner: string,
  repo: string,
  number: string,
): Promise<{ pull: PullRequest; loaded: LoadedStack | null }> {
  const pull = await source.getPull(owner, repo, toNumber(number, "pull request"));
  if (!pull.stack) return { pull, loaded: null };
  return { pull, loaded: await loadStack(source, owner, repo, String(pull.stack.number)) };
}

export function pullStatus(pr: PullRequest) {
  if (pr.merged_at) return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  return "open";
}

/** GitHub's casing of owner/repo, not whatever was typed in the URL. */
function canonicalRepo(pr: PullRequest | undefined, owner: string, repo: string) {
  const [o, r] = pr?.base.repo.full_name.split("/") ?? [owner, repo];
  return { owner: o, repo: r };
}

function pullToJson(pr: PullRequest) {
  return {
    number: pr.number,
    title: pr.title,
    status: pullStatus(pr),
    author: pr.user.login,
    head: pr.head.ref,
    base: pr.base.ref,
    additions: pr.additions,
    deletions: pr.deletions,
    changed_files: pr.changed_files,
    comments: pr.comments + pr.review_comments,
    updated_at: pr.updated_at,
    url: pr.html_url,
    body: pr.body ?? null,
  };
}

/** The stack as JSON: a trimmed, stable shape rather than GitHub's raw responses. */
export function stackToJson({ owner, repo, stack, pulls }: LoadedStack) {
  return {
    ...canonicalRepo(pulls[0], owner, repo),
    number: stack.number,
    open: stack.open,
    base: stack.base.ref,
    created_at: stack.created_at,
    // Bottom of the stack (merges first) to top.
    pull_requests: pulls.map((pr, i) => ({ position: i + 1, ...pullToJson(pr) })),
  };
}

/**
 * A pull request looked up on its own: its stack with `stacked: true`, or
 * `stacked: false` and the pull request alone.
 */
export function pullLookupToJson(
  owner: string,
  repo: string,
  { pull, loaded }: { pull: PullRequest; loaded: LoadedStack | null },
) {
  if (loaded) return { stacked: true as const, ...stackToJson(loaded) };
  return {
    stacked: false as const,
    ...canonicalRepo(pull, owner, repo),
    pull_request: pullToJson(pull),
  };
}
