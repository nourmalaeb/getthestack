import type { NextRequest } from "next/server";
import { errorResponse } from "@/lib/api";
import { loadPull, pullLookupToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/pull/{n}.json (see rewrites in next.config.ts):
// the stack the pull request is in, or `stacked: false` if it isn't in one.
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    return Response.json(pullLookupToJson(owner, repo, await loadPull(owner, repo, number)));
  } catch (e) {
    return errorResponse(e, "json", "Pull request not found");
  }
}
