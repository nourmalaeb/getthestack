import { Bookmarklet } from "./bookmarklet";
import { StackForm } from "./stack-form";

export default async function Home(props: PageProps<"/">) {
  const { error } = await props.searchParams;

  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">Get the stack</h1>
      <p className="mt-2 text-secondary">
        Shareable links for GitHub stacked pull requests. Paste a stack, any PR in one, or a repo for all its stacks. Or swap{" "}
        <code className="font-mono">github.com</code> for this site in the URL.
      </p>

      <StackForm
        defaultValue={typeof error === "string" ? error : undefined}
        error={Boolean(error)}
        autoFocus
      />

      <p className="mt-8 text-sm text-secondary">
        Or drag <Bookmarklet /> to your bookmarks bar, then click it on any pull request, stack or
        branch page on GitHub.
      </p>
    </main>
  );
}
