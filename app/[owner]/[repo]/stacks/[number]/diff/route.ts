import type { NextRequest } from "next/server";
import { diffRoute } from "@/lib/api";
import { loadStackDiff } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.diff (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/diff">,
) {
  const { owner, repo, number } = await ctx.params;
  return diffRoute(req, (fresh) => loadStackDiff(owner, repo, number, fresh), "Stack not found");
}
