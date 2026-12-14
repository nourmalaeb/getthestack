import { GitHubError } from "./types";

/*
 * Batched GraphQL lookups of a repository's pull requests: one field per pull
 * request, aliased p{number}, in one query.
 */

/** The answer to a repositoryQuery whose fields are all of type T. */
export type RepositoryResponse<T> = {
  data?: { repository: Record<string, T | null> | null };
  errors?: { message: string; path?: (string | number)[] }[];
};

/** `p12: pullRequest(number: 12)`, to follow with the fields wanted. */
export function pullField(number: number) {
  // Numbers come from GitHub, but they're written into the query.
  if (!Number.isInteger(number)) throw new GitHubError(502, `Unexpected pull request ${number}`);
  return `p${number}: pullRequest(number: ${number})`;
}

/** A query for `fields` of the repository named by the $owner and $repo variables. */
export function repositoryQuery(fields: string[]) {
  return `query($owner: String!, $repo: String!) {
    repository(owner: $owner, name: $repo) { ${fields.join("\n")} }
  }`;
}

/**
 * A pull request's node from the answer, by number. Errors can come with
 * partial data, the failed fields null; a null field would read as a real
 * value (no CI, say), so a pull request with an error is null as a whole.
 */
export function pullNodes<T>(res: RepositoryResponse<T>) {
  const repository = res.data?.repository;
  if (!repository) throw new GitHubError(502, res.errors?.[0]?.message ?? "GitHub GraphQL failed");
  const failed = new Set(res.errors?.map((e) => e.path?.[1]));
  return (number: number) => (failed.has(`p${number}`) ? null : (repository[`p${number}`] ?? null));
}
