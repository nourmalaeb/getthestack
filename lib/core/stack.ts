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

/** Loads a stack and its pull requests, ordered bottom (closest to base) to top. */
export async function loadStack(
  source: StackSource,
  owner: string,
  repo: string,
  number: string,
): Promise<LoadedStack> {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) {
    throw new GitHubError(404, "Invalid stack number");
  }

  const stack = await source.getStack(owner, repo, n);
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

export function pullStatus(pr: PullRequest) {
  if (pr.merged_at) return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  return "open";
}

/** The stack as JSON: a trimmed, stable shape rather than GitHub's raw responses. */
export function stackToJson({ owner, repo, stack, pulls }: LoadedStack) {
  // GitHub's casing, not whatever was typed in the URL.
  const [canonicalOwner, canonicalRepo] =
    pulls[0]?.base.repo.full_name.split("/") ?? [owner, repo];
  return {
    owner: canonicalOwner,
    repo: canonicalRepo,
    number: stack.number,
    open: stack.open,
    base: stack.base.ref,
    created_at: stack.created_at,
    // Bottom of the stack (merges first) to top.
    pull_requests: pulls.map((pr, i) => ({
      position: i + 1,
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
    })),
  };
}
