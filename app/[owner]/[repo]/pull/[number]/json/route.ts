import type { NextRequest } from "next/server";
import { dataRoute } from "@/lib/api";
import { loadPull, pullLookupToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/pull/{n}.json (see rewrites in next.config.ts).
// ?focus= is ignored: the pull request looked up is the focus.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  return dataRoute(
    req,
    (fresh) => loadPull(owner, repo, number, fresh),
    { json: (lookup, options) => pullLookupToJson(owner, repo, lookup, options) },
    "Pull request not found",
  );
}
