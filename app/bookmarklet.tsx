"use client";

/**
 * A link to drag to the bookmarks bar. Clicked on a GitHub pull request,
 * stack or branch page, it opens that page here (through /go, which reads
 * the URL the same way as the paste box).
 */
export function Bookmarklet() {
  return (
    <a
      ref={setHref}
      // Only useful once it's a bookmark: clicking it here would go nowhere.
      onClick={(e) => e.preventDefault()}
      title="Drag to your bookmarks bar"
      className="cursor-grab rounded-md border border-neutral-300 px-2 py-0.5 font-medium text-foreground active:cursor-grabbing dark:border-neutral-700"
    >
      Get the stack
    </a>
  );
}

// React refuses javascript: URLs in href, so set it on the element once it's
// in the browser. The origin is wherever this page is served from, so
// previews work too.
function setHref(a: HTMLAnchorElement | null) {
  const go = JSON.stringify(`${location.origin}/go?q=`);
  a?.setAttribute("href", `javascript:location.href=${go}+encodeURIComponent(location.href)`);
}
