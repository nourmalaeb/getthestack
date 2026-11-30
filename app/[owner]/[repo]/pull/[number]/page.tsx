import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MissingTarget } from "@/app/missing-target";
import { StackForm } from "@/app/stack-form";
import { diagnose, findPull } from "@/lib/diagnose";

type Props = PageProps<"/[owner]/[repo]/pull/[number]">;

// Only rendered when the pull request is missing or not in a stack; ones in
// a stack redirect.
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { owner, repo, number } = await props.params;
  const pr = await findPull(owner, repo, number);
  return {
    title: pr ? `#${pr.number} · ${owner}/${repo}` : "Pull request not found",
    robots: { index: false },
  };
}

// Mirrors github.com/{owner}/{repo}/pull/{n}: swap the domain on a PR link
// and land on the stack that PR belongs to.
export default async function PullRedirect(props: Props) {
  const { owner, repo, number } = await props.params;
  const pr = await findPull(owner, repo, number);

  if (!pr) {
    return (
      <MissingTarget
        kind="pull"
        owner={owner}
        repo={repo}
        number={number}
        diagnosis={await diagnose(owner, repo)}
      />
    );
  }

  if (pr.stack) redirect(`/${owner}/${repo}/stacks/${pr.stack.number}`);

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
