import type { Metadata } from "next";
import { cache } from "react";
import { MissingTarget } from "@/app/missing-target";
import { count } from "@/lib/core/markdown";
import { trimThread } from "@/lib/core/stack";
import type {
  Deployment,
  Readiness as ReadinessState,
  ReviewThread,
} from "@/lib/core/types";
import { diagnose, findPull, uncheckedAfter } from "@/lib/diagnose";
import { GitHubError, type PullRequest } from "@/lib/github";
import {
  type Blocker,
  describeBlocker,
  findBlocker,
  type LoadedStack,
  loadStack,
  needsRebase,
  StackPullMissing,
  stackFetchedAt,
  stackLines,
} from "@/lib/stack";
import { type CardTab, CardTabs } from "./card-tabs";
import { CopyButton } from "./copy-button";
import { Freshness } from "./freshness";
import {
  LinesChanged,
  layerId,
  MergeProgress,
  repoHref,
  StackBadge,
  stackHref as toStackHref,
  Title,
} from "./parts";
import { ReverseButton, StackList } from "./stack-order";

type Props = PageProps<"/[owner]/[repo]/stacks/[number]">;

/** GitHub has no such stack, or has it but a pull request in it 404s. */
type Miss = { miss: "stack" } | { miss: "pull"; pull: number };

/** The stack, or why it couldn't be loaded. Cached per request, so metadata
 * and page share one lookup. */
const loadCached = cache(
  async (owner: string, repo: string, number: string): Promise<LoadedStack | Miss> => {
    try {
      return await loadStack(owner, repo, number);
    } catch (e) {
      if (e instanceof StackPullMissing) return { miss: "pull", pull: e.pull };
      if (e instanceof GitHubError && e.status === 404) return { miss: "stack" };
      throw e;
    }
  },
);

async function load(props: Props) {
  const { owner, repo, number } = await props.params;
  return loadCached(owner, repo, number);
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const loaded = await load(props);
  if ("miss" in loaded) {
    return {
      title: loaded.miss === "pull" ? "Couldn't load stack" : "Stack not found",
      robots: { index: false },
    };
  }
  const { owner, repo, stack, pulls } = loaded;
  const title = `Stack #${stack.number} · ${owner}/${repo}`;
  return {
    title,
    description: `${pulls.length} pull requests into ${stack.base.ref}: ${pulls
      .map((p) => `#${p.number}`)
      .join(" → ")}`,
  };
}

export default async function StackPage(props: Props) {
  const loaded = await load(props);
  if ("miss" in loaded) return <Missing {...await props.params} miss={loaded} />;
  const { owner, repo, stack, pulls } = loaded;
  const lines = await stackLines(loaded);
  const fetchedAt = stackFetchedAt(loaded);
  const focus = await focusParam(props, pulls);
  const merged = pulls.filter((p) => p.merged_at).length;
  const { blocker, ready } = findBlocker(loaded);
  // Top of the stack first, so the base branch sits at the bottom. StackList
  // flips it if the reader prefers bottom first.
  const topDown = [...pulls].reverse();
  const stackHref = toStackHref(owner, repo, stack.number);
  const markdownHref = `${stackHref}.md${
    focus ? `?focus=${focus}` : ""
  }`;
  // Any pull request in the stack identifies it; the top one is the least
  // likely to have merged and gone.
  const checkout = `gh stack checkout ${topDown[0]?.html_url ?? stack.number}`;

  return (
    <main className="mx-auto w-full max-w-3xl py-10">
      {/* React hoists this into <head>. Set here rather than in metadata
          alternates so the href stays relative without a metadataBase. */}
      <link rel="alternate" type="text/markdown" href={markdownHref} />
      <header className="mb-6">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div>
            <p className="text-sm text-secondary">
              <a href={`https://github.com/${owner}/${repo}`} className="hover:underline">
                {owner}/{repo}
              </a>
              {" · "}
              {/* The repo's other stacks. */}
              <a href={`${repoHref(owner, repo)}/stacks`} className="hover:underline">
                Stacks
              </a>
            </p>
            <h1 className="mt-1 text-2xl font-semibold">Stack #{stack.number}</h1>
          </div>
          {/* For pasting into an LLM or agent. */}
          <span className="flex flex-wrap items-center gap-1.5 pb-1 text-xs text-secondary">
            {/* Copy link covers it where space is short. */}
            <a href={markdownHref} className="hover:text-foreground hover:underline max-sm:hidden">
              Markdown
            </a>
            <CopyButton href={markdownHref} copy="url">
              Copy link
            </CopyButton>
            <CopyButton href={markdownHref} copy="content">
              Copy markdown
            </CopyButton>
            <CopyButton copy="text" text={checkout}>
              <span title={checkout}>Copy checkout</span>
            </CopyButton>
          </span>
        </div>
        <p className="mt-2 text-sm leading-6 text-secondary">
          <StackBadge stack={stack} />
          {ready && (
            <>
              {" · "}
              <span
                className="font-medium text-green-700 dark:text-green-400"
                title="Every open layer can merge"
              >
                Ready to merge
              </span>
            </>
          )}
          {" · "}
          {merged} of {pulls.length} merged <MergeProgress pulls={pulls} /> · into{" "}
          <code className="font-mono">{stack.base.ref}</code> ·{" "}
          <span title={lines.exact ? "Lines changed by the whole stack" : "Lines changed, summed across pull requests"}>
            {/* The whole stack's diff, labelled by layer. */}
            <a href={`${stackHref}/files`} className="hover:underline">
              <LinesChanged additions={lines.additions} deletions={lines.deletions} />
            </a>
            {!lines.exact && " (sum)"}
          </span>
          {fetchedAt && (
            <>
              {" · "}
              <Freshness
                fetchedAt={fetchedAt}
                owner={owner}
                repo={repo}
                number={String(stack.number)}
              />
            </>
          )}
        </p>
        {blocker && <Blocked blocker={blocker} />}
      </header>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-secondary">
        {/* Both versions render; CSS shows the one for the saved order, so
            it's right before hydration. */}
        <p aria-live="polite">
          <span className="bottom-up:hidden">
            <span className="font-medium">↓ Top of the stack first</span>
            <span className="max-sm:hidden">, so it merges from the bottom up</span>
          </span>
          <span className="hidden bottom-up:inline">
            <span className="font-medium">↑ Bottom of the stack first</span>, in merge order
          </span>
        </p>
        <ReverseButton />
      </div>
      <StackList
        items={topDown.map((pr, i) => (
          <li key={pr.number} id={layerId(pulls.length - i)} className="scroll-mt-4">
            <PullCard
              pr={pr}
              position={pulls.length - i}
              size={pulls.length}
              focused={pr.number === focus}
            />
          </li>
        ))}
        base={
          // Same border width, padding, and number column as PullCard, so the
          // glyph lines up with the positions and the branch with the titles.
          <div className="flex items-center gap-4 border border-transparent px-card font-mono text-sm">
            <span
              aria-hidden
              className="shrink-0 text-right text-secondary"
              style={{ width: numberColumnWidth(pulls.length) }}
            >
              <span className="bottom-up:hidden">└</span>
              <span className="hidden bottom-up:inline">┌</span>
            </span>
            <span className="sr-only">Base branch:</span>
            <span className="rounded-md bg-neutral-100 px-2 py-0.5 font-medium text-secondary dark:bg-neutral-800 dark:text-secondary">
              {stack.base.ref}
            </span>
          </div>
        }
      />
    </main>
  );
}

/**
 * The pull request the reader came from (?focus=), if it's in this stack.
 * Anything else is ignored: the page is still worth showing.
 */
async function focusParam(props: Props, pulls: PullRequest[]) {
  const { focus } = await props.searchParams;
  const n = Number(focus);
  return pulls.some((p) => p.number === n) ? n : undefined;
}

async function Missing({
  owner,
  repo,
  number,
  miss,
}: {
  owner: string;
  repo: string;
  number: string;
  miss: Miss;
}) {
  const props = { kind: "stacks", owner, repo, number } as const;

  // Only reachable for a public repo: getStack 404s private ones.
  if (miss.miss === "pull") {
    return (
      <MissingTarget
        {...props}
        diagnosis={{ owner: "ok", repo: "ok", number: "ok" }}
        missingPull={miss.pull}
      />
    );
  }

  // GitHub has no such stack. If it has a pull request with this number,
  // that's probably what was meant, so offer a link to it. A link, not a
  // redirect: with cached data, pull request and stack pages could otherwise
  // send the reader around in circles.
  let found;
  try {
    found = await findPull(owner, repo, number);
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    if (e.retryAfter) return <MissingTarget {...props} diagnosis={uncheckedAfter(e)} />;
  }
  // Unless it claims to be in this very stack (a cached copy from before the
  // stack was deleted): its page would send the reader straight back here.
  const pullInstead = found && found.stack !== found.pull.number ? found.pull.number : undefined;

  return (
    <MissingTarget
      {...props}
      diagnosis={await diagnose(owner, repo)}
      noPullEither={found === null}
      pullInstead={pullInstead}
    />
  );
}

/** Just wide enough for the largest position, so the digits sit flush left. */
function numberColumnWidth(size: number) {
  return `${String(size).length}ch`;
}

/** What's holding the stack up, linking to that layer. */
function Blocked({ blocker }: { blocker: Blocker }) {
  return (
    <p className="mt-3 rounded-md bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <span className="font-medium">Blocked:</span>{" "}
      <a href={`#${layerId(blocker.position)}`} className="hover:underline">
        {describeBlocker(blocker)}
      </a>
    </p>
  );
}

/** Colors for the top of the stack's highlight bar and position number. */
const TOP_GRADIENT = "bg-linear-to-r from-fuchsia-500 via-amber-400 to-sky-500";

function PullCard({
  pr,
  position,
  size,
  focused,
}: {
  pr: PullRequest;
  position: number;
  size: number;
  /** The pull request the reader came from. */
  focused: boolean;
}) {
  // Only worth calling out when there's something below it.
  const isTop = size > 1 && position === size;
  return (
    <div
      aria-current={focused || undefined}
      // The top card's bar is a 4px strip of background starting at the
      // border's outer edge, showing through a transparent top border, so it
      // sits flush with the edge and follows the rounded corners.
      className={`relative flex gap-4 rounded-lg border p-card ${
        isTop
          ? `border-neutral-300 border-t-transparent bg-[length:100%_4px] bg-origin-border bg-no-repeat shadow-sm dark:border-neutral-700 dark:border-t-transparent ${TOP_GRADIENT}`
          : "border-neutral-200 dark:border-neutral-800"
      }`}
    >
      {/* Centred in the page's margin, level with the title's first line.
          Browsers skip backgrounds when printing unless told otherwise. */}
      {focused && (
        <span
          aria-hidden
          className="absolute top-card left-[calc(var(--spacing-gutter)/-2)] h-(--leading-title) w-1 -translate-x-1/2 rounded-full bg-sky-500 [print-color-adjust:exact]"
        />
      )}
      <span
        className="shrink-0 pt-0.5 text-right font-mono text-sm text-secondary"
        style={{ width: numberColumnWidth(size) }}
      >
        {/* Links to this layer's anchor, so it can be copied and shared. */}
        <a
          href={`#${layerId(position)}`}
          aria-hidden
          tabIndex={-1}
          title={`Link to layer ${position}`}
          // Solid, not gradient: readable, and still there when printed.
          className={`hover:underline ${
            isTop ? "font-semibold text-fuchsia-600 dark:text-fuchsia-400" : ""
          }`}
        >
          {position}
        </a>
        <span className="sr-only">
          {`Position ${position} of ${size}${
            size === 1
              ? " (only)"
              : position === 1
                ? " (bottom)"
                : position === size
                  ? " (top)"
                  : ""
          }`}
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          {/* Long words (a URL, a class name) break anywhere rather than overflow. */}
          <h2 className="font-medium leading-title wrap-anywhere">
            <a href={pr.html_url} className="hover:underline">
              <Title text={pr.title} />
            </a>
          </h2>
          {/* Stacked on narrow screens so the title keeps its width. */}
          <span className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center">
            {/* Already announced with the position, so hidden from screen readers. */}
            {focused && (
              <span className="text-xs font-medium text-sky-700 dark:text-sky-300">
                You came from here
              </span>
            )}
            <PullStatus pr={pr} />
          </span>
        </div>
        {/* The title links to the pull request, the line counts to its diff. */}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary">
          <span>#{pr.number}</span>
          <span className="flex items-center gap-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pr.user.avatar_url} alt="" width={16} height={16} className="rounded-full" />
            {pr.user.login}
          </span>
          <a
            href={`${pr.html_url}/files`}
            title="Files changed"
            className="rounded-sm hover:underline"
          >
            <span className="sr-only">Files changed: </span>
            <LinesChanged additions={pr.additions} deletions={pr.deletions} />
          </a>
          <span>{count(pr.changed_files, "file")}</span>
          {pr.comments + pr.review_comments > 0 && (
            <span>{count(pr.comments + pr.review_comments, "comment")}</span>
          )}
          <Readiness pr={pr} position={position} />
        </div>

        <PullTabs pr={pr} />
      </div>
    </div>
  );
}

/**
 * GitHub's HTML with its code blocks and tables focusable, so that wide ones
 * can be scrolled with the keyboard. Any other "<pre" in it is escaped.
 */
function focusableScrollers(html: string) {
  return html.replace(/<(pre|table)(?=[\s>])/g, '<$1 tabindex="0"');
}

/** The card's tabs, each only when it has something to show. */
function PullTabs({ pr }: { pr: PullRequest }) {
  const state = pr.readiness;
  const tabs: CardTab[] = [];
  if (pr.body_html?.trim()) {
    tabs.push({
      id: "description",
      label: "Description",
      panel: (
        <div
          className="prose prose-sm prose-neutral dark:prose-invert max-w-none wrap-break-word [&_table]:block [&_table]:overflow-x-auto [&_.task-list-item]:list-none [&_.task-list-item-checkbox]:mr-1.5"
          // Already sanitized by GitHub's markdown renderer.
          dangerouslySetInnerHTML={{ __html: focusableScrollers(pr.body_html) }}
        />
      ),
    });
  }
  if (state?.deployments.length) {
    tabs.push({
      id: "previews",
      label: <TabLabel text="Previews" count={state.deployments.length} />,
      panel: <Deployments deployments={state.deployments} />,
    });
  }
  if (state?.checks_total) {
    const failing = state.check_runs.filter((c) => c.result === "failure").length;
    tabs.push({
      id: "checks",
      label: (
        <TabLabel
          text="Checks"
          count={state.checks_total}
          note={failing > 0 && <span className="text-red-700 dark:text-red-400">{failing} failing</span>}
        />
      ),
      panel: <Checks pr={pr} state={state} />,
    });
  }
  if (state?.threads.length) {
    tabs.push({
      id: "threads",
      label: <TabLabel text="Threads" count={state.threads.length} />,
      panel: <Threads threads={state.threads} />,
    });
  }
  return tabs.length > 0 && <CardTabs tabs={tabs} />;
}

function TabLabel({ text, count, note }: { text: string; count: number; note?: React.ReactNode }) {
  return (
    <>
      {text}
      <span className="text-xs tabular-nums text-secondary">{count}</span>
      {note && <span className="text-xs">{note}</span>}
    </>
  );
}

const DEPLOYMENT_STATE = {
  success: null,
  failure: { label: "Failed", color: "text-red-700 dark:text-red-400" },
  pending: { label: "Deploying", color: "text-amber-700 dark:text-amber-400" },
  inactive: { label: "Inactive", color: "text-secondary" },
} as const;

function Deployments({ deployments }: { deployments: Deployment[] }) {
  return (
    <ul className="space-y-1.5 text-sm">
      {deployments.map((d) => {
        const state = DEPLOYMENT_STATE[d.state];
        return (
          <li key={d.environment} className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{d.environment}</span>
            {d.url ? (
              <a href={d.url} className="font-mono text-xs break-all hover:underline">
                {d.url.replace(/^https?:\/\//, "")}
              </a>
            ) : (
              <span className="text-secondary">No URL</span>
            )}
            {state && <span className={`text-xs ${state.color}`}>{state.label}</span>}
            {/* The url is the branch's (Vercel), which moves with each push. */}
            {d.deployment_url && d.deployment_url !== d.url && (
              <a
                href={d.deployment_url}
                className="text-xs text-secondary hover:text-foreground hover:underline"
              >
                This commit
              </a>
            )}
            {/* Vercel's log URL is the deployment's own. */}
            {d.log_url && d.log_url !== d.url && d.log_url !== d.deployment_url && (
              <a href={d.log_url} className="text-xs text-secondary hover:text-foreground hover:underline">
                Log
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const CHECK_RESULT = {
  failure: { label: "Failed", dot: "bg-red-500" },
  pending: { label: "Running", dot: "bg-amber-400" },
  cancelled: { label: "Cancelled", dot: "bg-neutral-400 dark:bg-neutral-500" },
  success: { label: "Passed", dot: "bg-green-500" },
  neutral: { label: "Neutral", dot: "bg-neutral-300 dark:bg-neutral-700" },
  skipped: { label: "Skipped", dot: "bg-neutral-300 dark:bg-neutral-700" },
} as const;

/** Each check, failing first. Long lists scroll rather than stretch the card. */
function Checks({ pr, state }: { pr: PullRequest; state: ReadinessState }) {
  const unlisted = state.checks_total - state.check_runs.length;
  // GitHub can't be asked for the failing ones first, only the first 100.
  const failingUnlisted =
    state.checks === "failure" && !state.check_runs.some((c) => c.result === "failure");
  return (
    <>
      {failingUnlisted && (
        <p className="mb-2 text-sm text-red-700 dark:text-red-400">
          CI is failing, but not in the first {state.check_runs.length} checks.
        </p>
      )}
      <ul className="max-h-72 space-y-1 overflow-y-auto text-sm">
        {state.check_runs.map((check, i) => {
          const result = CHECK_RESULT[check.result];
          return (
            // Names can repeat (the same job in two workflows).
            <li key={i} className="flex items-center gap-2">
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${result.dot}`} />
              <span className="sr-only">{result.label}:</span>
              {check.url ? (
                <a href={check.url} className="min-w-0 truncate hover:underline" title={check.name}>
                  {check.name}
                </a>
              ) : (
                <span className="min-w-0 truncate" title={check.name}>
                  {check.name}
                </span>
              )}
              {check.result !== "success" && (
                <span aria-hidden className="shrink-0 text-xs text-secondary">
                  {result.label}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <a
        href={`${pr.html_url}/checks`}
        className="mt-2 inline-block text-xs text-secondary hover:text-foreground hover:underline"
      >
        {unlisted > 0 ? `${unlisted} more on GitHub` : "All checks on GitHub"}
      </a>
    </>
  );
}

/** A thread's first comment as plain text: code blocks and headings marked up. */
function threadPreview(body: string) {
  return (
    trimThread(body)
      // trimThread can cut a block short, so it may have no closing fence.
      .replace(/```suggestion[^\n]*\n[\s\S]*?(?:```|$)/g, "[Suggested change]")
      .replace(/```[^\n]*\n[\s\S]*?(?:```|$)/g, "[Code]")
      .replace(/^#+\s*/gm, "")
      .trim()
  );
}

function Threads({ threads }: { threads: ReviewThread[] }) {
  return (
    <ul className="space-y-3 text-sm">
      {threads.map((t) => (
        <li key={t.url}>
          <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-secondary">
            <code className="font-mono break-all">
              {t.line === null ? t.path : `${t.path}:${t.line}`}
            </code>
            {t.line === null && <span>outdated</span>}
            <span>{t.author ? `@${t.author}` : "deleted user"}</span>
            <a href={t.url} className="hover:text-foreground hover:underline">
              View
            </a>
          </p>
          <p className="mt-0.5 line-clamp-3 whitespace-pre-line wrap-anywhere">
            {threadPreview(t.body)}
          </p>
        </li>
      ))}
    </ul>
  );
}

const CHECKS = {
  success: { label: "CI passing", dot: "bg-green-500" },
  failure: { label: "CI failing", dot: "bg-red-500" },
  pending: { label: "CI running", dot: "bg-amber-400" },
  none: { label: "No CI", dot: "bg-neutral-300 dark:bg-neutral-700" },
} as const;

const REVIEW = {
  approved: { label: "Approved", color: "text-green-700 dark:text-green-400" },
  changes_requested: { label: "Changes requested", color: "text-red-700 dark:text-red-400" },
  review_required: { label: "Review required", color: "text-amber-700 dark:text-amber-400" },
} as const;

/**
 * CI, review and merge state for an open layer, when GitHub gave it: items
 * for the card's meta row.
 */
function Readiness({ pr, position }: { pr: PullRequest; position: number }) {
  const state = pr.readiness;
  if (pr.state !== "open" || !state) return null;
  const checks = CHECKS[state.checks];
  const review = state.review_decision && REVIEW[state.review_decision];
  const threads = state.threads.length;
  const blocks = needsRebase(pr, position);
  return (
    <>
      <span className="flex items-center gap-1.5">
        <span aria-hidden className={`size-2 rounded-full ${checks.dot}`} />
        {checks.label}
      </span>
      {review && <span className={review.color}>{review.label}</span>}
      {threads > 0 && (
        <a href={`${pr.html_url}/files`} className="hover:text-foreground hover:underline">
          {count(threads, "open thread")}
        </a>
      )}
      {state.mergeable === "conflicting" && (
        <Pill className="bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300">Conflicts</Pill>
      )}
      {state.needs_rebase && (
        <Pill
          className={
            blocks
              ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
              : "bg-neutral-100 text-secondary dark:bg-neutral-800"
          }
          title={`${pr.base.ref} has commits this branch doesn't`}
        >
          {blocks ? "Needs rebase" : `Behind ${pr.base.ref}`}
        </Pill>
      )}
    </>
  );
}

function Pill({
  className,
  title,
  children,
}: {
  className: string;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <span title={title} className={`rounded-full px-2 py-px text-xs font-medium ${className}`}>
      {children}
    </span>
  );
}

function PullStatus({ pr }: { pr: PullRequest }) {
  const [label, className] = pr.merged_at
    ? ["Merged", "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300"]
    : pr.state === "closed"
      ? ["Closed", "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"]
      : pr.draft
        ? ["Draft", "bg-neutral-100 text-secondary dark:bg-neutral-800 dark:text-secondary"]
        : ["Open", "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300"];

  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      {label}
    </span>
  );
}
