/**
 * Turns whatever the user pasted into a path on this site. Accepts:
 *   https://github.com/o/r/pull/123[/files…]   o/r/pull/123
 *   https://github.com/o/r/stack/123           o/r/stack/123
 *   o/r/stacks/123  (this site's and the API's spelling)
 *   https://github.com/o/r/tree/branch/name    o/r/branch/branch/name
 *   o/r#123  (treated as a PR)
 */
export function parseTarget(input: string): string | null {
  const s = input
    .trim()
    .replace(/^https?:\/\//, "")
    .replace(/^(www\.)?github\.com\//, "");

  const path = s.match(/^([\w.-]+)\/([\w.-]+)\/(pull|stacks?)\/(\d+)/);
  if (path) {
    const [, owner, repo, kind, n] = path;
    return `/${owner}/${repo}/${kind === "pull" ? "pull" : "stacks"}/${n}`;
  }

  // The rest of the path is the branch name: it can have slashes in it.
  const branch = s.match(/^([\w.-]+)\/([\w.-]+)\/(?:tree|branch)\/([^?#\s]+?)\/?(?:[?#].*)?$/);
  if (branch) {
    const [, owner, repo, name] = branch;
    return `/${owner}/${repo}/branch/${name}`;
  }

  const short = s.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/);
  if (short) {
    const [, owner, repo, n] = short;
    return `/${owner}/${repo}/pull/${n}`;
  }

  return null;
}
