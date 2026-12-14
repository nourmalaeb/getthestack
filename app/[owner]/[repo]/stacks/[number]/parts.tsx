import type { PullRequest, Stack } from "@/lib/core/types";
import { stackStatus } from "@/lib/stack";

/** Pieces shared by the stack page, its files page and the stack list. */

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

/**
 * One segment per layer, bottom first, filled in as they merge. 13px a layer
 * up to 8rem, then the segments narrow to share it, so a tall stack fits.
 */
export function MergeProgress({ pulls }: { pulls: Pick<PullRequest, "number" | "merged_at">[] }) {
  return (
    <span
      aria-hidden
      className="inline-flex max-w-32 translate-y-[-1px] gap-px align-middle"
      style={{ width: pulls.length * 13 }}
    >
      {pulls.map((pr) => (
        <span
          key={pr.number}
          className={`h-1.5 min-w-0 flex-1 rounded-full ${
            pr.merged_at ? "bg-purple-500 dark:bg-purple-400" : "bg-neutral-200 dark:bg-neutral-800"
          }`}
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
