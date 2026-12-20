import { existsSync, readFileSync } from "node:fs";

/*
 * A stand-in for api.github.com that answers from the recorded fixtures (see
 * record.mts). Used in-process as a fetch stub, behind a fake gh, and as a
 * server for browser tests, so it imports nothing but Node's own modules.
 */

/** What the fixtures hold: the same stacks and pull requests for every test. */
export const RECORDED = {
  owner: "nourmalaeb",
  repo: "getthestack",
  /** A merged stack of three. */
  merged: {
    stack: 58,
    pulls: [55, 56, 57],
    branch: "visual/words",
    /** The bottom one's, which the list of stacks shows. */
    title: "Fit the stack page's header into one stats line",
  },
  /** A stack of two that was open, with checks and a preview, when recorded. */
  open: { stack: 85, pulls: [83, 84], preview: "getthestack-git-tests-runner-nrmlb.vercel.app" },
  /** A pull request that isn't in a stack, and its branch. */
  single: { pull: 82, branch: "fix/preview-project" },
  /** None of these exist. */
  missing: { number: 999999, branch: "no/such-branch", repo: "no-such-repo", owner: "no-such-owner-0" },
} as const;

/** The recorded repository, and its API path. */
export const REPOSITORY = `${RECORDED.owner}/${RECORDED.repo}`;
export const REPO = `/repos/${REPOSITORY}`;

export type Answer = { status: number; headers?: Record<string, string>; body: unknown };

/** Answers to give instead of the recorded ones, by API path. */
export type Overrides = Record<string, Answer>;

export const NOT_FOUND: Answer = { status: 404, body: { message: "Not Found" } };

const DIR = new URL("./fixtures/github/", import.meta.url);

/** Where a request's answer is kept. Diffs share a path with JSON, so they're marked. */
export function fixtureUrl(path: string, accept: string) {
  const name = decodeURIComponent(path).replace(/^\//, "").replace(/[^\w.-]+/g, "_");
  return new URL(`${name}${accept.endsWith(".diff") ? ".diff" : ""}.json`, DIR);
}

/** The kinds of GraphQL query there are. Their answers are kept one pull request at a time. */
export function graphqlUrl(query: string) {
  return new URL(`graphql_${query.includes("reviewThreads") ? "readiness" : "info"}.json`, DIR);
}

/** The pull requests a GraphQL query asks for, as the names of their fields. */
export function askedPulls(query: string) {
  return [...query.matchAll(/\b(p\d+): pullRequest\(/g)].map(([, name]) => name);
}

function read(url: URL) {
  return JSON.parse(readFileSync(url, "utf8"));
}

/** GitHub's answer to a request. Throws if it was never recorded. */
export function answer(
  path: string,
  { accept = "", query = "", overrides = {} }: { accept?: string; query?: string; overrides?: Overrides } = {},
): Answer {
  if (overrides[path]) return overrides[path];
  if (path === "/graphql") {
    const recorded = read(graphqlUrl(query));
    const repository = Object.fromEntries(
      askedPulls(query).map((p) => {
        if (!(p in recorded)) throw new Error(`No GraphQL fixture for ${p}: see tests/record.mts`);
        return [p, recorded[p]];
      }),
    );
    return { status: 200, body: { data: { repository } } };
  }
  const url = fixtureUrl(path, accept);
  if (!existsSync(url)) throw new Error(`No fixture for ${path}: see tests/record.mts`);
  return read(url);
}

/** An answer as GitHub would send it: JSON, or a diff as it is. */
export function bodyText({ body }: Answer) {
  return typeof body === "string" ? body : JSON.stringify(body);
}
