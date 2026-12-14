import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { duration } from "@/app/missing-target";
import { StackForm } from "@/app/stack-form";
import { GitHubError } from "@/lib/github";
import { loadBranch } from "@/lib/stack";

type Props = PageProps<"/[owner]/[repo]/branch/[...name]">;

export const metadata: Metadata = {
  title: "No pull request for this branch",
  robots: { index: false },
};

// For a branch's pull request: its stack, focused on it, or the pull
// request's own page if it isn't in one. /tree/{name} redirects here.
export default async function BranchRedirect(props: Props) {
  const { owner, repo, name } = await props.params;
  const branch = name.join("/");

  let lookup;
  let retryAfter;
  try {
    lookup = await loadBranch(owner, repo, branch);
  } catch (e) {
    if (!(e instanceof GitHubError)) throw e;
    if (e.status !== 404 && !e.retryAfter) throw e;
    retryAfter = e.retryAfter;
  }

  if (lookup?.loaded) {
    redirect(`/${owner}/${repo}/stacks/${lookup.loaded.stack.number}?focus=${lookup.pull.number}`);
  }
  if (lookup) redirect(`/${owner}/${repo}/pull/${lookup.pull.number}`);

  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">
        {retryAfter ? "Couldn't check this branch" : "No pull request for this branch"}
      </h1>
      <p className="mt-2 text-secondary">
        {retryAfter ? (
          <>GitHub&apos;s rate limit was hit. Try again in {duration(retryAfter)}.</>
        ) : (
          <>
            <code className="font-mono">
              {owner}/{repo}
            </code>{" "}
            has no pull request from <code className="font-mono">{branch}</code>, or the repo
            doesn&apos;t exist or is private.
          </>
        )}
      </p>

      <p className="mt-8 text-secondary">Try another:</p>
      <StackForm className="mt-2" />
    </main>
  );
}
