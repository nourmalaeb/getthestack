"use client";

import { usePathname } from "next/navigation";

function decode(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// not-found.tsx gets no props, so read what was asked for from the URL.
export function AttemptedTarget() {
  const pathname = usePathname();
  const match = pathname.match(/^\/([^/]+)\/([^/]+)\/(pull|stacks)\/([^/]+)\/?$/);

  if (!match) {
    return (
      <p className="mt-6 text-sm text-secondary">
        You asked for <code className="font-mono">{decode(pathname)}</code>.
      </p>
    );
  }

  const [, owner, repo, kind, number] = match.map(decode);
  const rows: [string, string][] = [
    ["Owner", owner],
    ["Repo", repo],
    [kind === "pull" ? "Pull request" : "Stack", `#${number}`],
  ];

  return (
    <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-secondary">{label}</dt>
          <dd className="font-mono">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
