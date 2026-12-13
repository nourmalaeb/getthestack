"use client";

import { useEffect, useRef } from "react";

/**
 * A link to drag to the bookmarks bar. Clicked on a GitHub pull request or
 * stack page, it opens that page here (through /go, which reads
 * the URL the same way as the paste box).
 */
export function Bookmarklet() {
  const ref = useRef<HTMLAnchorElement>(null);

  // React refuses javascript: URLs in href, so set it on the element. The
  // origin is wherever this page is served from, so previews work too.
  useEffect(() => {
    const go = JSON.stringify(`${location.origin}/go?q=`);
    ref.current?.setAttribute(
      "href",
      `javascript:location.href=${go}+encodeURIComponent(location.href)`,
    );
  }, []);

  return (
    <a
      ref={ref}
      // Only useful once it's a bookmark: clicking it here would go nowhere.
      onClick={(e) => e.preventDefault()}
      title="Drag to your bookmarks bar"
      className="cursor-grab rounded-md border border-neutral-300 px-2 py-0.5 font-medium text-foreground active:cursor-grabbing dark:border-neutral-700"
    >
      Get the stack
    </a>
  );
}
