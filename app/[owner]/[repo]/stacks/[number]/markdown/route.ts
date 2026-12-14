import type { NextRequest } from "next/server";
import { stackToMarkdown } from "@/lib/core/markdown";
import { errorResponse, freshness, markdownResponse, stackOptions, preflight } from "@/lib/api";
import { loadStack } from "@/lib/stack";

export { preflight as OPTIONS };

// Served at /{owner}/{repo}/stacks/{n}.md, and at the stack URL itself when
// the request prefers text/markdown (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    const params = req.nextUrl.searchParams;
    const options = stackOptions(params);
    const loaded = await loadStack(owner, repo, number, freshness(params));
    return markdownResponse(req, stackToMarkdown(loaded, options));
  } catch (e) {
    return errorResponse(e);
  }
}
