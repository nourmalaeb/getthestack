import "server-only";
import { revalidateTag } from "next/cache";
import {
  type LoadedStack,
  loadBranch as loadBranchFrom,
  loadPull as loadPullFrom,
  loadStack as loadFrom,
  type PullLookup,
  pullFetchedAt,
  stackFetchedAt,
} from "@/lib/core/stack";
import { NoBranchPull, type StackSource } from "@/lib/core/types";
import {
  cacheTag,
  compareLines,
  GitHubError,
  getBranchPulls,
  getPull,
  getReadiness,
  getStack,
} from "@/lib/github";

export {
  type Blocker,
  describeBlocker,
  findBlocker,
  type LoadedStack,
  needsRebase,
  pullLookupToJson,
  pullStatus,
  stackFetchedAt,
  stackToJson,
} from "@/lib/core/stack";
export { StackPullMissing } from "@/lib/core/types";

/** Public repos only, read with the site's own credentials. */
const github: StackSource = { getStack, getPull, getBranchPulls, getReadiness };

/**
 * Data at least this old can be fetched again on request (?fresh=1 or the
 * page's Refresh button). Younger data is served from the cache, so asking
 * for fresh data over and over can't run through the GitHub rate limit.
 */
const REFRESH_AFTER_MS = 10_000;

/** Whether to skip the cache for data that's old enough. */
export type Freshness = { fresh?: boolean };

function recent(fetchedAt: string | undefined) {
  return !!fetchedAt && Date.now() - Date.parse(fetchedAt) < REFRESH_AFTER_MS;
}

/**
 * Loads through the cache. If `fresh` and the result is old enough, expires
 * its cache tags and loads again, which waits for GitHub. Only 200s are
 * cached, so the one miss that can be stale is a branch with no pull request
 * yet: then `missTags` are expired instead.
 */
async function load<T>(
  { fresh }: Freshness,
  loader: () => Promise<T>,
  about: (result: T) => { tags: string[]; fetchedAt?: string },
  missTags: string[] = [],
) {
  let cached: T;
  try {
    cached = await loader();
  } catch (e) {
    if (!fresh || !(e instanceof NoBranchPull) || recent(e.fetchedAt)) throw e;
    for (const tag of missTags) revalidateTag(tag, { expire: 0 });
    return loader();
  }
  if (!fresh) return cached;
  const { tags, fetchedAt } = about(cached);
  if (recent(fetchedAt)) return cached;
  for (const tag of tags) revalidateTag(tag, { expire: 0 });
  return loader();
}

function stackTags({ owner, repo, stack, pulls }: LoadedStack) {
  return [
    cacheTag.stack(owner, repo, stack.number),
    ...pulls.map((p) => cacheTag.pull(owner, repo, p.number)),
  ];
}

function lookupTags(owner: string, repo: string, { pull, loaded }: PullLookup) {
  return [cacheTag.pull(owner, repo, pull.number), ...(loaded ? stackTags(loaded) : [])];
}

function lookupFetchedAt({ pull, loaded }: PullLookup) {
  return loaded ? stackFetchedAt(loaded) : pullFetchedAt(pull);
}

/**
 * Loads a stack and its pull requests, ordered bottom (closest to base) to
 * top. `readiness: false` skips their merge state, for callers that don't show it.
 */
export function loadStack(
  owner: string,
  repo: string,
  number: string,
  options: Freshness & { readiness?: boolean } = {},
) {
  return load(
    options,
    () => loadFrom(github, owner, repo, number, options),
    (loaded) => ({ tags: stackTags(loaded), fetchedAt: stackFetchedAt(loaded) }),
  );
}

/** A pull request and, if it's in one, its stack. */
export function loadPull(owner: string, repo: string, number: string, options: Freshness = {}) {
  return load(
    options,
    () => loadPullFrom(github, owner, repo, number),
    (lookup) => ({ tags: lookupTags(owner, repo, lookup), fetchedAt: lookupFetchedAt(lookup) }),
  );
}

/** The pull request from a branch and, if it's in one, its stack. */
export function loadBranch(owner: string, repo: string, branch: string, options: Freshness = {}) {
  return load(
    options,
    () => loadBranchFrom(github, owner, repo, branch),
    (lookup) => ({
      tags: [cacheTag.branch(owner, repo, branch), ...lookupTags(owner, repo, lookup)],
      fetchedAt: lookupFetchedAt(lookup),
    }),
    [cacheTag.branch(owner, repo, branch)],
  );
}

/**
 * Lines changed by the whole stack: one diff from just before the bottom pull
 * request to the top one. Falls back to the sum of the pull requests, where a
 * line changed in two of them counts twice, when that diff isn't available.
 */
export async function stackLines({ owner, repo, stack, pulls }: LoadedStack) {
  const sum = {
    additions: pulls.reduce((n, p) => n + p.additions, 0),
    deletions: pulls.reduce((n, p) => n + p.deletions, 0),
    exact: false,
  };
  const bottom = pulls.at(0);
  const top = pulls.at(-1);
  if (!bottom || !top) return sum;

  // Once merged, a pull request's changes are in its merge commit; its branch
  // may never have been an ancestor of the base.
  const start = bottom.merged_at
    ? `${bottom.merge_commit_sha}^`
    : stack.base.ref;
  const end = (top.merged_at && top.merge_commit_sha) || top.head.sha;

  try {
    const net = await compareLines(owner, repo, start, end);
    // A net diff can't exceed the sum. If it does, unrelated work landed on the
    // base branch between this stack's merges and is in the diff too.
    if (
      net &&
      net.additions <= sum.additions &&
      net.deletions <= sum.deletions
    ) {
      return { ...net, exact: true };
    }
  } catch (e) {
    // E.g. the base branch is gone. Not worth failing the page over.
    if (!(e instanceof GitHubError)) throw e;
  }
  return sum;
}
