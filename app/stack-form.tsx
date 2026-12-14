export function StackForm({
  defaultValue,
  error = false,
  autoFocus = false,
  className,
}: {
  defaultValue?: string;
  /** Show that the last thing entered couldn't be read. */
  error?: boolean;
  /** Only where the input is the page's point: elsewhere it opens phone
   * keyboards over the page and skips screen readers past the heading. */
  autoFocus?: boolean;
  className?: string;
}) {
  return (
    <>
      <form action="/go" className={`${className ?? "mt-8"} flex gap-2`}>
        <input
          name="q"
          required
          autoFocus={autoFocus}
          placeholder="https://github.com/owner/repo/pull/123"
          defaultValue={defaultValue}
          className="min-w-0 flex-1 rounded-md border border-neutral-300 bg-transparent px-3 py-2 font-mono text-sm outline-none focus:border-neutral-500 dark:border-neutral-700"
        />
        <button className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background">
          Go
        </button>
      </form>
      {error && (
        <p className="mt-2 text-sm text-red-600 dark:text-red-400">
          Couldn&apos;t read that. Try a PR URL, a stack URL, <code>owner/repo#123</code>, or{" "}
          <code>owner/repo</code> for all its stacks.
        </p>
      )}
    </>
  );
}
