"use client";

import { usePathname } from "next/navigation";

function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// not-found.tsx gets no props, so read what was asked for from the URL.
export function AttemptedTarget() {
  return (
    <p className="mt-6 text-sm text-secondary">
      You asked for <code className="font-mono">{decode(usePathname())}</code>.
    </p>
  );
}
