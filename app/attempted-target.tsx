"use client";

import { useSyncExternalStore } from "react";

function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// Back and forward between unmatched URLs can keep this mounted.
function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}

// not-found.tsx gets no props, so read what was asked for from the URL. Only
// in the browser: unmatched URLs are served a prerendered page, where the
// server's path is "/_not-found".
export function AttemptedTarget() {
  const pathname = useSyncExternalStore(
    subscribe,
    () => window.location.pathname,
    () => null,
  );
  return (
    <p className="mt-6 min-h-5 text-sm text-secondary">
      {pathname && (
        <>
          You asked for <code className="font-mono">{decode(pathname)}</code>.
        </>
      )}
    </p>
  );
}
