import type { NextRequest } from "next/server";
import { dataRoute } from "@/lib/api";
import { loadStack, stackToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.json (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  return dataRoute(req, (fresh) => loadStack(owner, repo, number, fresh), { json: stackToJson });
}
