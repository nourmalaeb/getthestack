import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { vi } from "vitest";
import { API } from "@/lib/github-token";
import nextConfig from "../next.config";
import { answer, bodyText, type Overrides } from "./github";

/*
 * The site's data routes without a server: a request goes through the
 * redirects, rewrites and headers in next.config.ts, then to the route
 * handler whose folder matches, with GitHub's answers from the fixtures.
 */

const ORIGIN = "https://getthestack.test";

type Handler = (req: NextRequest, ctx: { params: Promise<object> }) => Promise<Response> | Response;

const modules = import.meta.glob("../app/**/route.ts") as Record<string, () => Promise<{ GET: Handler }>>;

/**
 * Each route.ts under app/, with a pattern for the paths it serves. Sorted
 * backwards, which puts a fixed folder before a [param] beside it, as Next does.
 */
const routes = Object.entries(modules)
  .sort(([a], [b]) => (a < b ? 1 : -1))
  .map(([file, load]) => {
    const names: string[] = [];
    const pattern = file
      .replace(/^\.\.\/app|\/route\.ts$/g, "")
      .replace(/\[(\.\.\.)?(\w+)\]/g, (_, rest, name) => {
        names.push(rest ? `...${name}` : name);
        return rest ? "(.+)" : "([^/]+)";
      });
    return { pattern: new RegExp(`^${pattern}$`), names, load };
  });

/** Answers fetch from the fixtures. `date` is when GitHub says it answered. */
export function stubGitHub({ overrides, date = new Date() }: { overrides?: Overrides; date?: Date } = {}) {
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const { origin, pathname, search } = new URL(String(input));
    if (origin !== new URL(API).origin) throw new Error(`Unexpected request to ${origin}`);
    const accept = new Headers(init?.headers).get("accept") ?? "";
    const query = init?.body ? JSON.parse(String(init.body)).query : "";
    const found = answer(pathname + search, { accept, query, overrides });
    return new Response(bodyText(found), {
      status: found.status,
      headers: { date: date.toUTCString(), ...found.headers },
    });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

/** The site's response to a GET. Throws if no route handler serves it (a page, say). */
export async function get(path: string, headers: Record<string, string> = {}) {
  const url = new URL(path, ORIGIN);
  const routed = await unstable_getResponseFromNextConfig({ url: url.href, nextConfig, headers });
  if (routed.headers.has("location")) return routed;
  const target = new URL(routed.headers.get("x-middleware-rewrite") ?? url);
  for (const { pattern, names, load } of routes) {
    const match = target.pathname.match(pattern);
    if (!match) continue;
    const params = Object.fromEntries(
      names.map((name, i) => {
        const value = match[i + 1];
        return name.startsWith("...")
          ? [name.slice(3), value.split("/").map(decodeURIComponent)]
          : [name, decodeURIComponent(value)];
      }),
    );
    const { GET } = await load();
    // Next gives a handler the URL as it was asked for, not the rewritten one.
    const res = await run(() => GET(new NextRequest(url, { headers }), { params: Promise.resolve(params) }));
    routed.headers.forEach((value, name) => {
      if (!name.startsWith("x-middleware-") && !res.headers.has(name)) res.headers.set(name, value);
    });
    return res;
  }
  throw new Error(`No route handler for ${target.pathname}`);
}

/** Runs a handler, turning Next's redirect() into the response it becomes. */
async function run(handler: () => Promise<Response> | Response) {
  try {
    return await handler();
  } catch (e) {
    const [kind, , location, status] = String((e as { digest?: string }).digest).split(";");
    if (kind !== "NEXT_REDIRECT") throw e;
    return new Response(null, { status: Number(status), headers: { location } });
  }
}

/** Where a redirect goes, as a path on the site. */
export function location(res: Response) {
  const url = new URL(res.headers.get("location") ?? "", ORIGIN);
  return url.pathname + url.search;
}
