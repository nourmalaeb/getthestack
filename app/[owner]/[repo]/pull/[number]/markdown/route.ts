import type { NextRequest } from "next/server";
import { errorResponse, freshness, markdownResponse, stackOptions, preflight } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadPull } from "@/lib/stack";

export { preflight as OPTIONS };

// Served at /{owner}/{repo}/pull/{n}.md, and at the pull request URL itself
// when the request prefers text/markdown (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    // ?focus= is ignored: the pull request looked up is the focus.
    const params = req.nextUrl.searchParams;
    const options = stackOptions(params);
    const lookup = await loadPull(owner, repo, number, freshness(params));
    return markdownResponse(req, pullLookupToMarkdown(owner, repo, lookup, options));
  } catch (e) {
    return errorResponse(e, "text", "Pull request not found");
  }
}
