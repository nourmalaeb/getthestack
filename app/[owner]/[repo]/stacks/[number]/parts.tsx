import type { Stack, StackPullRef } from "@/lib/core/types";
import { pullStatus, stackStatus } from "@/lib/core/stack";

/** Pieces shared by the stack page, its files page and the stack list. */

/** A repo's path on this site, e.g. /vercel/next.js. */
export function repoHref(owner: string, repo: string) {
  return `/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/** A stack's page. */
export function stackHref(owner: string, repo: string, number: number) {
  return `${repoHref(owner, repo)}/stacks/${number}`;
}

export function LinesChanged({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="font-mono whitespace-nowrap">
      {/* Like GitHub, a side with nothing in it is left out. */}
      {(additions > 0 || deletions === 0) && (
        <span className="text-green-700 dark:text-green-400">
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

/** The anchor for a layer, by position (1 is the bottom), e.g. layer-2. */
export function layerId(position: number) {
  return `layer-${position}`;
}

export function StackBadge({ stack }: { stack: Stack }) {
  const status = stackStatus(stack);
  if (status === "open") return <span className="text-green-700 dark:text-green-400">Open</span>;
  if (status === "merged") return <span className="text-purple-600 dark:text-purple-400">Merged</span>;
  return <span className="text-secondary">Closed</span>;
}

const SEGMENT = {
  merged: "bg-purple-500 dark:bg-purple-400",
  open: "bg-green-500 dark:bg-green-400",
  draft: "bg-neutral-200 dark:bg-neutral-800",
  closed: "border border-red-500 dark:border-red-400",
};

/**
 * One segment per layer, bottom first, filled in as they merge. 10px a layer
 * up to 8rem, then the segments narrow to share it, but no narrower than 4px:
 * past that the bar grows, and wraps if it's wider than the line. Merged
 * layers are purple and open ones green, closed ones a red outline (they
 * never landed) and drafts grey.
 */
export function MergeProgress({
  pulls,
}: {
  pulls: StackPullRef[];
}) {
  return (
    <span
      aria-hidden
      className="inline-flex max-w-full translate-y-[-1px] flex-wrap gap-px align-middle"
      style={{ width: `max(min(${pulls.length * 11 - 1}px, 8rem), ${pulls.length * 5 - 1}px)` }}
    >
      {pulls.map((pr) => (
        <span
          key={pr.number}
          className={`h-1 max-w-2.5 min-w-1 flex-1 rounded-full ${SEGMENT[pullStatus(pr)]}`}
        />
      ))}
    </span>
  );
}

/**
 * A pull request title, with short code-like words (?threads=1, a/b.ts) kept
 * on one line: browsers may otherwise break right after a ? or a /.
 */
export function Title({ text }: { text: string }) {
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
