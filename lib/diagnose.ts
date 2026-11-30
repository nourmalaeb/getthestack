import "server-only";
import { GitHubError, getRepo, getUser, isValidOwner } from "./github";

export type Kind = "pull" | "stacks";

/** "unchecked" when an earlier part already failed. */
export type PartStatus = "ok" | "missing" | "private" | "unchecked";

export type Diagnosis = { owner: PartStatus; repo: PartStatus; number: PartStatus };

/** Whether a GitHub lookup succeeds; false on 404, other errors propagate. */
export async function exists(lookup: () => Promise<unknown>) {
  try {
    await lookup();
    return true;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 404) return false;
    throw e;
  }
}

/**
 * Works out which part of owner/repo/number is wrong, for a stack or pull
 * request that wasn't found. Parts after the first failure are unchecked.
 */
export async function diagnose(owner: string, repo: string): Promise<Diagnosis> {
  // Usually only the number is wrong, so check the repo first: one call.
  let found;
  try {
    found = await getRepo(owner, repo);
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 404)) throw e;
  }
  if (found) {
    return found.private
      ? { owner: "ok", repo: "private", number: "unchecked" }
      : { owner: "ok", repo: "ok", number: "missing" };
  }

  const ownerFound = isValidOwner(owner) && (await exists(() => getUser(owner)));
  return ownerFound
    ? // GitHub 404s private repos it can't see, so this may be one.
      { owner: "ok", repo: "missing", number: "unchecked" }
    : { owner: "missing", repo: "unchecked", number: "unchecked" };
}
