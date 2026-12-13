import type { NextRequest } from "next/server";
import { errorResponse, stackOptions } from "@/lib/api";
import { loadStack, stackToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.json (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    const options = stackOptions(req.nextUrl.searchParams);
    return Response.json(stackToJson(await loadStack(owner, repo, number), options));
  } catch (e) {
    return errorResponse(e, "json");
  }
}
