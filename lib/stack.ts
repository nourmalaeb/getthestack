import "server-only";
import { revalidateTag } from "next/cache";
import {
  type LoadedStack,
  loadBranch as loadBranchFrom,
  loadPull as loadPullFrom,
  loadStack as loadFrom,
  type PullLookup,
  pullFetchedAt,
  type StackList,
  type StackState,
  stackFetchedAt,
} from "@/lib/core/stack";
import { DiffTooLarge, NoBranchPull, type PullRequest, type StackSource } from "@/lib/core/types";
import {
  cacheTag,
  GitHubError,
  getBranchPulls,
  type DiffFile,
  findPullStack,
  getCompareDiff,
  getCompareFiles,
  getPull,
  getPullDiff,
  getPullInfo,
  getPullFiles,
  getStacks,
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
  stackListToJson,
  stackToJson,
} from "@/lib/core/stack";
export { StackPullMissing } from "@/lib/core/types";

/** Public repos only, read with the site's own credentials. */
const github: StackSource = { getStack, getPull, findPullStack, getBranchPulls, getReadiness };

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

/** Which of a repo's stacks to list. */
export type ListFilter = { state: StackState; author?: string };

/**
 * A repo's stacks, newest first, filtered. GitHub can't filter them, so all
 * are read and filtered here; `author` keeps stacks with a pull request by
 * that login, looked up in one batch for the stacks left after `state`.
 */
export function loadStacks(
  owner: string,
  repo: string,
  filter: ListFilter,
  options: Freshness = {},
): Promise<StackList> {
  return load(
    options,
    async () => {
      const { stacks, complete, fetched_at } = await getStacks(owner, repo);
      let kept = stacks.filter((s) => filter.state === "all" || s.open === (filter.state === "open"));
      // Titles are the bottom pull requests', looked up for every stack
      // whatever the filter, so all the lists share one cached lookup.
      const [titleInfo, authorInfo] = await Promise.all([
        // Titles are extra: without them (no token, say) the list still stands.
        getPullInfo(
          owner,
          repo,
          stacks.flatMap((s) => s.pull_requests.slice(0, 1).map((p) => p.number)),
        ).catch((e) => {
          if (!(e instanceof GitHubError)) throw e;
          return new Map<number, null>();
        }),
        filter.author &&
          getPullInfo(owner, repo, kept.flatMap((s) => s.pull_requests.map((p) => p.number))),
      ]);
      if (authorInfo) {
        const login = filter.author?.toLowerCase();
        kept = kept.filter((s) =>
          s.pull_requests.some((p) => authorInfo.get(p.number)?.author?.toLowerCase() === login),
        );
      }
      const titles: Record<number, string> = {};
      for (const [n, info] of titleInfo) if (info) titles[n] = info.title;
      return { owner, repo, stacks: kept, complete, fetched_at, filter, titles };
    },
    (list) => ({ tags: [cacheTag.stacks(owner, repo)], fetchedAt: list.fetched_at }),
  );
}

/**
 * The commits the whole stack's diff runs between: from just before the
 * bottom pull request to the top one. Null for an empty stack.
 */
function stackRange({ stack, pulls }: LoadedStack) {
  const bottom = pulls.at(0);
  const top = pulls.at(-1);
  if (!bottom || !top) return null;
  // Once merged, a pull request's changes are in its merge commit; its branch
  // may never have been an ancestor of the base.
  const start = bottom.merged_at ? `${bottom.merge_commit_sha}^` : stack.base.ref;
  const end = (top.merged_at && top.merge_commit_sha) || top.head.sha;
  return { start, end };
}

type Lines = { additions: number; deletions: number };

/** The pull requests' lines added up: a line changed in two of them counts twice. */
function sumLines(pulls: PullRequest[]): Lines {
  return {
    additions: pulls.reduce((n, p) => n + p.additions, 0),
    deletions: pulls.reduce((n, p) => n + p.deletions, 0),
  };
}

/**
 * Whether a net diff's lines can be the stack's own. A net diff can't exceed
 * the sum; if it does, unrelated work landed on the base branch between this
 * stack's merges and is in the diff too.
 */
export function fitsSum(net: Lines, sum: Lines) {
  return net.additions <= sum.additions && net.deletions <= sum.deletions;
}

/** The whole stack's compare (see stackRange), or null if GitHub can't make it. */
async function stackCompare(loaded: LoadedStack) {
  const range = stackRange(loaded);
  if (!range) return null;
  try {
    return await getCompareFiles(loaded.owner, loaded.repo, range.start, range.end);
  } catch (e) {
    // E.g. the base branch is gone. Not worth failing the page over.
    if (!(e instanceof GitHubError)) throw e;
    return null;
  }
}

/** The compare's lines if they're the stack's own, otherwise the sum. */
function linesOf(compare: Awaited<ReturnType<typeof stackCompare>>, pulls: PullRequest[]) {
  const sum = sumLines(pulls);
  if (compare?.complete) {
    const net = {
      additions: compare.files.reduce((n, f) => n + f.additions, 0),
      deletions: compare.files.reduce((n, f) => n + f.deletions, 0),
    };
    if (fitsSum(net, sum)) return { ...net, exact: true };
  }
  return { ...sum, exact: false };
}

/**
 * Lines changed by the whole stack: one diff from just before the bottom pull
 * request to the top one. Falls back to the sum of the pull requests when
 * that diff isn't available.
 */
export async function stackLines(loaded: LoadedStack) {
  return linesOf(await stackCompare(loaded), loaded.pulls);
}

/** A file in the whole stack's diff, and the layers (by position) that changed it. */
export type StackFile = DiffFile & { layers: number[] };

/**
 * The whole stack's changed files with their patches, from the same compare
 * stackLines counts, each with the layers that changed it. `files` is null
 * when that compare isn't available.
 */
export async function loadStackFiles(owner: string, repo: string, number: string) {
  const loaded = await loadStack(owner, repo, number, { readiness: false });
  // Each layer's files are only needed if the compare is usable, but asking
  // for both at once saves waiting for one before the other.
  const [compare, layerFiles] = await Promise.all([
    stackCompare(loaded),
    Promise.all(
      loaded.pulls.map((p) =>
        getPullFiles(owner, repo, p.number, p.changed_files).then(
          (fs) =>
            new Set(fs.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]))),
        ),
      ),
    ),
  ]);
  const lines = linesOf(compare, loaded.pulls);
  if (!compare || !lines.exact) return { loaded, lines, files: null };
  const layersOf = (f: DiffFile) =>
    layerFiles.flatMap((names, i) =>
      names.has(f.filename) || (f.previous_filename && names.has(f.previous_filename)) ? [i + 1] : [],
    );
  const files = compare.files.map((f): StackFile => ({ ...f, layers: layersOf(f) }));
  return { loaded, lines, files };
}

/** More than this many changed lines is a job for git, not a URL. */
export const MAX_DIFF_LINES = 100_000;

/** Lines a unified diff adds and deletes, counting only inside its hunks. */
export function countDiff(diff: string) {
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false;
    else if (line.startsWith("@@")) inHunk = true;
    else if (inHunk && line[0] === "+") additions++;
    else if (inHunk && line[0] === "-") deletions++;
  }
  return { additions, deletions };
}

/**
 * The whole stack's diff: one diff from just before the bottom pull request
 * to the top one, as stackLines counts. Where that isn't available, or has
 * unrelated work in it, each layer's own diff in turn, bottom first.
 */
export async function loadStackDiff(
  owner: string,
  repo: string,
  number: string,
  options: Freshness = {},
) {
  const loaded = await loadStack(owner, repo, number, { ...options, readiness: false });
  const range = stackRange(loaded);
  if (!range) return "";
  const sum = sumLines(loaded.pulls);
  // The sum bounds the net diff, and GitHub will send a compare of any size.
  if (sum.additions + sum.deletions > MAX_DIFF_LINES) throw new DiffTooLarge();
  try {
    const diff = await getCompareDiff(owner, repo, range.start, range.end);
    if (fitsSum(countDiff(diff), sum)) return diff;
  } catch (e) {
    // The base branch is gone (404) or the range can't be compared (422):
    // the layers' diffs may still be there. Anything else, such as a rate
    // limit, would only fail again N times over.
    const usable = e instanceof GitHubError && (e.status === 404 || e.status === 422);
    if (!usable || e.retryAfter) throw e;
  }
  const diffs = await Promise.all(loaded.pulls.map((p) => getPullDiff(owner, repo, p.number)));
  return diffs.join("");
}

/** A stack or pull request number from a URL. */
function toNumber(number: string, what: string) {
  const n = Number(number);
  if (!/^\d+$/.test(number) || n <= 0) throw new GitHubError(404, `Invalid ${what} number`);
  return n;
}

/**
 * One layer's own diff, against the layer below (or the base, at the bottom).
 * Only the stack is needed: it lists its pull requests in order.
 */
export async function loadLayerDiff(
  owner: string,
  repo: string,
  number: string,
  position: string,
  options: Freshness = {},
) {
  const n = toNumber(number, "stack");
  const stack = await load(
    options,
    () => getStack(owner, repo, n),
    (s) => ({ tags: [cacheTag.stack(owner, repo, n)], fetchedAt: s.fetched_at }),
  );
  const pr = stack.pull_requests[Number(position) - 1];
  if (!pr) throw new GitHubError(404, `No layer ${position} in stack #${number}`);
  return getPullDiff(owner, repo, pr.number);
}

/** A pull request's own diff. Gets the pull request first: that checks the repo is public. */
export async function loadPullDiff(owner: string, repo: string, number: string) {
  const pull = await getPull(owner, repo, toNumber(number, "pull request"));
  return getPullDiff(owner, repo, pull.number);
}
