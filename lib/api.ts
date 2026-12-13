import "server-only";
import { GitHubError, StackPullMissing } from "@/lib/core/types";

/** Stable, machine-readable reasons a data route failed. */
export type ErrorCode = "not_found" | "rate_limited" | "upstream_error";

/** A failure of one of the data routes, with the status and code to send. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: ErrorCode,
    message: string,
    /** Seconds until it's worth trying again. */
    public retryAfter?: number,
  ) {
    super(message);
  }
}

/**
 * The ApiError for `e`. A 404 from GitHub becomes `notFound`, which names
 * what the route was looking for. Anything that isn't a GitHub failure is a
 * bug, so it's rethrown.
 */
function toApiError(e: unknown, notFound: string) {
  if (e instanceof ApiError) return e;
  if (!(e instanceof GitHubError)) throw e;
  if (e instanceof StackPullMissing) {
    return new ApiError(404, "not_found", `Pull request #${e.pull} in the stack not found`);
  }
  if (e.status === 404) return new ApiError(404, "not_found", notFound);
  if (e.retryAfter) {
    return new ApiError(
      503,
      "rate_limited",
      `GitHub API rate limit exceeded. Try again in ${e.retryAfter} seconds.`,
      e.retryAfter,
    );
  }
  return new ApiError(502, "upstream_error", e.message);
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
