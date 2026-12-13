import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import { errorResponse, markdownResponse } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadBranch, pullLookupToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/branch/{name}.json and .md, and at the branch URL
// itself when the request prefers text/markdown (see rewrites in
// next.config.ts): the stack the branch's pull request is in, focused on it.
export async function GET(
  _req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/branch-lookup/[format]/[...name]">,
) {
  const { owner, repo, format, name } = await ctx.params;
  if (format !== "json" && format !== "md") notFound();
  const branch = name.join("/");
  try {
    const lookup = await loadBranch(owner, repo, branch);
    return format === "json"
      ? Response.json(pullLookupToJson(owner, repo, lookup))
      : markdownResponse(pullLookupToMarkdown(owner, repo, lookup));
  } catch (e) {
    const notFound = `No pull request from branch ${branch}`;
    return errorResponse(e, format === "json" ? "json" : "text", notFound);
  }
}
