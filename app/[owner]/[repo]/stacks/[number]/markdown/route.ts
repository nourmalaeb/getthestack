import type { NextRequest } from "next/server";
import { dataRoute } from "@/lib/api";
import { stackToMarkdown } from "@/lib/core/markdown";
import { loadStack } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks/{n}.md, and at the stack URL itself when
// the request prefers text/markdown (see rewrites in next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/[number]/markdown">,
) {
  const { owner, repo, number } = await ctx.params;
  return dataRoute(req, (fresh) => loadStack(owner, repo, number, fresh), { md: stackToMarkdown });
}
