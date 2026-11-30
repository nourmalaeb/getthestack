"use client";

import { useSyncExternalStore } from "react";

function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const noop = () => () => {};

// not-found.tsx gets no props, so read what was asked for from the URL. Only
// in the browser: unmatched URLs are served a prerendered page, where the
// server's path is "/_not-found".
export function AttemptedTarget() {
  const pathname = useSyncExternalStore(
    noop,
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
