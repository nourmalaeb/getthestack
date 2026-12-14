import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { count } from "@/lib/core/markdown";
import { STACK_STATES, type StackState, stackTitle } from "@/lib/core/stack";
import { GitHubError, isValidOwner } from "@/lib/github";
import { type ListFilter, loadStacks } from "@/lib/stack";
import { MergeProgress, StackBadge, Title } from "./[number]/parts";

type Props = PageProps<"/[owner]/[repo]/stacks">;

/**
 * The filter from the query string. Unlike the .json and .md URLs, the page
 * starts on open stacks, and ignores a value it can't use rather than failing.
 */
async function filterParam(props: Props): Promise<ListFilter> {
  const { state, author } = await props.searchParams;
  const s = typeof state === "string" ? state : "";
  const a = typeof author === "string" ? author.trim().replace(/^@/, "") : "";
  return {
    state: (STACK_STATES as readonly string[]).includes(s) ? (s as StackState) : "open",
    author: a && isValidOwner(a) ? a : undefined,
  };
}

/** Cached per request, so metadata and page share one lookup. */
const load = cache(async (owner: string, repo: string, state: StackState, author?: string) => {
  try {
    return await loadStacks(owner, repo, { state, author });
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) notFound();
    throw e;
  }
});

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { owner, repo } = await props.params;
  return { title: `Stacks · ${owner}/${repo}` };
}

const TABS: { state: StackState; label: string }[] = [
  { state: "open", label: "Open" },
  { state: "closed", label: "Closed" },
  { state: "all", label: "All" },
];

/** A repo's stacks, newest first: the page for /{owner}/{repo}/stacks.json. */
export default async function StacksPage(props: Props) {
  const { owner, repo } = await props.params;
  const filter = await filterParam(props);
  const list = await load(owner, repo, filter.state, filter.author);
  const repoHref = `/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const href = (state: StackState, author = filter.author) => {
    const params = new URLSearchParams();
    if (state !== "open") params.set("state", state);
    if (author) params.set("author", author);
    const query = params.toString();
    return `${repoHref}/stacks${query ? `?${query}` : ""}`;
  };
  // The data URLs default to all, so always say which.
  const markdownHref = `${repoHref}/stacks.md?${new URLSearchParams({
    state: filter.state,
    ...(filter.author && { author: filter.author }),
  })}`;

  return (
    <main className="mx-auto w-full max-w-3xl py-10">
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
            <h1 className="mt-1 text-2xl font-semibold">Stacks</h1>
          </div>
          <a
            href={markdownHref}
            className="pb-1 text-xs text-secondary hover:text-foreground hover:underline"
          >
            Markdown
          </a>
        </div>
      </header>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
        <nav aria-label="Stack status" className="flex gap-1">
          {TABS.map(({ state, label }) => (
            <a
              key={state}
              href={href(state)}
              aria-current={state === filter.state ? "page" : undefined}
              className="rounded-md px-2.5 py-1 text-secondary hover:bg-neutral-100 hover:text-foreground aria-[current=page]:bg-neutral-100 aria-[current=page]:font-medium aria-[current=page]:text-foreground dark:hover:bg-neutral-800 dark:aria-[current=page]:bg-neutral-800"
            >
              {label}
            </a>
          ))}
        </nav>
        {/* A plain GET form: works without JavaScript. */}
        <form action={`${repoHref}/stacks`} className="flex items-center gap-1.5">
          {filter.state !== "open" && <input type="hidden" name="state" value={filter.state} />}
          <label htmlFor="author" className="text-secondary">
            By
          </label>
          <input
            id="author"
            name="author"
            defaultValue={filter.author}
            placeholder="any author"
            autoComplete="off"
            spellCheck={false}
            className="w-36 rounded-md border border-neutral-200 bg-transparent px-2 py-1 font-mono text-xs dark:border-neutral-800"
          />
          {filter.author && (
            <a
              href={href(filter.state, undefined)}
              className="rounded-md px-1.5 py-1 text-secondary hover:bg-neutral-100 hover:text-foreground dark:hover:bg-neutral-800"
            >
              Clear
            </a>
          )}
        </form>
      </div>

{list.stacks.length > 0 && (
      <p className="mb-3 text-xs text-secondary" aria-live="polite">
        {count(list.stacks.length, "stack")}
        {filter.author && <> with a pull request by @{filter.author}</>}, newest first
        {!list.complete && " (the repository has more than the 1,000 this reads)"}
      </p>
)}

      {list.stacks.length ? (
        <ol className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {list.stacks.map((stack) => {
            const title = stackTitle(list, stack);
            const pulls = stack.pull_requests;
            const merged = pulls.filter((p) => p.merged_at).length;
            return (
              <li key={stack.number} className="flex gap-4 px-4 py-3">
                <span className="w-16 shrink-0 pt-px text-right font-mono text-sm text-secondary max-sm:hidden">
                  #{stack.number}
                </span>
                <div className="min-w-0">
                  <a
                    href={`${repoHref}/stacks/${stack.number}`}
                    className="font-medium wrap-anywhere hover:underline"
                  >
                    {title ? <Title text={title} /> : `Stack #${stack.number}`}
                  </a>
                  <p className="mt-1 text-xs leading-5 text-secondary">
                    {/* The number's column is too wide for a phone. */}
                    <span className="font-mono sm:hidden">#{stack.number} · </span>
                    <StackBadge stack={stack} /> · {merged} of {count(pulls.length, "layer")}{" "}
                    merged <MergeProgress pulls={pulls} /> · into{" "}
                    <code className="font-mono">{stack.base.ref}</code> · opened{" "}
                    <time
                      dateTime={stack.created_at}
                      title={stack.created_at}
                      className="whitespace-nowrap"
                    >
                      {shortDate(stack.created_at)}
                    </time>
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="rounded-lg border border-dashed border-neutral-200 px-4 py-8 text-center text-sm text-secondary dark:border-neutral-800">
          No {filter.state === "all" ? "" : `${filter.state} `}stacks
          {filter.author && <> with a pull request by @{filter.author}</>}.
          {filter.state !== "all" && (
            <>
              {" "}
              <a href={href("all")} className="underline hover:text-foreground">
                See all
              </a>
            </>
          )}
        </p>
      )}
    </main>
  );
}

/** "Dec 14", or "Dec 14, 2025" for another year. UTC, so server and reader agree. */
function shortDate(iso: string) {
  const date = new Date(iso);
  const sameYear = date.getUTCFullYear() === new Date().getUTCFullYear();
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
    timeZone: "UTC",
  });
}
