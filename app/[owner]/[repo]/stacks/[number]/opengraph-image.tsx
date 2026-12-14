import { GitHubError } from "@/lib/github";
import { ogSize, siteImage, stackImage } from "@/lib/og";
import { loadStack, stackLines } from "@/lib/stack";

export const alt = "The stack's pull requests, from top to bottom, with their statuses";
export const size = ogSize;
export const contentType = "image/png";

// As fresh as the GitHub data behind it (see lib/github.ts).
const headers = { "Cache-Control": "public, max-age=0, s-maxage=60, must-revalidate" };

export default async function Image({
  params,
}: {
  params: Promise<{ owner: string; repo: string; number: string }>;
}) {
  const { owner, repo, number } = await params;
  let loaded;
  try {
    loaded = await loadStack(owner, repo, number, { readiness: false });
  } catch (e) {
    // Missing, or GitHub is rate limiting. A generic preview beats a broken one.
    if (!(e instanceof GitHubError)) throw e;
    return siteImage(headers);
  }
  return stackImage(loaded, await stackLines(loaded), headers);
}
