"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { refreshStack } from "./actions";

/**
 * How old the stack's data is ("as of 40 s ago"), ticking while the page is
 * open, and a button to fetch it again.
 */
export function Freshness({
  fetchedAt,
  owner,
  repo,
  number,
}: {
  fetchedAt: string;
  owner: string;
  repo: string;
  number: string;
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(id);
  }, []);

  function refresh() {
    setError(null);
    startTransition(async () => {
      const result = await refreshStack(owner, repo, number);
      if (result.error) setError(result.error);
      router.refresh();
    });
  }

  return (
    <span className="flex items-center gap-1.5">
      <span>
        Data as of{" "}
        {/* Server and browser clocks read a moment apart. */}
        <time dateTime={fetchedAt} title={fetchedAt} suppressHydrationWarning>
          {ago(now - Date.parse(fetchedAt))}
        </time>
      </span>
      <button
        type="button"
        onClick={refresh}
        disabled={pending}
        className="rounded-md border border-neutral-200 px-2 py-0.5 text-xs text-secondary transition-colors hover:border-neutral-400 hover:text-foreground disabled:opacity-60 dark:border-neutral-800 dark:text-secondary dark:hover:border-neutral-600"
      >
        <span aria-live="polite">{pending ? "Refreshing…" : (error ?? "Refresh")}</span>
      </button>
    </span>
  );
}

function ago(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 10) return "just now";
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}
