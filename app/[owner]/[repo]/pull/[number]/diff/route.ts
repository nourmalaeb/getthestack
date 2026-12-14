import type { NextRequest } from "next/server";
import { diffRoute } from "@/lib/api";
import { loadPullDiff } from "@/lib/stack";

// Served at /{owner}/{repo}/pull/{n}.diff (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/diff">,
) {
  const { owner, repo, number } = await ctx.params;
  return diffRoute(
    req,
    () => loadPullDiff(owner, repo, number),
    "Pull request not found",
  );
}
