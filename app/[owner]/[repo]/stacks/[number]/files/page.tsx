import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { count } from "@/lib/core/markdown";
import { GitHubError, type PullRequest } from "@/lib/github";
import { loadStackFiles, type StackFile } from "@/lib/stack";
import { LinesChanged, layerId, stackHref as toStackHref } from "../parts";

type Props = PageProps<"/[owner]/[repo]/stacks/[number]/files">;

/** Patches longer than this start collapsed. */
const OPEN_LINES = 300;

/** Cached per request, so metadata and page share one lookup. */
const load = cache(async (owner: string, repo: string, number: string) => {
  try {
    return await loadStackFiles(owner, repo, number);
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) notFound();
    throw e;
  }
});

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { owner, repo, number } = await props.params;
  const { loaded } = await load(owner, repo, number);
  return { title: `Files changed · Stack #${loaded.stack.number} · ${owner}/${repo}` };
}

/** The whole stack's diff at once, each file labelled with the layers that changed it. */
export default async function StackFilesPage(props: Props) {
  const { owner, repo, number } = await props.params;
  const { loaded, lines, files } = await load(owner, repo, number);
  const { stack, pulls } = loaded;
  const stackHref = toStackHref(owner, repo, stack.number);

  return (
    <main className="mx-auto w-full max-w-5xl py-10">
      <header className="mb-6">
        <a href={stackHref} className="text-sm text-secondary hover:underline">
          ← {owner}/{repo} · Stack #{stack.number}
        </a>
        <h1 className="mt-1 text-2xl font-semibold">Files changed</h1>
        <p className="mt-2 text-sm leading-6 text-secondary">
          {files && <>{count(files.length, "file")} · </>}
          <LinesChanged additions={lines.additions} deletions={lines.deletions} /> across{" "}
          {count(pulls.length, "layer")}, from just before the bottom pull request to the top one ·{" "}
          <a href={`${stackHref}.diff`} className="hover:text-foreground hover:underline">
            Raw diff
          </a>
        </p>
        <Layers pulls={pulls} stackHref={stackHref} />
      </header>

      {files ? (
        <ol className="flex flex-col gap-3">
          {files.map((file) => (
            <li key={file.filename}>
              <FileDiff file={file} pulls={pulls} />
            </li>
          ))}
        </ol>
      ) : (
        <p className="rounded-md bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-900">
          GitHub can&apos;t give this stack&apos;s changes as one diff: it changes more than 300
          files, its base branch is gone, or other work landed between its merges. Each layer&apos;s
          own diff is still on GitHub, linked above.
        </p>
      )}
    </main>
  );
}

/** Which layer is which, bottom first, so the labels on each file can be read. */
function Layers({ pulls, stackHref }: { pulls: PullRequest[]; stackHref: string }) {
  return (
    <ol className="mt-4 flex flex-col gap-1 text-sm">
      {pulls.map((pr, i) => (
        <li key={pr.number} className="flex min-w-0 items-baseline gap-2">
          <LayerChip position={i + 1} pr={pr} href={`${stackHref}#${layerId(i + 1)}`} />
          <a href={`${pr.html_url}/files`} className="truncate hover:underline">
            {pr.title}
          </a>
        </li>
      ))}
    </ol>
  );
}

/** A layer's label: its position and number. A link where `href` is given. */
function LayerChip({ position, pr, href }: { position: number; pr: PullRequest; href?: string }) {
  const Tag = href ? "a" : "span";
  return (
    <Tag
      href={href}
      title={`Layer ${position}: ${pr.title}`}
      className="shrink-0 rounded-full bg-neutral-100 px-2 py-px font-mono text-xs text-secondary hover:text-foreground dark:bg-neutral-800"
    >
      {position} · #{pr.number}
    </Tag>
  );
}

function FileDiff({ file, pulls }: { file: StackFile; pulls: PullRequest[] }) {
  const patchLines = file.patch?.split("\n") ?? [];
  return (
    <details
      open={patchLines.length <= OPEN_LINES}
      className="group rounded-lg border border-neutral-200 dark:border-neutral-800"
    >
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-baseline gap-2 font-mono wrap-anywhere">
          <span aria-hidden className="inline-block text-secondary transition-transform group-open:rotate-90">
            ›
          </span>
          <span>
            {file.previous_filename && file.previous_filename !== file.filename && (
              <span className="text-secondary">{file.previous_filename} → </span>
            )}
            {file.filename}
          </span>
        </span>
        {file.status !== "modified" && <span className="text-xs text-secondary">{file.status}</span>}
        <LinesChanged additions={file.additions} deletions={file.deletions} />
        <span className="ml-auto flex flex-wrap gap-1">
          <span className="sr-only">Changed in</span>
          {file.layers.map((position) => (
            // Not links: the summary is the toggle, and the legend above links.
            <LayerChip key={position} position={position} pr={pulls[position - 1]} />
          ))}
        </span>
      </summary>
      {file.patch ? (
        <Patch lines={patchLines} />
      ) : (
        <p className="border-t border-neutral-200 px-4 py-2 text-sm text-secondary dark:border-neutral-800">
          No text diff: a binary file, or too large for GitHub to show.
        </p>
      )}
    </details>
  );
}

function Patch({ lines }: { lines: string[] }) {
  return (
    // Focusable, so that long lines can be scrolled with the keyboard.
    <pre
      tabIndex={0}
      className="overflow-x-auto border-t border-neutral-200 py-1 font-mono text-xs leading-5 dark:border-neutral-800"
    >
      <code className="block min-w-max">
        {lines.map((line, i) => (
          <span key={i} className={`block px-4 ${lineClass(line)}`}>
            {line || " "}
          </span>
        ))}
      </code>
    </pre>
  );
}

function lineClass(line: string) {
  if (line.startsWith("@@")) return "bg-sky-50 text-secondary dark:bg-sky-950/40";
  if (line.startsWith("+")) return "bg-green-50 dark:bg-green-950/40";
  if (line.startsWith("-")) return "bg-red-50 dark:bg-red-950/40";
  return "";
}
