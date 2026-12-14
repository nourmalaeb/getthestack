import type { NextRequest } from "next/server";
import { errorResponse } from "@/lib/api";
import { loadStack, stackToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.json (see rewrites in next.config.ts).
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    return Response.json(stackToJson(await loadStack(owner, repo, number)));
  } catch (e) {
    return errorResponse(e, "json");
  }
}
