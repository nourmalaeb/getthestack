import type { Metadata } from "next";
import { cache } from "react";
import { MissingTarget } from "@/app/missing-target";
import { count } from "@/lib/core/markdown";
import { diagnose, findPull, uncheckedAfter } from "@/lib/diagnose";
import { GitHubError, type PullRequest, type Stack } from "@/lib/github";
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
import { CopyButton } from "./copy-button";
import { Freshness } from "./freshness";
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
  const markdownHref = `/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/stacks/${stack.number}.md${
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
            <a
              href={`https://github.com/${owner}/${repo}`}
              className="text-sm text-secondary hover:underline"
            >
              {owner}/{repo}
            </a>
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
          <StackBadge stack={stack} pulls={pulls} />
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
            <LinesChanged additions={lines.additions} deletions={lines.deletions} />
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
          <div className="flex items-center gap-4 border border-transparent px-4 font-mono text-sm">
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
  let pr;
  try {
    pr = await findPull(owner, repo, number);
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    if (e.retryAfter) return <MissingTarget {...props} diagnosis={uncheckedAfter(e)} />;
  }
  // Unless it claims to be in this very stack (a cached copy from before the
  // stack was deleted): its page would send the reader straight back here.
  const pullInstead = pr && pr.stack?.number !== pr.number ? pr.number : undefined;

  return (
    <MissingTarget
      {...props}
      diagnosis={await diagnose(owner, repo)}
      noPullEither={pr === null}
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

function StackBadge({ stack, pulls }: { stack: Stack; pulls: PullRequest[] }) {
  if (stack.open) return <span className="text-green-600 dark:text-green-400">Open</span>;
  // GitHub closes a stack once its last layer merges; that's a finished one.
  return pulls.every((p) => p.merged_at) ? (
    <span className="text-purple-600 dark:text-purple-400">Merged</span>
  ) : (
    <span className="text-secondary">Closed</span>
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
      className={`flex gap-4 rounded-lg border p-4 ${
        focused ? "ring-2 ring-sky-500 ring-offset-2 ring-offset-background " : ""
      }${
        isTop
          ? `border-neutral-300 border-t-transparent bg-[length:100%_4px] bg-origin-border bg-no-repeat shadow-sm dark:border-neutral-700 dark:border-t-transparent ${TOP_GRADIENT}`
          : "border-neutral-200 dark:border-neutral-800"
      }`}
    >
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
          <h2 className="font-medium leading-snug wrap-anywhere">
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
            {isTop && <TopLabel />}
            <PullStatus pr={pr} />
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-secondary">
          <span>#{pr.number}</span>
          <span className="flex items-center gap-1.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pr.user.avatar_url} alt="" width={16} height={16} className="rounded-full" />
            {pr.user.login}
          </span>
          <LinesChanged additions={pr.additions} deletions={pr.deletions} />
          <span>{count(pr.changed_files, "file")}</span>
          {pr.comments + pr.review_comments > 0 && (
            <span>{count(pr.comments + pr.review_comments, "comment")}</span>
          )}
          <span className="ml-auto flex gap-1.5">
            <QuickLink href={pr.html_url}>Conversation</QuickLink>
            <QuickLink href={`${pr.html_url}/files`}>Files changed</QuickLink>
          </span>
        </div>
        <ReadinessRow pr={pr} position={position} />

        {pr.body_html?.trim() && (
          <details className="group mt-3">
            <summary className="cursor-pointer list-none text-sm text-secondary select-none hover:text-foreground [&::-webkit-details-marker]:hidden">
              <span className="inline-block transition-transform group-open:rotate-90">›</span>{" "}
              Description
            </summary>
            <div
              className="prose prose-sm prose-neutral dark:prose-invert mt-3 max-w-none border-l-2 border-neutral-200 pl-4 dark:border-neutral-800 [&_.task-list-item]:list-none [&_.task-list-item-checkbox]:mr-1.5"
              // Already sanitized by GitHub's markdown renderer.
              dangerouslySetInnerHTML={{ __html: pr.body_html }}
            />
          </details>
        )}
      </div>
    </div>
  );
}

/** One segment per layer, bottom first, filled in as they merge. */
function MergeProgress({ pulls }: { pulls: PullRequest[] }) {
  return (
    <span aria-hidden className="inline-flex translate-y-[-1px] gap-0.5 align-middle">
      {pulls.map((pr) => (
        <span
          key={pr.number}
          className={`h-1.5 w-3 rounded-full ${
            pr.merged_at ? "bg-purple-500 dark:bg-purple-400" : "bg-neutral-200 dark:bg-neutral-800"
          }`}
        />
      ))}
    </span>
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

/** CI, review and merge state for an open layer, when GitHub gave it. */
function ReadinessRow({ pr, position }: { pr: PullRequest; position: number }) {
  const state = pr.readiness;
  if (pr.state !== "open" || !state) return null;
  const checks = CHECKS[state.checks];
  const review = state.review_decision && REVIEW[state.review_decision];
  const threads = state.threads.length;
  const blocks = needsRebase(pr, position);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-secondary">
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
    </div>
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
    <span title={title} className={`rounded-full px-2 py-px font-medium ${className}`}>
      {children}
    </span>
  );
}

/** A pill with a gradient outline: the gradient shows through a 1px gap
 * around a background-colored inside, keeping the text readable. */
function TopLabel() {
  return (
    <span aria-hidden className={`rounded-full p-px ${TOP_GRADIENT}`}>
      <span className="block rounded-full bg-background px-2 py-px text-xs font-medium">
        Top of stack
      </span>
    </span>
  );
}

function LinesChanged({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="font-mono whitespace-nowrap">
      {/* Like GitHub, a side with nothing in it is left out. */}
      {(additions > 0 || deletions === 0) && (
        <span className="text-green-600 dark:text-green-400">
          +{additions.toLocaleString("en-US")}
        </span>
      )}
      {additions > 0 && deletions > 0 && " "}
      {deletions > 0 && (
        <span className="text-red-600 dark:text-red-400">−{deletions.toLocaleString("en-US")}</span>
      )}
    </span>
  );
}

/**
 * A pull request title, with short code-like words (?threads=1, a/b.ts) kept
 * on one line: browsers may otherwise break right after a ? or a /.
 */
function Title({ text }: { text: string }) {
  return text.split(/(\s+)/).map((word, i) =>
    /[?=/&]/.test(word) && word.length <= 30 ? (
      <span key={i} className="whitespace-nowrap">
        {word}
      </span>
    ) : (
      word
    ),
  );
}

function QuickLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      className="rounded-md border border-neutral-200 px-2 py-0.5 text-xs text-secondary transition-colors hover:border-neutral-400 hover:text-foreground dark:border-neutral-800 dark:text-secondary dark:hover:border-neutral-600"
    >
      {children}
    </a>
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

/** The anchor for a layer, by position (1 is the bottom), e.g. layer-2. */
function layerId(position: number) {
  return `layer-${position}`;
}
