"use server";

import { refresh } from "next/cache";
import { GitHubError } from "@/lib/github";
import { loadStack } from "@/lib/stack";

/**
 * Fetches the stack from GitHub again, skipping the cache, if the cached copy
 * is old enough (see lib/stack.ts), and sends the re-rendered page back with
 * the result. Returns an error message if GitHub fails.
 */
export async function refreshStack(owner: string, repo: string, number: string) {
  try {
    // Expiring the pull requests' tags expires their merge state too, which
    // the re-render then fetches.
    await loadStack(owner, repo, number, { fresh: true, readiness: false });
    refresh();
    return { error: null };
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    return {
      error: e.retryAfter ? `Rate limited, try in ${e.retryAfter} s` : "Couldn't refresh",
    };
  }
}
