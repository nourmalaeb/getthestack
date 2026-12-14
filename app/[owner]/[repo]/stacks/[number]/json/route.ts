import type { NextRequest } from "next/server";
import { errorResponse, jsonResponse, freshness, stackOptions, preflight } from "@/lib/api";
import { loadStack, stackToJson } from "@/lib/stack";

export { preflight as OPTIONS };

// Served at /{owner}/{repo}/stacks/{n}.json (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/json">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    const params = req.nextUrl.searchParams;
    const options = stackOptions(params);
    const loaded = await loadStack(owner, repo, number, freshness(params));
    return jsonResponse(req, stackToJson(loaded, options));
  } catch (e) {
    return errorResponse(e, "json");
  }
}
