/** Pieces shared by the stack page and its files page. */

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
