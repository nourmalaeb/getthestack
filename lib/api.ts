import "server-only";
import { BODIES, type Bodies } from "@/lib/core/description";
import type { StackOptions } from "@/lib/core/stack";
import { GitHubError, InvalidOption, StackPullMissing } from "@/lib/core/types";

/** Stable, machine-readable reasons a data route failed. */
type ErrorCode = "not_found" | "invalid_parameter" | "rate_limited" | "upstream_error";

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
  if (e instanceof InvalidOption) return { status: 400, code: "invalid_parameter", message: e.message };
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
  const headers: Record<string, string> = { ...CORS };
  if (retryAfter) headers["Retry-After"] = String(retryAfter);

  return format === "json"
    ? Response.json({ error: message, code, retry_after: retryAfter }, { status, headers })
    : new Response(`${message}\n`, { status, headers });
}

/** A positive whole number, e.g. a pull request number. */
function positiveInteger(params: URLSearchParams, name: string) {
  const value = params.get(name);
  if (value === null) return undefined;
  const n = Number(value);
  if (!/^\d+$/.test(value) || n <= 0) {
    throw new InvalidOption(name, `${name} must be a pull request number, not ${JSON.stringify(value)}`);
  }
  return n;
}

function bodies(params: URLSearchParams) {
  const value = params.get("bodies");
  if (value === null) return undefined;
  if (!(BODIES as readonly string[]).includes(value)) {
    throw new InvalidOption("bodies", `bodies must be one of ${BODIES.join(", ")}`);
  }
  return value as Bodies;
}

/** A comma-separated list, e.g. ?fields=number,status. Checked when used. */
function list(params: URLSearchParams, name: string) {
  const value = params.get(name);
  if (value === null) return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The data routes' query parameters: ?focus=, ?bodies= and ?fields= (JSON
 * only). Throws InvalidOption for a bad one.
 */
export function stackOptions(params: URLSearchParams): StackOptions {
  return {
    focus: positiveInteger(params, "focus"),
    bodies: bodies(params),
    fields: list(params, "fields"),
  };
}

/** ?fresh=1: skip the cache, if the data is old enough (see lib/stack.ts). */
export function freshness(params: URLSearchParams) {
  const value = params.get("fresh");
  if (value === null || value === "0" || value === "false") return { fresh: false };
  if (value === "" || value === "1" || value === "true") return { fresh: true };
  throw new InvalidOption("fresh", "fresh must be 1 or 0");
}

/**
 * Headers on every data route response, errors included: any site may fetch
 * them (the data is public), and read the headers clients need.
 */
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "ETag, Retry-After",
};

/**
 * Answers a browser's CORS preflight. Sending If-None-Match from another
 * site makes the browser ask first, and without this it would be refused.
 */
export function preflight() {
  return new Response(null, {
    status: 204,
    headers: {
      ...CORS,
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "If-None-Match, Accept",
      "Access-Control-Max-Age": "86400",
    },
  });
}

/** A strong ETag: the body's SHA-256, so identical bodies match. */
async function etag(body: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return `"${Buffer.from(digest).toString("base64url").slice(0, 27)}"`;
}

/** Whether If-None-Match names `tag`. Weak tags match too, as RFC 9110 says. */
function matches(ifNoneMatch: string | null, tag: string) {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((t) => t.trim().replace(/^W\//, ""))
    .some((t) => t === "*" || t === tag);
}

/**
 * A data route's body, with an ETag and a 304 Not Modified when the client
 * already has it. Vary: Accept because some of these URLs serve HTML unless
 * the request asks for Markdown (see rewrites in next.config.ts).
 *
 * The body includes when the data was fetched, so it changes whenever the
 * cache refetches from GitHub (about once a minute while it's being read),
 * even if nothing else did.
 */
async function dataResponse(req: Request, body: string, contentType: string) {
  const tag = await etag(body);
  const headers = {
    ...CORS,
    "Content-Type": contentType,
    ETag: tag,
    // Cache, but check back every time: a 304 is cheap.
    "Cache-Control": "no-cache",
    Vary: "Accept",
  };
  if (matches(req.headers.get("if-none-match"), tag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(body, { headers });
}

export function jsonResponse(req: Request, data: unknown) {
  return dataResponse(req, JSON.stringify(data), "application/json");
}

export function markdownResponse(req: Request, markdown: string) {
  return dataResponse(req, markdown, "text/markdown; charset=utf-8");
}
