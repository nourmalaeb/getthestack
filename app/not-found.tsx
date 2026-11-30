import { AttemptedTarget } from "./attempted-target";
import { StackForm } from "./stack-form";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">Not found</h1>
      <p className="mt-2 text-secondary">
        No such stack or pull request. It may be in a private repo, which isn&apos;t supported yet.
      </p>

      <AttemptedTarget />

      <p className="mt-8 text-secondary">Try another:</p>
      <StackForm className="mt-2" />
    </main>
  );
}
