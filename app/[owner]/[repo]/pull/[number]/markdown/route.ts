import type { NextRequest } from "next/server";
import { dataRoute } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadPull } from "@/lib/stack";

// Served at /{owner}/{repo}/pull/{n}.md, and at the pull request URL itself
// when the request prefers text/markdown (see rewrites in next.config.ts).
// ?focus= is ignored: the pull request looked up is the focus.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  return dataRoute(
    req,
    (fresh) => loadPull(owner, repo, number, fresh),
    { md: (lookup, options) => pullLookupToMarkdown(owner, repo, lookup, options) },
    "Pull request not found",
  );
}
