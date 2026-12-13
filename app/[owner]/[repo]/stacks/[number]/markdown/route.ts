import type { NextRequest } from "next/server";
import { stackToMarkdown } from "@/lib/core/markdown";
import { errorResponse, markdownResponse } from "@/lib/api";
import { loadStack } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.md, and at the stack URL itself when
// the request prefers text/markdown (see rewrites in next.config.ts).
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  try {
    return markdownResponse(stackToMarkdown(await loadStack(owner, repo, number)));
  } catch (e) {
    return errorResponse(e);
  }
}
