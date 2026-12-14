import type { Diagnosis, Kind, PartStatus } from "@/lib/diagnose";
import { StackForm } from "./stack-form";

type Props = {
  kind: Kind;
  owner: string;
  repo: string;
  number: string;
  diagnosis: Diagnosis;
  /** For a stack: known that no pull request has this number either. */
  noPullEither?: boolean;
  /** For a stack GitHub has: the pull request in it that couldn't be loaded. */
  missingPull?: number;
  /** For a missing stack: a pull request with the same number, to link to. */
  pullInstead?: number;
};

/**
 * Shown in place of a stack or pull request that wasn't found: which of
 * owner, repo and number is wrong, and a box to try another.
 */
export function MissingTarget(props: Props) {
  const { kind, owner, repo, number, diagnosis, pullInstead } = props;
  const noun = kind === "pull" ? "pull request" : "stack";
  const nothingChecked =
    diagnosis.owner === "unchecked" &&
    diagnosis.repo === "unchecked" &&
    diagnosis.number === "unchecked";
  const rows: { label: string; value: string; status: PartStatus; note?: string }[] = [
    {
      label: "Owner",
      value: owner,
      status: diagnosis.owner,
      note: diagnosis.owner === "missing" ? "No such user or organization" : undefined,
    },
    {
      label: "Repo",
      value: repo,
      status: diagnosis.repo,
      // Never just "Private": that would confirm a private repo exists.
      note: diagnosis.repo === "missing" ? "Not found, or private" : undefined,
    },
    {
      label: kind === "pull" ? "Pull request" : "Stack",
      value: `#${number}`,
      status: diagnosis.number,
      note: diagnosis.number === "missing" ? "Not found" : undefined,
    },
  ];

  return (
    <main className="mx-auto flex w-full min-h-full flex-col grow justify-center">
      <h1 className="text-3xl font-semibold">
        {props.missingPull
          ? "Couldn't load this stack"
          : nothingChecked
            ? `Couldn't check this ${noun}`
            : `${kind === "pull" ? "Pull request" : "Stack"} not found`}
      </h1>
      <p className="mt-2 text-secondary">{summary(props)}</p>
      {pullInstead && (
        <p className="mt-2">
          <a href={`/${owner}/${repo}/pull/${pullInstead}`} className="underline">
            Did you mean pull request #{pullInstead}?
          </a>
        </p>
      )}

      <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {rows.map(({ label, value, status, note }) => (
          <div key={label} className="contents">
            <dt className="text-secondary">{label}</dt>
            <dd className="flex min-w-0 items-baseline gap-2">
              <StatusIcon status={status} />
              <span
                className={`truncate font-mono ${status === "unchecked" ? "text-secondary" : ""}`}
              >
                {value}
              </span>
              {note && <span className="text-red-600 dark:text-red-400">{note}</span>}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-8 text-secondary">Try another:</p>
      <StackForm className="mt-2" />
    </main>
  );
}

function summary(props: Props) {
  const { kind, owner, repo, number, diagnosis: d, noPullEither, missingPull } = props;
  if (missingPull) {
    return `Stack #${number} exists, but pull request #${missingPull} in it couldn't be loaded. It may have been deleted.`;
  }
  if (d.owner === "missing") return `There's no GitHub user or organization called ${owner}.`;
  if (d.repo === "missing") {
    return `${owner} has no public repo called ${repo}. If it's private, that isn't supported yet.`;
  }
  if (d.number === "missing") {
    if (kind === "pull") return `${owner}/${repo} has no pull request #${number}.`;
    if (props.pullInstead) {
      return `${owner}/${repo} has no stack #${number}, but it has a pull request with that number.`;
    }
    return noPullEither
      ? `${owner}/${repo} has no stack #${number}, and no pull request with that number either.`
      : `${owner}/${repo} has no stack #${number}.`;
  }
  if (d.retryAfter) {
    return `GitHub is rate limiting this site, so it couldn't check which part is wrong. Try again in ${duration(d.retryAfter)}.`;
  }
  return `GitHub couldn't say which part is wrong right now. Try again in a minute.`;
}

export function duration(seconds: number) {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minutes`;
}

function StatusIcon({ status }: { status: PartStatus }) {
  if (status === "ok") {
    return (
      <span className="w-3 shrink-0 text-green-700 dark:text-green-400">
        <span aria-hidden>✓</span>
        <span className="sr-only">Found:</span>
      </span>
    );
  }
  if (status === "unchecked") {
    return (
      <span className="w-3 shrink-0 text-secondary">
        <span aria-hidden>–</span>
        <span className="sr-only">Not checked:</span>
      </span>
    );
  }
  return (
    <span className="w-3 shrink-0 text-red-600 dark:text-red-400">
      <span aria-hidden>✗</span>
      <span className="sr-only">Not found:</span>
    </span>
  );
}
