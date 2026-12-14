import type { NextRequest } from "next/server";
import { errorResponse, markdownResponse } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadPull } from "@/lib/stack";

// Served at /{owner}/{repo}/pull/{n}.md, and at the pull request URL itself
// when the request prefers text/markdown (see rewrites in next.config.ts).
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/pull/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    return markdownResponse(pullLookupToMarkdown(owner, repo, await loadPull(owner, repo, number)));
  } catch (e) {
    return errorResponse(e, "text", "Pull request not found");
  }
}
