import type { NextRequest } from "next/server";
import { listRoute } from "@/lib/api";
import { stackListToMarkdown } from "@/lib/core/markdown";
import { loadStacks, stackListToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/stacks.json and .md (see rewrites in
// next.config.ts).
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/stacks/list/[format]">,
) {
  const { owner, repo, format } = await ctx.params;
  if (format !== "json" && format !== "md") return new Response("Not found\n", { status: 404 });
  return listRoute(
    req,
    (filter, fresh) => loadStacks(owner, repo, filter, fresh),
    format === "json" ? { json: stackListToJson } : { md: stackListToMarkdown },
  );
}
