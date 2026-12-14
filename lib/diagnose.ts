import "server-only";
import { cache } from "react";
import { withPullStack } from "./core/stack";
import { findPullStack, GitHubError, getPull, getRepo, getUser, isValidOwner } from "./github";

export type Kind = "pull" | "stacks";

/** "unchecked" when an earlier part already failed or GitHub couldn't say. */
export type PartStatus = "ok" | "missing" | "unchecked";

export type Diagnosis = {
  owner: PartStatus;
  repo: PartStatus;
  number: PartStatus;
  /** Seconds until GitHub's rate limit resets, when that stopped a check. */
  retryAfter?: number;
};

/** Nothing could be checked because GitHub failed with `e`. */
export function uncheckedAfter(e: unknown): Diagnosis {
  return {
    owner: "unchecked",
    repo: "unchecked",
    number: "unchecked",
    retryAfter: e instanceof GitHubError ? e.retryAfter : undefined,
  };
}

function isNotFound(e: unknown) {
  return e instanceof GitHubError && e.status === 404;
}

/**
 * A pull request and the number of its stack (null if it isn't in one), or
 * null if there's no such pull request. Cached per request, so metadata and
 * page share one lookup. Other errors propagate.
 */
export const findPull = cache(async (owner: string, repo: string, number: string) => {
  const n = Number(number);
  if (!Number.isInteger(n) || n <= 0) return null;
  try {
    const [pull, stack] = await withPullStack(getPull(owner, repo, n), findPullStack(owner, repo, n));
    return { pull, stack: stack.number };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
});

/**
 * Works out which part of owner/repo/number is wrong, for a stack or pull
 * request that wasn't found. Parts after the first failure are unchecked, as
 * are parts GitHub couldn't answer for (e.g. rate limited): this only explains
 * a miss, so it never fails the page.
 */
export const diagnose = cache(async (owner: string, repo: string): Promise<Diagnosis> => {
  // Usually only the number is wrong, so check the repo first: one call.
  // getRepo 404s private repos too, so this never reveals that one exists.
  try {
    await getRepo(owner, repo);
    return { owner: "ok", repo: "ok", number: "missing" };
  } catch (e) {
    if (!isNotFound(e)) return uncheckedAfter(e);
  }

  // "missing" may mean private: the page says so without saying which.
  if (!isValidOwner(owner)) return { owner: "missing", repo: "unchecked", number: "unchecked" };
  try {
    await getUser(owner);
    return { owner: "ok", repo: "missing", number: "unchecked" };
  } catch (e) {
    // If GitHub couldn't say whether the owner exists, saying the repo is
    // missing would imply the owner exists.
    return isNotFound(e)
      ? { owner: "missing", repo: "unchecked", number: "unchecked" }
      : uncheckedAfter(e);
  }
});
