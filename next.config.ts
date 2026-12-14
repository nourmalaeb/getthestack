import type { NextConfig } from "next";

const STACK = "/:owner/:repo/stacks/:number(\\d+)";
const PULL = "/:owner/:repo/pull/:number(\\d+)";
// A branch name can have slashes in it, so it's the rest of the path.
const BRANCH = "/:owner/:repo/branch/:name+";
const WANTS_MARKDOWN = [{ type: "header" as const, key: "accept", value: ".*text/markdown.*" }];

// The data URLs: any site may fetch them (the data is public), send
// If-None-Match, and read the headers clients need. Next answers the
// browser's OPTIONS preflight itself, with these on it.
const CORS = [
  { key: "Access-Control-Allow-Origin", value: "*" },
  { key: "Access-Control-Allow-Methods", value: "GET, HEAD, OPTIONS" },
  { key: "Access-Control-Allow-Headers", value: "If-None-Match, Accept" },
  { key: "Access-Control-Expose-Headers", value: "ETag, Retry-After" },
  { key: "Access-Control-Max-Age", value: "86400" },
];

const nextConfig: NextConfig = {
  // Mirrors github.com/{owner}/{repo}/stack/{n}: swap the domain on a GitHub
  // stack link and land on the stack here.
  async redirects() {
    return [
      {
        source: "/:owner/:repo/stack/:number(\\d+)",
        destination: "/:owner/:repo/stacks/:number",
        permanent: false,
      },
      {
        source: "/:owner/:repo/stack/:number(\\d+)\\.:format(md|json|diff)",
        destination: "/:owner/:repo/stacks/:number.:format",
        permanent: false,
      },
      // Mirrors github.com/{owner}/{repo}/tree/{branch}. The whole rest of
      // the path is taken as the branch name.
      {
        source: "/:owner/:repo/tree/:name+",
        destination: "/:owner/:repo/branch/:name+",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      // A repo's stacks.
      {
        source: "/:owner/:repo/stacks\\.:format(json|md)",
        destination: "/:owner/:repo/stacks/list/:format",
      },
      {
        source: `${STACK}\\.md`,
        destination: "/:owner/:repo/stacks/:number/markdown",
      },
      {
        source: `${STACK}\\.json`,
        destination: "/:owner/:repo/stacks/:number/json",
      },
      // Diffs: the whole stack's, and one layer's own (1 is the bottom).
      {
        source: `${STACK}\\.diff`,
        destination: "/:owner/:repo/stacks/:number/diff",
      },
      {
        source: `${STACK}/:position(\\d+)\\.diff`,
        destination: "/:owner/:repo/stacks/:number/diff/:position",
      },
      // Content negotiation: agents that ask for Markdown get it at the
      // same URL a person would share.
      {
        source: STACK,
        has: WANTS_MARKDOWN,
        destination: "/:owner/:repo/stacks/:number/markdown",
      },
      // The same for a pull request: its stack, or a note that it isn't in one.
      {
        source: `${PULL}\\.md`,
        destination: "/:owner/:repo/pull/:number/markdown",
      },
      {
        source: `${PULL}\\.json`,
        destination: "/:owner/:repo/pull/:number/json",
      },
      {
        source: `${PULL}\\.diff`,
        destination: "/:owner/:repo/pull/:number/diff",
      },
      {
        source: PULL,
        has: WANTS_MARKDOWN,
        destination: "/:owner/:repo/pull/:number/markdown",
      },
      // A branch: the stack its pull request is in. A name ending in .md or
      // .json is read as asking for that format.
      {
        source: "/:owner/:repo/branch/:name(.+)\\.:format(json|md)",
        destination: "/:owner/:repo/branch-lookup/:format/:name",
      },
      {
        source: BRANCH,
        has: WANTS_MARKDOWN,
        destination: "/:owner/:repo/branch-lookup/md/:name+",
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
        ],
      },
      { source: "/:owner/:repo/stacks\\.:format(json|md)", headers: CORS },
      { source: `${STACK}\\.:format(md|json|diff)`, headers: CORS },
      { source: `${STACK}/:position(\\d+)\\.diff`, headers: CORS },
      { source: `${PULL}\\.:format(md|json|diff)`, headers: CORS },
      { source: "/:owner/:repo/branch/:name(.+)\\.:format(json|md)", headers: CORS },
      // The same URLs a person would share, when they're asked for Markdown.
      { source: STACK, has: WANTS_MARKDOWN, headers: CORS },
      { source: PULL, has: WANTS_MARKDOWN, headers: CORS },
      { source: BRANCH, has: WANTS_MARKDOWN, headers: CORS },
    ];
  },
};

export default nextConfig;
