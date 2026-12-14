import type { NextConfig } from "next";

const STACK = "/:owner/:repo/stacks/:number(\\d+)";
const PULL = "/:owner/:repo/pull/:number(\\d+)";
const WANTS_MARKDOWN = [{ type: "header" as const, key: "accept", value: ".*text/markdown.*" }];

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
        source: "/:owner/:repo/stack/:number(\\d+)\\.:format(md|json)",
        destination: "/:owner/:repo/stacks/:number.:format",
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: `${STACK}\\.md`,
        destination: "/:owner/:repo/stacks/:number/markdown",
      },
      {
        source: `${STACK}\\.json`,
        destination: "/:owner/:repo/stacks/:number/json",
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
        source: PULL,
        has: WANTS_MARKDOWN,
        destination: "/:owner/:repo/pull/:number/markdown",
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
    ];
  },
};

export default nextConfig;
