import { notFound } from "next/navigation";
import type { NextRequest } from "next/server";
import { dataRoute } from "@/lib/api";
import { pullLookupToMarkdown } from "@/lib/core/markdown";
import { loadBranch, pullLookupToJson } from "@/lib/stack";

// Served at /{owner}/{repo}/branch/{name}.json and .md, and at the branch URL
// itself when the request prefers text/markdown (see rewrites in
// next.config.ts): the stack the branch's pull request is in, focused on it.
// ?focus= is ignored: the pull request looked up is the focus.
export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/[owner]/[repo]/branch-lookup/[format]/[...name]">,
) {
  const { owner, repo, format, name } = await ctx.params;
  if (format !== "json" && format !== "md") notFound();
  const branch = name.join("/");
  return dataRoute(
    req,
    (fresh) => loadBranch(owner, repo, branch, fresh),
    format === "json"
      ? { json: (lookup, options) => pullLookupToJson(owner, repo, lookup, options) }
      : { md: (lookup, options) => pullLookupToMarkdown(owner, repo, lookup, options) },
    `No pull request from branch ${branch}`,
  );
}
