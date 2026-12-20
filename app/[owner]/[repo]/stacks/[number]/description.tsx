"use client";

/** Makes code blocks and tables focusable, so that wide ones can be scrolled with the keyboard. */
function focusScrollers(description: HTMLElement | null) {
  description?.querySelectorAll<HTMLElement>("pre, table").forEach((el) => (el.tabIndex = 0));
}

/** A pull request's description, as GitHub's HTML. */
export function Description({ html }: { html: string }) {
  return (
    <div
      ref={focusScrollers}
      className="prose prose-sm prose-neutral dark:prose-invert max-w-none wrap-break-word [&_table]:block [&_table]:overflow-x-auto [&_.task-list-item]:list-none [&_.task-list-item-checkbox]:mr-1.5"
      // Already sanitized by GitHub's markdown renderer.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
