import type { NextRequest } from "next/server";
import { errorResponse, jsonResponse, freshness, stackOptions, preflight } from "@/lib/api";
import { loadPull, pullLookupToJson } from "@/lib/stack";

export { preflight as OPTIONS };

// Served at /{owner}/{repo}/pull/{n}.json (see rewrites in next.config.ts):
// the stack the pull request is in, or `stacked: false` if it isn't in one.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    // ?focus= is ignored: the pull request looked up is the focus.
    const params = req.nextUrl.searchParams;
    const options = stackOptions(params);
    const lookup = await loadPull(owner, repo, number, freshness(params));
    return jsonResponse(req, pullLookupToJson(owner, repo, lookup, options));
  } catch (e) {
    return errorResponse(e, "json", "Pull request not found");
  }
}
