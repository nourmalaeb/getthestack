import { describe, expect, test } from "vitest";
import { z } from "zod";
import { pullField, type RepositoryResponse, repositoryQuery } from "@/lib/core/graphql";
import { parseReadiness, readinessQuery, type ReadinessResponse } from "@/lib/core/readiness";
import type { PullRequest, Stack } from "@/lib/core/types";
import { type DiffFile, getStacks } from "@/lib/github";
import { RECORDED, REPO } from "../github";

/*
 * Whether GitHub's API still gives what the site reads, checked daily against
 * the real thing (see .github/workflows/contract.yml). The stacks API is new
 * and has changed before (#72).
 *
 *   GITHUB_TOKEN=$(gh auth token) pnpm test:contract
 */

const { owner, repo, merged, single, missing } = RECORDED;
const [bottom, middle] = merged.pulls;

// Schemas for GitHub's answers. Each must satisfy the type the code reads the
// answer as, so a field added there fails to compile until it's checked here.

type GitHub<T, Ours extends keyof T = never> = z.ZodType<Required<Omit<T, Ours>>>;

const state = z.enum(["open", "closed"]);
const head = z.object({ ref: z.string(), sha: z.string().regex(/^[0-9a-f]{40}$/) });
const date = z.iso.datetime();

const stackSchema = z.object({
  id: z.number(),
  number: z.number(),
  base: z.object({ ref: z.string() }),
  open: z.boolean(),
  created_at: date,
  pull_requests: z.array(
    z.object({
      number: z.number(),
      state,
      draft: z.boolean(),
      merged_at: date.nullable(),
      head,
    }),
  ),
}) satisfies GitHub<Stack, "fetched_at">;

const pullSchema = z.object({
  number: z.number(),
  title: z.string(),
  body: z.string().nullable(),
  body_html: z.string().nullable(),
  html_url: z.url(),
  state,
  draft: z.boolean(),
  merged_at: date.nullable(),
  merge_commit_sha: z.string().nullable(),
  head,
  base: z.object({
    ref: z.string(),
    repo: z.object({ full_name: z.string(), private: z.boolean() }),
  }),
  user: z.object({ login: z.string(), avatar_url: z.url(), html_url: z.url() }),
  additions: z.number(),
  deletions: z.number(),
  changed_files: z.number(),
  comments: z.number(),
  review_comments: z.number(),
  updated_at: date,
}) satisfies GitHub<PullRequest, "fetched_at" | "readiness">;

const filesSchema = z
  .array(
    z.object({
      filename: z.string(),
      previous_filename: z.string().optional(),
      status: z.enum(["added", "removed", "modified", "renamed", "copied", "changed", "unchanged"]),
      additions: z.number(),
      deletions: z.number(),
      patch: z.string().optional(),
    }) satisfies z.ZodType<DiffFile>,
  )
  .nonempty();

async function request(path: string, accept = "application/vnd.github+json", body?: unknown) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("Set GITHUB_TOKEN, e.g. to $(gh auth token)");
  return fetch(`https://api.github.com${path}`, {
    headers: { Accept: accept, Authorization: `Bearer ${token}` },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });
}

async function json(path: string, accept?: string) {
  const res = await request(path, accept);
  expect(res.status, path).toBe(200);
  return res.json();
}

async function graphql<T>(query: string): Promise<T> {
  const res = await request("/graphql", undefined, { query, variables: { owner, repo } });
  const answer = await res.json();
  expect(answer.errors).toBeUndefined();
  return answer;
}

describe("stacks", () => {
  test("one stack, with its pull requests bottom first", async () => {
    const stack = stackSchema.parse(await json(`${REPO}/stacks/${merged.stack}`));
    expect(stack).toMatchObject({ number: merged.stack, open: false, base: { ref: "main" } });
    expect(stack.pull_requests.map((p) => p.number)).toEqual(merged.pulls);
    for (const pull of stack.pull_requests) expect(pull.merged_at).not.toBeNull();
  });

  test("a pull request's stack, or none", async () => {
    const of = async (number: number) =>
      z.array(stackSchema).parse(await json(`${REPO}/stacks?pull_request=${number}`));
    expect((await of(middle)).map((s) => s.number)).toEqual([merged.stack]);
    expect(await of(single.pull)).toEqual([]);
  });

  test("a list, newest first, in pages", async () => {
    const res = await request(`${REPO}/stacks?per_page=2`);
    const stacks = z.array(stackSchema).parse(await res.json());
    expect(stacks).toHaveLength(2);
    expect(stacks[0].number).toBeGreaterThan(stacks[1].number);
    // The site reads how many pages there are from this.
    expect(res.headers.get("link")).toMatch(/[?&]page=\d+>; rel="last"/);
    const all = await getStacks(owner, repo);
    expect(all.stacks.map((s) => s.number)).toContain(merged.stack);
  });

  test("a missing one is a 404", async () => {
    expect((await request(`${REPO}/stacks/${missing.number}`)).status).toBe(404);
  });
});

describe("pull requests", () => {
  test("one, with its description as HTML", async () => {
    const pull = pullSchema.parse(
      await json(`${REPO}/pulls/${middle}`, "application/vnd.github.full+json"),
    );
    expect(pull).toMatchObject({ number: middle, state: "closed", head: { ref: merged.branch } });
    expect(pull.body_html).toMatch(/^<\w+/);
  });

  test("by branch", async () => {
    const head = encodeURIComponent(`${owner}:${merged.branch}`);
    const query = `head=${head}&state=closed&sort=created&direction=desc&per_page=10`;
    expect(await json(`${REPO}/pulls?${query}`)).toMatchObject([{ number: middle }]);
  });

  test("its files", async () => {
    filesSchema.parse(await json(`${REPO}/pulls/${middle}/files?per_page=100&page=1`));
  });
});

describe("GraphQL", () => {
  test("the readiness query", async () => {
    // The bottom one: its base, main, is still there to compare with.
    const pull = await json(`${REPO}/pulls/${bottom}`);
    const answer = await graphql<ReadinessResponse>(readinessQuery([pull]));
    expect(parseReadiness(answer, [pull]).get(bottom)).toMatchObject({
      checks: expect.any(String),
      mergeable: expect.any(String),
      needs_rebase: expect.any(Boolean),
      check_runs: expect.any(Array),
      deployments: expect.any(Array),
      threads: expect.any(Array),
    });
  });

  test("titles and authors", async () => {
    const query = repositoryQuery([`${pullField(middle)} { title author { login } }`]);
    const answer = await graphql<RepositoryResponse<unknown>>(query);
    expect(answer.data?.repository?.[`p${middle}`]).toEqual({
      title: expect.any(String),
      author: { login: owner },
    });
  });
});

describe("diffs", () => {
  const DIFF = "application/vnd.github.diff";

  test("a compare's files and its diff", async () => {
    const { pull_requests } = await json(`${REPO}/stacks/${merged.stack}`);
    const [first, , last] = await Promise.all(
      pull_requests.map((p: { number: number }) => json(`${REPO}/pulls/${p.number}`)),
    );
    const range = encodeURIComponent(`${first.merge_commit_sha}^`) + `...${last.merge_commit_sha}`;
    filesSchema.parse((await json(`${REPO}/compare/${range}?per_page=1`)).files);
    const diff = await request(`${REPO}/compare/${range}`, DIFF);
    expect(await diff.text()).toMatch(/^diff --git /);
  });

  test("a pull request's diff", async () => {
    const diff = await request(`${REPO}/pulls/${middle}`, DIFF);
    expect(await diff.text()).toMatch(/^diff --git /);
  });
});
