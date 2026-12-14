import "server-only";
import type { NextRequest } from "next/server";
import { BODIES, type Bodies } from "@/lib/core/description";
import {
  isStackState,
  STACK_STATES,
  type StackList,
  type StackOptions,
  type StackState,
} from "@/lib/core/stack";
import { isValidOwner } from "@/lib/github";
import type { Freshness, ListFilter } from "@/lib/stack";
import { DiffTooLarge, GitHubError, InvalidOption, StackPullMissing } from "@/lib/core/types";

/** Stable, machine-readable reasons a data route failed. */
type ErrorCode =
  | "not_found"
  | "invalid_parameter"
  | "rate_limited"
  | "too_large"
  | "upstream_error";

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
  if (e instanceof DiffTooLarge) return { status: 422, code: "too_large", message: e.message };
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
function errorResponse(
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

/** A yes/no parameter: ?name=1 (or bare ?name, or true), or 0 or false. */
function flag(params: URLSearchParams, name: string) {
  const value = params.get(name);
  if (value === null || value === "0" || value === "false") return false;
  if (value === "" || value === "1" || value === "true") return true;
  throw new InvalidOption(name, `${name} must be 1 or 0`);
}

/**
 * The data routes' query parameters: ?focus=, ?bodies=, ?threads= and
 * ?fields= (JSON only). Throws InvalidOption for a bad one.
 */
function stackOptions(params: URLSearchParams): StackOptions {
  return {
    focus: positiveInteger(params, "focus"),
    bodies: bodies(params),
    fields: list(params, "fields"),
    threads: flag(params, "threads"),
  };
}

/** ?fresh=1: skip the cache, if the data is old enough (see lib/stack.ts). */
function freshness(params: URLSearchParams) {
  return { fresh: flag(params, "fresh") };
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

function jsonResponse(req: Request, data: unknown) {
  return dataResponse(req, JSON.stringify(data), "application/json");
}

function markdownResponse(req: Request, markdown: string) {
  return dataResponse(req, markdown, "text/markdown; charset=utf-8");
}

/** How a data route renders what it loaded: as JSON, or as Markdown. */
type Render<T, O = StackOptions> =
  | { json: (data: T, options: O) => unknown }
  | { md: (data: T, options: O) => string };

/**
 * A data route's whole response: reads the query parameters with `parse`,
 * loads, and renders, or answers with the error. `notFound` names what a 404
 * couldn't find. CORS headers come from next.config.ts.
 */
async function respond<T, O>(
  req: NextRequest,
  parse: (params: URLSearchParams) => O,
  load: (options: O, freshness: Freshness) => Promise<T>,
  render: Render<T, O>,
  notFound?: string,
) {
  try {
    const params = req.nextUrl.searchParams;
    const options = parse(params);
    const data = await load(options, freshness(params));
    return "json" in render
      ? jsonResponse(req, render.json(data, options))
      : markdownResponse(req, render.md(data, options));
  } catch (e) {
    return errorResponse(e, "json" in render ? "json" : "text", notFound);
  }
}

/** A stack or pull request's data route: ?focus=, ?bodies=, ?threads=, ?fields=. */
export function dataRoute<T>(
  req: NextRequest,
  load: (freshness: Freshness) => Promise<T>,
  render: Render<T>,
  notFound?: string,
) {
  return respond(req, stackOptions, (_, fresh) => load(fresh), render, notFound);
}

/**
 * A diff route's whole response: plain text, with the same ETag, 304 and
 * errors as the other data routes. Only ?fresh= applies.
 */
export async function diffRoute(
  req: NextRequest,
  load: (freshness: Freshness) => Promise<string>,
  notFound: string,
) {
  try {
    const diff = await load(freshness(req.nextUrl.searchParams));
    // text/plain, not text/x-diff, so a browser shows it rather than saving it.
    return await dataResponse(req, diff, "text/plain; charset=utf-8");
  } catch (e) {
    return errorResponse(e, "text", notFound);
  }
}

/**
 * The stack list's ?state= and ?author= (a login, with or without its @).
 * Throws InvalidOption for a bad one, unless `lenient`, when it's ignored.
 */
export function listFilter(
  params: URLSearchParams,
  { defaultState = "all", lenient = false }: { defaultState?: StackState; lenient?: boolean } = {},
): ListFilter {
  const state = params.get("state") || defaultState;
  const author = params.get("author")?.trim().replace(/^@/, "") || undefined;
  const badState = !isStackState(state);
  const badAuthor = author !== undefined && !isValidOwner(author);
  if (!lenient && badState) {
    throw new InvalidOption("state", `state must be one of ${STACK_STATES.join(", ")}`);
  }
  if (!lenient && badAuthor) {
    throw new InvalidOption("author", `author must be a GitHub login, not ${JSON.stringify(author)}`);
  }
  return { state: badState ? defaultState : state, author: badAuthor ? undefined : author };
}

/** The stack list's data route. */
export function listRoute(
  req: NextRequest,
  load: (filter: ListFilter, freshness: Freshness) => Promise<StackList>,
  render: Render<StackList, ListFilter>,
) {
  return respond(req, listFilter, load, render, "Repository not found");
}
