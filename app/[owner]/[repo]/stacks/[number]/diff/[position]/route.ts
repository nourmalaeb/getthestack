import type { NextRequest } from "next/server";
import { diffRoute } from "@/lib/api";
import { loadLayerDiff } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}/{position}.diff (see rewrites in
// next.config.ts). Position 1 is the bottom layer.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/diff/[position]">,
) {
  const { owner, repo, number, position } = await ctx.params;
  return diffRoute(
    req,
    (fresh) => loadLayerDiff(owner, repo, number, position, fresh),
    "Stack or layer not found",
  );
}
