import { type Bodies, selectDescription } from "./description";
import {
  GitHubError,
  InvalidOption,
  NoBranchPull,
  type PullRequest,
  type PullStack,
  type Readiness,
  type ReviewThread,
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

/**
 * Loads a stack and its pull requests, ordered bottom (closest to base) to
 * top. `readiness: false` skips their merge state, a GraphQL request.
 */
export async function loadStack(
  source: StackSource,
  owner: string,
  repo: string,
  number: string,
  { readiness = true }: { readiness?: boolean } = {},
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
  if (!readiness) return { owner, repo, stack, pulls };
  return { owner, repo, stack, pulls: await withReadiness(source, owner, repo, pulls) };
}

/**
 * `pulls` with readiness on the open ones. It's extra, so if GitHub won't
 * give it (rate limited, say) the pull requests are still worth showing.
 */
async function withReadiness(
  source: StackSource,
  owner: string,
  repo: string,
  pulls: PullRequest[],
): Promise<PullRequest[]> {
  const open = pulls.filter((p) => p.state === "open");
  let readiness = new Map<number, Readiness>();
  if (open.length) {
    try {
      readiness = await source.getReadiness(owner, repo, open);
    } catch (e) {
      if (!(e instanceof GitHubError)) throw e;
    }
  }
  return pulls.map((p) => ({ ...p, readiness: readiness.get(p.number) ?? null }));
}

/** A pull request and its stack, or null for `loaded` if it isn't in one. */
export type PullLookup = { pull: PullRequest; loaded: LoadedStack | null };

/**
 * A pull request and, if it's in one, its stack. `loaded` is null for a pull
 * request that isn't stacked.
 */
export async function loadPull(
  source: StackSource,
  owner: string,
  repo: string,
  number: string,
): Promise<PullLookup> {
  const n = toNumber(number, "pull request");
  const [found, stack] = await withPullStack(
    source.getPull(owner, repo, n),
    source.findPullStack(owner, repo, n),
  );
  // As old as the older of the two answers, so ?fresh=1 refreshes both.
  const pull = { ...found, fetched_at: fetchedAt(found, stack) };
  if (stack.number === null) {
    const [withState] = await withReadiness(source, owner, repo, [pull]);
    return { pull: withState, loaded: null };
  }
  return { pull, loaded: await loadStack(source, owner, repo, String(stack.number)) };
}

/** The stack in `stacks` that has pull request `number`, as a PullStack. */
export function pullStack(stacks: Stack[], number: number, fetchedAt?: string): PullStack {
  const stack = stacks.find((s) => s.pull_requests.some((p) => p.number === number));
  return { number: stack?.number ?? null, fetched_at: fetchedAt };
}

/**
 * Both lookups, run at once, but the pull request's error first: a missing or
 * private pull request should fail the same way whatever the stacks endpoint
 * says.
 */
export async function withPullStack<P>(pull: Promise<P>, stack: Promise<PullStack>) {
  stack.catch(() => {}); // Reported below, if the pull request is found.
  return [await pull, await stack] as const;
}

/**
 * The pull request from `branch` and, if it's in one, its stack. Prefers an
 * open pull request, else the newest closed or merged one.
 */
export async function loadBranch(
  source: StackSource,
  owner: string,
  repo: string,
  branch: string,
) {
  const open = await source.getBranchPulls(owner, repo, branch, "open");
  const found = open.pulls.length ? open : await source.getBranchPulls(owner, repo, branch, "closed");
  const [pull] = found.pulls;
  if (!pull) throw new NoBranchPull(branch, fetchedAt(open, found));
  return loadPull(source, owner, repo, String(pull.number));
}

/**
 * When the oldest of the data was fetched from GitHub, or undefined if the
 * source doesn't say. Everything else is at least this fresh.
 */
function fetchedAt(...items: ({ fetched_at?: string } | null | undefined)[]) {
  const times = items.flatMap((item) => (item?.fetched_at ? [item.fetched_at] : []));
  return times.length ? times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b)) : undefined;
}

/** fetchedAt for a whole stack. */
export function stackFetchedAt({ stack, pulls }: LoadedStack) {
  return fetchedAt(stack, ...pulls.flatMap(pullData));
}

/** fetchedAt for a pull request on its own. */
export function pullFetchedAt(pull: PullRequest) {
  return fetchedAt(...pullData(pull));
}

function pullData(pull: PullRequest) {
  return [pull, pull.readiness];
}

export function pullStatus(pr: Pick<PullRequest, "merged_at" | "state" | "draft">) {
  if (pr.merged_at) return "merged";
  if (pr.state === "closed") return "closed";
  if (pr.draft) return "draft";
  return "open";
}

/**
 * A stack's state. GitHub closes a stack once its last layer merges, so a
 * closed one with every layer merged is finished: merged.
 */
export function stackStatus(stack: Stack) {
  if (stack.open) return "open";
  return stack.pull_requests.every((p) => p.merged_at) ? "merged" : "closed";
}

/** A repo's stacks, newest first, as getStacks gave them and filtered. */
export type StackList = {
  owner: string;
  repo: string;
  stacks: Stack[];
  /** False when the repo has more stacks than were read. */
  complete: boolean;
  fetched_at?: string;
  /** The filters that were applied. */
  filter: { state: StackState; author?: string };
  /** Each stack's title: its bottom pull request's. Missing if GitHub didn't say. */
  titles: Record<number, string>;
};

export const STACK_STATES = ["open", "closed", "all"] as const;
export type StackState = (typeof STACK_STATES)[number];

export function isStackState(state: string): state is StackState {
  return (STACK_STATES as readonly string[]).includes(state);
}

/** A listed stack's title, its bottom pull request's, or null if unknown. */
export function stackTitle({ titles }: StackList, stack: Stack) {
  const bottom = stack.pull_requests[0];
  return (bottom && titles[bottom.number]) ?? null;
}

export function stackListToJson(list: StackList) {
  const { owner, repo, stacks, complete, fetched_at, filter } = list;
  return {
    owner,
    repo,
    fetched_at: fetched_at ?? null,
    state: filter.state,
    author: filter.author ?? null,
    // False when the repo has more stacks than one list reads (1,000).
    complete,
    stacks: stacks.map((s) => ({
      number: s.number,
      title: stackTitle(list, s),
      status: stackStatus(s),
      base: s.base.ref,
      created_at: s.created_at,
      // Bottom of the stack (merges first) to top.
      pull_requests: s.pull_requests.map((p, i) => ({
        position: i + 1,
        number: p.number,
        head: p.head.ref,
        status: pullStatus(p),
      })),
    })),
  };
}

/** Why a pull request can't merge yet. */
export type BlockReason =
  | "closed"
  | "draft"
  | "checks_failed"
  | "checks_pending"
  | "changes_requested"
  | "review_required"
  | "conflicts"
  | "needs_rebase";

/** The lowest layer that can't merge yet, the branch it merges into, and why. */
export type Blocker = { number: number; position: number; base: string; reasons: BlockReason[] };

/**
 * What's holding up the stack: the lowest unmerged layer that can't merge,
 * or null if none can be seen to. `ready` is set when every open layer is
 * known to be able to merge; while GitHub hasn't said, or is still working
 * it out, it's left unset rather than guessed.
 */
export function findBlocker({ pulls }: LoadedStack): { blocker: Blocker | null; ready: boolean } {
  let ready = true;
  for (const [i, pr] of pulls.entries()) {
    if (pr.merged_at) continue;
    const reasons = blockReasons(pr, i + 1);
    if (reasons.length) {
      return { blocker: { number: pr.number, position: i + 1, base: pr.base.ref, reasons }, ready: false };
    }
    if (!settled(pr, i + 1)) ready = false;
  }
  return { blocker: null, ready: ready && pulls.some((p) => !p.merged_at) };
}

/** Whether GitHub has said all it needs to for a layer to count as ready. */
function settled({ readiness: state }: PullRequest, position: number) {
  if (!state || state.mergeable === "unknown") return false;
  // Above the bottom, being behind the layer below blocks, so it must be known.
  return position === 1 || state.needs_rebase !== null;
}

function blockReasons(pr: PullRequest, position: number): BlockReason[] {
  if (pr.state === "closed") return ["closed"];
  const reasons: BlockReason[] = pr.draft ? ["draft"] : [];
  const state = pr.readiness;
  if (!state) return reasons;
  if (state.checks === "failure") reasons.push("checks_failed");
  if (state.checks === "pending") reasons.push("checks_pending");
  if (state.review_decision === "changes_requested") reasons.push("changes_requested");
  if (state.review_decision === "review_required") reasons.push("review_required");
  if (state.mergeable === "conflicting") reasons.push("conflicts");
  if (needsRebase(pr, position)) reasons.push("needs_rebase");
  return reasons;
}

/**
 * Whether a layer is out of step with the one below it. The bottom layer can
 * merge behind its base like any pull request, so being behind doesn't count.
 */
export function needsRebase(pr: PullRequest, position: number) {
  return !!pr.readiness?.needs_rebase && position > 1;
}

/**
 * E.g. "#50, layer 2, can't merge yet: CI is failing and it needs a rebase
 * onto ready/data." `branch` formats a branch name (as code, in Markdown).
 */
export function describeBlocker(
  { number, position, base, reasons }: Blocker,
  branch: (name: string) => string = (name) => name,
) {
  const why = reasons.map((reason) => REASON_TEXT[reason](branch(base)));
  const list = why.length > 1 ? `${why.slice(0, -1).join(", ")} and ${why.at(-1)}` : why[0];
  return `#${number}, layer ${position}, can't merge yet: ${list}.`;
}

const REASON_TEXT: Record<BlockReason, (base: string) => string> = {
  closed: () => "it was closed without merging",
  draft: () => "it's a draft",
  checks_failed: () => "CI is failing",
  checks_pending: () => "CI is still running",
  changes_requested: () => "changes were requested",
  review_required: () => "it needs a review",
  conflicts: (base) => `it conflicts with ${base}`,
  needs_rebase: (base) => `it needs a rebase onto ${base}`,
};

/** How to render a stack. Each route maps its query parameters onto these. */
export type StackOptions = {
  /** The pull request the reader is looking at, by number. */
  focus?: number;
  /** How much of each description to include. Defaults to "full". */
  bodies?: Bodies;
  /** JSON only: the fields to keep for each pull request. Defaults to all. */
  fields?: string[];
  /** List each open pull request's unresolved review threads. */
  threads?: boolean;
  /** List each open pull request's checks, failing first. */
  checks?: boolean;
  /** List each open pull request's deployments, e.g. its preview's URL. */
  deployments?: boolean;
};

export type Focus = {
  number: number;
  /** 1 is the bottom of the stack. */
  position: number;
  /** The pull request below it, or null at the bottom. */
  below: PullRequest | null;
  /** The pull request above it, or null at the top. */
  above: PullRequest | null;
};

/** Where the focused pull request sits. Throws if it isn't in the stack. */
export function findFocus({ pulls }: LoadedStack, focus: number | undefined): Focus | null {
  if (focus === undefined) return null;
  const i = pulls.findIndex((p) => p.number === focus);
  if (i === -1) throw new InvalidOption("focus", `Pull request #${focus} isn't in this stack`);
  return {
    number: focus,
    position: i + 1,
    below: pulls[i - 1] ?? null,
    above: pulls[i + 1] ?? null,
  };
}

/**
 * The focus for a pull request looked up on its own: itself. Its PR and its
 * stack are cached separately, so for a minute after it leaves a stack they
 * can disagree; then it has no focus rather than an error nobody asked for.
 */
export function lookupFocus({ pulls }: LoadedStack, pull: PullRequest): number | undefined {
  return pulls.some((p) => p.number === pull.number) ? pull.number : undefined;
}

/** GitHub's casing of owner/repo, not whatever was typed in the URL. */
function canonicalRepo(pr: PullRequest | undefined, owner: string, repo: string) {
  const [o, r] = pr?.base.repo.full_name.split("/") ?? [owner, repo];
  return { owner: o, repo: r };
}

function pullToJson(
  pr: PullRequest,
  { bodies = "full", threads, checks, deployments }: StackOptions = {},
) {
  const state = pr.readiness;
  return {
    number: pr.number,
    title: pr.title,
    status: pullStatus(pr),
    author: pr.user.login,
    head: pr.head.ref,
    head_sha: pr.head.sha,
    base: pr.base.ref,
    merged_at: pr.merged_at,
    // Open pull requests only; null otherwise, or if GitHub didn't say.
    checks: state?.checks ?? null,
    review_decision: state?.review_decision ?? null,
    mergeable: state?.mergeable ?? null,
    needs_rebase: state?.needs_rebase ?? null,
    open_threads: state ? state.threads.length : null,
    // Only with ?threads=1: they can be long.
    ...(threads ? { threads: state?.threads.map(threadToJson) ?? null } : {}),
    ...(checks
      ? { check_runs: state?.check_runs ?? null, checks_total: state?.checks_total ?? null }
      : {}),
    ...(deployments ? { deployments: state?.deployments ?? null } : {}),
    additions: pr.additions,
    deletions: pr.deletions,
    changed_files: pr.changed_files,
    comments: pr.comments + pr.review_comments,
    updated_at: pr.updated_at,
    url: pr.html_url,
    body: selectDescription(pr.body, bodies)?.text ?? null,
  };
}

function threadToJson(thread: ReviewThread) {
  return { ...thread, body: trimThread(thread.body) };
}

/** A thread's first comment, cut down to what says what it's about. */
export function trimThread(body: string) {
  const text = body.replace(/\r\n?/g, "\n").trim();
  return text.length <= THREAD_CHARS ? text : `${text.slice(0, THREAD_CHARS).trimEnd()}…`;
}

const THREAD_CHARS = 500;

/** The fields each pull request has in the JSON, for ?fields= to choose from. */
export const PULL_FIELDS = [
  "position",
  "number",
  "title",
  "status",
  "author",
  "head",
  "head_sha",
  "base",
  "merged_at",
  "checks",
  "review_decision",
  "mergeable",
  "needs_rebase",
  "open_threads",
  "threads",
  "check_runs",
  "checks_total",
  "deployments",
  "additions",
  "deletions",
  "changed_files",
  "comments",
  "updated_at",
  "url",
  "body",
] as const;

/** Only `fields` of a pull request's JSON, or all of it without. */
function pick<T extends Record<string, unknown>>(json: T, fields: string[] | undefined) {
  if (!fields) return json;
  for (const field of fields) {
    if (!(PULL_FIELDS as readonly string[]).includes(field)) {
      throw new InvalidOption(
        "fields",
        `Unknown field ${JSON.stringify(field)}. Fields: ${PULL_FIELDS.join(", ")}`,
      );
    }
  }
  return Object.fromEntries(fields.map((f) => [f, json[f]]));
}

/** The stack as JSON: a trimmed, stable shape rather than GitHub's raw responses. */
export function stackToJson(loaded: LoadedStack, options: StackOptions = {}) {
  const { owner, repo, stack, pulls } = loaded;
  const focus = findFocus(loaded, options.focus);
  return {
    ...canonicalRepo(pulls[0], owner, repo),
    number: stack.number,
    open: stack.open,
    base: stack.base.ref,
    created_at: stack.created_at,
    // When this was fetched from GitHub. Data may be cached for a while.
    fetched_at: stackFetchedAt(loaded) ?? null,
    // The pull request the reader is looking at, if they said.
    focus: focus && { number: focus.number, position: focus.position },
    // The lowest layer that can't merge yet, and why.
    blocked_by: findBlocker(loaded).blocker,
    // Bottom of the stack (merges first) to top.
    pull_requests: pulls.map((pr, i) =>
      pick({ position: i + 1, ...pullToJson(pr, options) }, options.fields),
    ),
  };
}

/**
 * A pull request looked up on its own: its stack with `stacked: true`, or
 * `stacked: false` and the pull request alone.
 */
export function pullLookupToJson(
  owner: string,
  repo: string,
  { pull, loaded }: PullLookup,
  options: StackOptions = {},
) {
  if (loaded) {
    const focus = lookupFocus(loaded, pull);
    return { stacked: true as const, ...stackToJson(loaded, { ...options, focus }) };
  }
  return {
    stacked: false as const,
    ...canonicalRepo(pull, owner, repo),
    fetched_at: pullFetchedAt(pull) ?? null,
    // No position: it isn't in a stack.
    pull_request: pick(pullToJson(pull, options), options.fields),
  };
}
