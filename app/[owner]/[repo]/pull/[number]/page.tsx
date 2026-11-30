import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MissingTarget } from "@/app/missing-target";
import { diagnose, exists } from "@/lib/diagnose";
import { GitHubError, getPull } from "@/lib/github";

type Props = PageProps<"/[owner]/[repo]/pull/[number]">;

// Only rendered when the pull request is missing or not in a stack; ones in
// a stack redirect.
export async function generateMetadata(props: Props): Promise<Metadata> {
  const { owner, repo, number } = await props.params;
  const n = Number(number);
  const found = Number.isInteger(n) && n > 0 && (await exists(() => getPull(owner, repo, n)));
  return {
    title: found ? `#${n} · ${owner}/${repo}` : "Pull request not found",
    robots: { index: false },
  };
}

// Mirrors github.com/{owner}/{repo}/pull/{n}: swap the domain on a PR link
// and land on the stack that PR belongs to.
export default async function PullRedirect(props: Props) {
  const { owner, repo, number } = await props.params;
  const n = Number(number);

  let pr;
  try {
    if (!Number.isInteger(n) || n <= 0) throw new GitHubError(404, "Invalid pull request number");
    pr = await getPull(owner, repo, n);
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e;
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
    <main className="mx-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-2xl font-semibold">Not part of a stack</h1>
      <p className="mt-2 text-secondary">
        <a href={pr.html_url} className="underline">
          {owner}/{repo}#{pr.number}
        </a>{" "}
        isn&apos;t in a stack.
      </p>
      <Link href="/" className="mt-6 inline-block text-sm underline">
        Try another pull request
      </Link>
    </main>
  );
}
