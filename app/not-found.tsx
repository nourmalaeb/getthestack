import { AttemptedTarget } from "./attempted-target";
import { StackForm } from "./stack-form";

// Only for URLs that match no route. Missing stacks and pull requests get
// MissingTarget, which says which part was wrong.
export default function NotFound() {
  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">Not found</h1>
      <p className="mt-2 text-secondary">
        This site links to GitHub stacks and pull requests, like{" "}
        <code className="font-mono">/owner/repo/stacks/123</code> or{" "}
        <code className="font-mono">/owner/repo/pull/123</code>.
      </p>

      <AttemptedTarget />

      <p className="mt-8 text-secondary">Try another:</p>
      <StackForm className="mt-2" />
    </main>
  );
}
