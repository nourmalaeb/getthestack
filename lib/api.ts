import "server-only";
import { GitHubError, StackPullMissing } from "@/lib/core/types";

/** Stable, machine-readable reasons a data route failed. */
type ErrorCode = "not_found" | "rate_limited" | "upstream_error";

/** What to send for a failure of one of the data routes. */
type ApiError = {
  status: number;
  code: ErrorCode;
  message: string;
  /** Seconds until it's worth trying again. */
  retryAfter?: number;
};

/**
 * What to send for `e`. A 404 from GitHub becomes `notFound`, which names
 * what the route was looking for. Anything that isn't a GitHub failure is a
 * bug, so it's rethrown.
 */
function toApiError(e: unknown, notFound: string): ApiError {
  if (!(e instanceof GitHubError)) throw e;
  if (e instanceof StackPullMissing) return { status: 404, code: "not_found", message: e.message };
  if (e.status === 404) return { status: 404, code: "not_found", message: notFound };
  if (e.retryAfter) {
    return {
      status: 503,
      code: "rate_limited",
      message: `GitHub API rate limit exceeded. Try again in ${e.retryAfter} seconds.`,
      retryAfter: e.retryAfter,
    };
  }
  return { status: 502, code: "upstream_error", message: e.message };
}

/**
 * Error response for the data routes, as plain text or as JSON
 * ({ error, code, retry_after? }) to match the route's content type.
 */
export function errorResponse(
  e: unknown,
  format: "text" | "json" = "text",
  notFound = "Stack not found",
) {
  const { status, code, message, retryAfter } = toApiError(e, notFound);
  const headers: Record<string, string> = {};
  if (retryAfter) headers["Retry-After"] = String(retryAfter);

  return format === "json"
    ? Response.json({ error: message, code, retry_after: retryAfter }, { status, headers })
    : new Response(`${message}\n`, { status, headers });
}

/**
 * Markdown for the data routes. Vary: Accept because the same URL serves HTML
 * when the request doesn't ask for Markdown (see rewrites in next.config.ts).
 */
export function markdownResponse(markdown: string) {
  return new Response(markdown, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", Vary: "Accept" },
  });
}
