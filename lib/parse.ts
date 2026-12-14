export type Target = { owner: string; repo: string } & (
  | { kind: "pull" | "stack"; number: string }
  | { kind: "branch"; branch: string }
);

/**
 * What the user pasted: a pull request, stack or branch. Accepts:
 *   https://github.com/o/r/pull/123[/files…]   o/r/pull/123
 *   https://github.com/o/r/stack/123           o/r/stack/123
 *   o/r/stacks/123  (this site's and the API's spelling)
 *   https://github.com/o/r/tree/branch/name    o/r/branch/branch/name
 *   o/r#123  (treated as a PR)
 * and the same paths on this site's host (or any host).
 */
export function parseTargetParts(input: string): Target | null {
  const s = input
    .trim()
    .replace(/^https?:\/\//, "")
    // github.com, this site, or any other host: owners never have a dot in
    // them, so a first segment with one is a host.
    .replace(/^[^/]*\.[^/]*\//, "");

  const path = s.match(/^([\w.-]+)\/([\w.-]+)\/(pull|stacks?)\/(\d+)/);
  if (path) {
    const [, owner, repo, kind, number] = path;
    return { owner, repo, kind: kind === "pull" ? "pull" : "stack", number };
  }

  // The rest of the path is the branch name: it can have slashes in it.
  const branch = s.match(/^([\w.-]+)\/([\w.-]+)\/(?:tree|branch)\/([^?#\s]+?)\/?(?:[?#].*)?$/);
  if (branch) {
    const [, owner, repo, name] = branch;
    return { owner, repo, kind: "branch", branch: name };
  }

  const short = s.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
  if (short) {
    const [, owner, repo, number] = short;
    return { owner, repo, kind: "pull", number };
  }

  return null;
}

/** A target's path on this site. */
export function targetPath(target: Target) {
  const { owner, repo } = target;
  if (target.kind === "branch") return `/${owner}/${repo}/branch/${target.branch}`;
  return `/${owner}/${repo}/${target.kind === "pull" ? "pull" : "stacks"}/${target.number}`;
}

/** Whatever the user pasted, as a path on this site, or null if it isn't one. */
export function parseTarget(input: string) {
  const target = parseTargetParts(input);
  return target && targetPath(target);
}
