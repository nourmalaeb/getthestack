import {
  describeBlocker,
  findBlocker,
  type Focus,
  findFocus,
  type LoadedStack,
  lookupFocus,
  type PullLookup,
  pullFetchedAt,
  pullStatus,
  type StackOptions,
  stackFetchedAt,
  type StackList,
  stackStatus,
  stackTitle,
  trimThread,
} from "./stack";
import { containDescription, selectDescription } from "./description";
import type { Check, Deployment, PullRequest, Readiness, ReviewThread } from "./types";

const STATUS_LABEL = {
  merged: "Merged",
  closed: "Closed",
  draft: "Draft",
  open: "Open",
} as const;

/**
 * The stack as a single Markdown document, for LLMs and agents. Pull requests
 * run bottom to top, the order they merge in.
 */
export function stackToMarkdown(loaded: LoadedStack, options: StackOptions = {}) {
  const { owner, repo, stack, pulls } = loaded;
  const focus = findFocus(loaded, options.focus);
  const merged = pulls.filter((p) => p.merged_at).length;
  const lines = [
    `# Stack #${stack.number} · ${owner}/${repo}`,
    "",
    `${stack.open ? "Open" : "Closed"} · ${count(pulls.length, "pull request")} · ${merged} merged · into ${code(stack.base.ref)}`,
    "",
    ...asOf(stackFetchedAt(loaded)),
    ...blockerLines(loaded),
    ...(focus ? [focusLine(focus, pulls.length, stack.base.ref), ""] : []),
    `Repository: https://github.com/${owner}/${repo}`,
    "",
    `Pull requests are listed bottom to top, in merge order. The first targets ${code(stack.base.ref)}, and each later one builds on the one before it.`,
    "",
    ...summaryTable(pulls),
  ];

  pulls.forEach((pr, i) => {
    lines.push(
      "",
      ...pullToMarkdown(pr, {
        position: { at: i + 1, size: pulls.length },
        focused: pr.number === focus?.number,
        ...options,
      }),
    );
  });

  return lines.join("\n") + "\n";
}

/** What's holding the stack up, or that nothing is. */
function blockerLines(loaded: LoadedStack) {
  const { blocker, ready } = findBlocker(loaded);
  if (blocker) return [`**Blocked:** ${describeBlocker(blocker, code)}`, ""];
  return ready ? ["**Ready:** every open layer can merge.", ""] : [];
}

/** When the data was fetched from GitHub, if the source says. */
function asOf(time: string | undefined) {
  return time ? [`Data as of ${time.replace(/\.\d+Z$/, "Z")}.`, ""] : [];
}

/** The whole stack in one table, so a reader can stop before the details. */
function summaryTable(pulls: PullRequest[]) {
  return [
    "| # | Pull request | Title | Status | Branch |",
    "| --- | --- | --- | --- | --- |",
    ...pulls.map(
      (pr, i) =>
        `| ${i + 1} | #${pr.number} | ${cell(pr.title)} | ${STATUS_LABEL[pullStatus(pr)]} | ${cell(
          `${code(pr.head.ref)} → ${code(pr.base.ref)}`,
        )} |`,
    ),
  ];
}

/** Text that can't end a table cell early or break the row. */
function cell(text: string) {
  return text.replace(/\s+/g, " ").replace(/\|/g, "\\|");
}

/** E.g. "You are looking at #3, layer 2 of 5. It builds on #2, and #4 builds on it." */
function focusLine({ number, position, below, above }: Focus, size: number, base: string) {
  const where = `You are looking at #${number}, layer ${position} of ${size}${edgeLabel(position, size)}.`;
  const on = below ? `#${below.number}` : code(base);
  if (!above) return `${where} It builds on ${on}${size > 1 ? ", and nothing builds on it" : ""}.`;
  return `${where} It builds on ${on}, and #${above.number} builds on it.`;
}

/** A repo's stacks, newest first: one line each, with its layers. */
export function stackListToMarkdown(list: StackList) {
  const { owner, repo, stacks, complete, fetched_at, filter } = list;
  const which = [
    filter.state === "all" ? "All" : STATUS_LABEL[filter.state],
    "stacks",
    filter.author ? `with a pull request by @${filter.author}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const lines = [
    `# Stacks · ${owner}/${repo}`,
    "",
    `${which}, newest first: ${count(stacks.length, "stack")}.`,
    "",
    ...asOf(fetched_at),
    ...(complete ? [] : ["_The repository has more stacks than this list reads (1,000)._", ""]),
  ];
  if (!stacks.length) return lines.join("\n") + "\n";
  lines.push(
    "| Stack | Title | Status | Base | Pull requests, bottom to top |",
    "| --- | --- | --- | --- | --- |",
    ...stacks.map(
      (s) =>
        `| #${s.number} | ${cell(stackTitle(list, s) ?? "")} | ${STATUS_LABEL[stackStatus(s)]} | ${cell(code(s.base.ref))} | ${s.pull_requests
          .map((p) => `#${p.number} (${STATUS_LABEL[pullStatus(p)].toLowerCase()})`)
          .join(" → ")} |`,
    ),
    "",
    `Each stack in full: /${owner}/${repo}/stacks/{n}.md`,
  );
  return lines.join("\n") + "\n";
}

/**
 * A pull request looked up on its own: its stack, or a note that it isn't in
 * one and the pull request alone.
 */
export function pullLookupToMarkdown(
  owner: string,
  repo: string,
  { pull, loaded }: PullLookup,
  options: StackOptions = {},
) {
  if (loaded) return stackToMarkdown(loaded, { ...options, focus: lookupFocus(loaded, pull) });
  const lines = [
    `# #${pull.number} · ${owner}/${repo}`,
    "",
    "This pull request isn't part of a stack.",
    "",
    ...asOf(pullFetchedAt(pull)),
    ...pullToMarkdown(pull, options),
  ];
  return lines.join("\n") + "\n";
}

/** A pull request's section. */
function pullToMarkdown(
  pr: PullRequest,
  {
    position,
    focused = false,
    bodies = "full",
    threads = false,
    checks = false,
    deployments = false,
  }: Pick<StackOptions, "bodies" | "threads" | "checks" | "deployments"> & {
    /** Its place in a stack, if it's in one. */
    position?: { at: number; size: number };
    /** It's the one the reader is looking at. */
    focused?: boolean;
  },
) {
  const comments = pr.comments + pr.review_comments;
  const lines = position
    ? [
        `## ${position.at}. ${pr.title} (#${pr.number})`,
        "",
        `- Position: ${position.at} of ${position.size}${edgeLabel(position.at, position.size)}`,
      ]
    : [`## ${pr.title} (#${pr.number})`, ""];
  if (focused) lines.push("- **You are looking at this pull request.**");
  lines.push(
    `- Status: ${STATUS_LABEL[pullStatus(pr)]}`,
    ...readinessLines(pr),
    `- Author: @${pr.user.login}`,
    `- Branch: ${code(pr.head.ref)} → ${code(pr.base.ref)}`,
    `- Changes: +${pr.additions} −${pr.deletions} across ${count(pr.changed_files, "file")}`,
    `- Comments: ${comments}`,
    `- Conversation: ${pr.html_url}`,
    `- Files changed: ${pr.html_url}/files`,
  );

  const selected = selectDescription(pr.body, bodies);
  const description = selected && containDescription(selected.text, 3).trim();
  if (description) {
    lines.push("", "### Description", "", description);
    if (selected.trimmed) lines.push("", `_First paragraph only. Full description: ${pr.html_url}_`);
  }
  const open = pr.readiness?.threads ?? [];
  if (threads && open.length) {
    lines.push("", "### Open review threads", "", ...open.map(threadLine));
  }
  const state = pr.readiness;
  if (checks && state?.checks_total) lines.push("", "### Checks", "", ...checkLines(pr, state));
  if (deployments && state?.deployments.length) {
    lines.push("", "### Deployments", "", ...state.deployments.map(deploymentLine));
  }
  return lines;
}

const CHECKS_LABEL = {
  success: "passing",
  failure: "failing",
  pending: "running",
  none: "none reported",
} as const;

const REVIEW_LABEL = {
  approved: "approved",
  changes_requested: "changes requested",
  review_required: "review required",
} as const;

const MERGEABLE_LABEL = {
  mergeable: "none",
  conflicting: "yes, with the base branch",
  unknown: "not known yet",
} as const;

/** CI, review and merge state, for an open pull request. */
function readinessLines(pr: PullRequest) {
  if (pr.state !== "open") return [];
  const state = pr.readiness;
  if (!state) return ["- Merge state: unavailable"];
  const lines = [
    `- CI: ${CHECKS_LABEL[state.checks]}`,
    `- Review: ${state.review_decision ? REVIEW_LABEL[state.review_decision] : "not required"}`,
    `- Conflicts: ${MERGEABLE_LABEL[state.mergeable]}`,
    `- Open review threads: ${state.threads.length}`,
  ];
  if (state.needs_rebase !== null) {
    const rebase = state.needs_rebase ? `${code(pr.base.ref)} has commits this branch doesn't` : "no";
    lines.push(`- Needs a rebase: ${rebase}`);
  }
  return lines;
}

const RESULT_LABEL: Record<Check["result"], string> = {
  success: "passed",
  failure: "failed",
  pending: "running",
  cancelled: "cancelled",
  skipped: "skipped",
  neutral: "neutral",
};

/** Results that need nothing done, counted rather than listed. */
const QUIET = new Set<Check["result"]>(["success", "skipped", "neutral"]);

/**
 * Each check that failed, is running or was cancelled, then how many others
 * passed or were skipped: a long list of passes is mostly noise.
 */
function checkLines(pr: PullRequest, { check_runs, checks_total }: Readiness) {
  const lines = check_runs
    .filter((c) => !QUIET.has(c.result))
    .map(({ name, result, url }) => `- ${RESULT_LABEL[result]}: ${name}${url ? ` ${url}` : ""}`);
  const quiet = [...QUIET].flatMap((result) => {
    const n = check_runs.filter((c) => c.result === result).length;
    return n ? [`${n} ${RESULT_LABEL[result]}`] : [];
  });
  if (quiet.length) lines.push(`- ${quiet.join(", ")}`);
  const unlisted = checks_total - check_runs.length;
  if (unlisted > 0) lines.push(`- ${unlisted} more not fetched: ${pr.html_url}/checks`);
  return lines;
}

const DEPLOYMENT_LABEL: Record<Deployment["state"], string> = {
  success: "live",
  failure: "failed",
  pending: "deploying",
  inactive: "inactive",
};

/** E.g. "- Preview (live): https://…" */
function deploymentLine({ environment, state, url, log_url }: Deployment) {
  return `- ${environment} (${DEPLOYMENT_LABEL[state]}): ${url ?? log_url ?? "no URL"}`;
}

/** E.g. "- `lib/a.ts:12`, @bob: Rename this? https://…" */
function threadLine({ path, line, author, body, url }: ReviewThread) {
  const where = line === null ? `${code(path)} (outdated)` : code(`${path}:${line}`);
  const who = author ? `@${author}` : "a deleted user";
  const text = trimThread(body).replace(/\s+/g, " ");
  return `- ${where}, ${who}: ${text} ${url}`;
}

function edgeLabel(position: number, size: number) {
  if (size === 1) return " (only)";
  if (position === 1) return " (bottom)";
  if (position === size) return " (top)";
  return "";
}

/** E.g. "1 file", "3 files". */
export function count(n: number, noun: string) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** Inline code that survives backticks in the text (e.g. a branch name). */
function code(text: string) {
  const runs = text.match(/`+/g) ?? [];
  const ticks = "`".repeat(Math.max(0, ...runs.map((r) => r.length)) + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${ticks}${pad}${text}${pad}${ticks}`;
}
