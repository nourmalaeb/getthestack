import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import { errorResponse, jsonResponse, freshness, markdownResponse, stackOptions, preflight } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadBranch, pullLookupToJson } from "@/lib/stack";

export { preflight as OPTIONS };

// Served at /{owner}/{repo}/branch/{name}.json and .md, and at the branch URL
// itself when the request prefers text/markdown (see rewrites in
// next.config.ts): the stack the branch's pull request is in, focused on it.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/branch-lookup/[format]/[...name]">,
) {
  const { owner, repo, format, name } = await ctx.params;
  if (format !== "json" && format !== "md") notFound();
  const branch = name.join("/");
  try {
    // ?focus= is ignored: the pull request looked up is the focus.
    const params = req.nextUrl.searchParams;
    const options = stackOptions(params);
    const lookup = await loadBranch(owner, repo, branch, freshness(params));
    return format === "json"
      ? jsonResponse(req, pullLookupToJson(owner, repo, lookup, options))
      : markdownResponse(req, pullLookupToMarkdown(owner, repo, lookup, options));
  } catch (e) {
    const notFound = `No pull request from branch ${branch}`;
    return errorResponse(e, format === "json" ? "json" : "text", notFound);
  }
}
