import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MissingTarget } from "@/app/missing-target";
import { StackForm } from "@/app/stack-form";
import { diagnose, findPull, uncheckedAfter } from "@/lib/diagnose";
import { GitHubError } from "@/lib/github";

type Props = PageProps<"/[owner]/[repo]/pull/[number]">;

/** The pull request, null if there's none, or the rate limit that stopped
 * the lookup. Other errors propagate to the error page. */
async function lookup(props: Props) {
  const { owner, repo, number } = await props.params;
  try {
    return { found: await findPull(owner, repo, number) };
  } catch (e) {
    if (e instanceof GitHubError && e.retryAfter) return { found: null, rateLimited: e };
    throw e;
  }
}

// Only rendered when the pull request is missing or not in a stack; ones in
// a stack redirect.
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { owner, repo } = await props.params;
  const { found, rateLimited } = await lookup(props);
  return {
    title: found
      ? `#${found.pull.number} · ${owner}/${repo}`
      : rateLimited
        ? "Couldn't check pull request"
        : "Pull request not found",
    robots: { index: false },
  };
}

// Mirrors github.com/{owner}/{repo}/pull/{n}: swap the domain on a PR link
// and land on the stack that PR belongs to.
export default async function PullRedirect(props: Props) {
  const { owner, repo, number } = await props.params;
  const { found, rateLimited } = await lookup(props);

  if (!found) {
    return (
      <MissingTarget
        kind="pull"
        owner={owner}
        repo={repo}
        number={number}
        diagnosis={rateLimited ? uncheckedAfter(rateLimited) : await diagnose(owner, repo)}
      />
    );
  }

  // Keep which pull request the reader came from, so the stack page can
  // point it out.
  const { pull: pr, stack } = found;
  if (stack !== null) redirect(`/${owner}/${repo}/stacks/${stack}?focus=${pr.number}`);

  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">Not part of a stack</h1>
      <p className="mt-2 text-secondary">
        <a href={pr.html_url} className="underline">
          {owner}/{repo}#{pr.number}
        </a>{" "}
        isn&apos;t in a stack.
      </p>

      <p className="mt-8 text-secondary">Try another:</p>
      <StackForm className="mt-2" />
    </main>
  );
}
