import { describe, expect, test } from "vitest";
import { parseReadiness, readinessQuery, type ReadinessResponse } from "@/lib/core/readiness";
import { GitHubError } from "@/lib/core/types";
import { pull } from "../build";

type Node = NonNullable<NonNullable<ReadinessResponse["data"]>["repository"]>[string] & {};
type Commit = Node["commits"]["nodes"][number]["commit"];
type Context = NonNullable<NonNullable<Commit["checkList"]>["contexts"]["nodes"][number]>;
type Deployments = NonNullable<Commit["deployments"]>["nodes"];

function node({ commit, ...over }: Partial<Node> & { commit?: Partial<Commit> } = {}): Node {
  return {
    mergeable: "MERGEABLE",
    reviewDecision: null,
    commits: {
      nodes: [
        {
          commit: {
            statusCheckRollup: { state: "SUCCESS" },
            checkList: { contexts: { totalCount: 0, nodes: [] } },
            deployments: { nodes: [] },
            ...commit,
          },
        },
      ],
    },
    baseRef: { compare: { behindBy: 0 } },
    comments: { nodes: [] },
    reviewThreads: { nodes: [] },
    ...over,
  };
}

/** Readiness of pull request 1, from its node. */
function parse(n: Node, errors?: ReadinessResponse["errors"]) {
  return parseReadiness({ data: { repository: { p1: n } }, errors }, [pull(1)]).get(1);
}

const checkRun = (name: string, status: string, conclusion: string | null = null): Context => ({
  __typename: "CheckRun",
  name,
  status,
  conclusion,
  detailsUrl: `https://ci.example/${name}`,
});

const statusContext = (context: string, state: string): Context => ({
  __typename: "StatusContext",
  context,
  state,
  targetUrl: null,
});

const checks = (...nodes: (Context | null)[]) =>
  node({ commit: { checkList: { contexts: { totalCount: nodes.length, nodes } } } });

describe("parseReadiness", () => {
  test("reads a full answer", () => {
    const thread = (isResolved: boolean, author: string | null) => ({
      isResolved,
      path: "a.ts",
      line: 3,
      comments: { nodes: [{ author: author ? { login: author } : null, body: "Why?", url: "https://t" }] },
    });
    const answer = {
      data: {
        repository: {
          p1: node({
            mergeable: "CONFLICTING",
            reviewDecision: "CHANGES_REQUESTED",
            baseRef: { compare: { behindBy: 2 } },
            reviewThreads: { nodes: [thread(true, "ann"), thread(false, "bob"), thread(false, null)] },
            commit: { statusCheckRollup: { state: "FAILURE" } },
          }),
          p2: node({ baseRef: null, commit: { statusCheckRollup: null } }),
        },
      },
    } satisfies ReadinessResponse;
    const found = parseReadiness(answer, [pull(1), pull(2)], "2026-01-01T00:00:00Z");
    expect(found.get(1)).toMatchObject({
      checks: "failure",
      review_decision: "changes_requested",
      mergeable: "conflicting",
      needs_rebase: true,
      threads: [
        { path: "a.ts", line: 3, author: "bob", body: "Why?", url: "https://t" },
        { author: null },
      ],
      fetched_at: "2026-01-01T00:00:00Z",
    });
    // No CI at all, and a base branch that's gone.
    expect(found.get(2)).toMatchObject({ checks: "none", needs_rebase: null, mergeable: "mergeable" });
  });

  test("leaves out only the pull request an error is about", () => {
    const answer: ReadinessResponse = {
      data: { repository: { p1: node(), p2: node({ baseRef: null }) } },
      errors: [{ message: "timeout", path: ["repository", "p2", "baseRef"] }],
    };
    expect([...parseReadiness(answer, [pull(1), pull(2)]).keys()]).toEqual([1]);
  });

  test.each(["checkList", "deployments"])("keeps the rest when only %s can't be read", (field) => {
    const path = ["repository", "p1", "commits", "nodes", 0, "commit", field];
    const state = parse(node({ commit: { [field]: null } }), [{ message: "forbidden", path }]);
    expect(state).toMatchObject({ checks: "success", check_runs: [], checks_total: 0, deployments: [] });
  });

  test("throws GitHub's message when there's no data at all", () => {
    expect(() => parseReadiness({ errors: [{ message: "Bad credentials" }] }, [pull(1)])).toThrow(
      "Bad credentials",
    );
    expect(() => parseReadiness({ data: { repository: null } }, [pull(1)])).toThrow(GitHubError);
  });
});

describe("checks", () => {
  test.each([
    [checkRun("c", "COMPLETED", "SUCCESS"), "success"],
    [checkRun("c", "COMPLETED", "TIMED_OUT"), "failure"],
    [checkRun("c", "COMPLETED", "ACTION_REQUIRED"), "failure"],
    [checkRun("c", "COMPLETED", "CANCELLED"), "cancelled"],
    [checkRun("c", "COMPLETED", "SKIPPED"), "skipped"],
    [checkRun("c", "COMPLETED", "STALE"), "neutral"],
    [checkRun("c", "COMPLETED", "SOMETHING_NEW"), "neutral"],
    [checkRun("c", "IN_PROGRESS"), "pending"],
    [checkRun("c", "QUEUED"), "pending"],
    [statusContext("c", "SUCCESS"), "success"],
    [statusContext("c", "ERROR"), "failure"],
    [statusContext("c", "EXPECTED"), "pending"],
    [statusContext("c", "SOMETHING_NEW"), "pending"],
  ])("%o is %s", (context, result) => {
    expect(parse(checks(context))?.check_runs).toMatchObject([{ name: "c", result }]);
  });

  test("come failing first, then by name", () => {
    const state = parse(
      checks(
        checkRun("skipped", "COMPLETED", "SKIPPED"),
        checkRun("b-passed", "COMPLETED", "SUCCESS"),
        null,
        checkRun("a-passed", "COMPLETED", "SUCCESS"),
        checkRun("running", "IN_PROGRESS"),
        statusContext("failed", "FAILURE"),
      ),
    );
    expect(state?.check_runs.map((c) => c.name)).toEqual([
      "failed",
      "running",
      "a-passed",
      "b-passed",
      "skipped",
    ]);
    // GitHub's count, not how many could be read.
    expect(state?.checks_total).toBe(6);
  });
});

describe("deployments", () => {
  const deployment = (environment: string | null, url: string | null, state = "SUCCESS") => ({
    environment,
    createdAt: "2026-01-01T00:00:00Z",
    latestStatus: { state, environmentUrl: url, logUrl: null },
  });

  /** Vercel's bot comment, listing these projects' branch URLs. */
  const vercelComment = (projects: Record<string, string>, author = "vercel") => {
    const data = { projects: Object.entries(projects).map(([name, previewUrl]) => ({ name, previewUrl })) };
    return { author: { login: author }, body: `[vc]: #abc=:${btoa(JSON.stringify(data))}\nDeployed.` };
  };

  function deployments(nodes: Deployments, ...comments: Node["comments"]["nodes"]) {
    return parse(node({ commit: { deployments: { nodes } }, comments: { nodes: comments } }))?.deployments;
  }

  test("keeps the newest for each environment, newest first", () => {
    const found = deployments([
      deployment("Preview", "https://old.example", "INACTIVE"),
      deployment("Production", "https://prod.example"),
      null,
      deployment(null, "https://none.example"),
      deployment("Preview", "https://new.example"),
    ]);
    expect(found?.map((d) => [d.environment, d.state, d.url])).toEqual([
      ["Preview", "success", "https://new.example"],
      ["Production", "success", "https://prod.example"],
    ]);
  });

  test("is pending until it has a status, or has one we don't know", () => {
    const none = { environment: "a", createdAt: "2026-01-01T00:00:00Z", latestStatus: null };
    expect(deployments([none, deployment("b", "", "QUEUED")])).toMatchObject([
      { environment: "b", state: "pending", url: null },
      { environment: "a", state: "pending", url: null, log_url: null },
    ]);
  });

  test("gives a single project's preview its branch URL", () => {
    const own = "https://site-abc123-team.vercel.app";
    const found = deployments(
      [deployment("Preview", own)],
      vercelComment({ site: "site-git-feat-team.vercel.app" }),
    );
    expect(found).toMatchObject([
      { url: "https://site-git-feat-team.vercel.app", deployment_url: own },
    ]);
  });

  // #82: the api preview linked to the app's site, the only one listed.
  test("matches several projects by the environment's name", () => {
    const api = "https://api-abc123-team.vercel.app";
    const found = deployments(
      [
        deployment("Preview – api", api),
        deployment("Preview – app", "https://app-abc123-team.vercel.app"),
        deployment("Preview – app-admin", "https://app-admin-abc123-team.vercel.app"),
      ],
      vercelComment({ app: "https://app-git-feat-team.vercel.app" }),
    );
    expect(Object.fromEntries(found?.map((d) => [d.environment, d.url]) ?? [])).toEqual({
      "Preview – api": api,
      "Preview – app": "https://app-git-feat-team.vercel.app",
      "Preview – app-admin": "https://app-admin-abc123-team.vercel.app",
    });
  });

  test("keeps a deployment's own URL when the branch's isn't certain", () => {
    const own = "https://site-abc123-team.vercel.app";
    const preview = deployment("Preview", own);
    const url = (...comments: Node["comments"]["nodes"]) => deployments([preview], ...comments)?.[0].url;
    expect(url()).toBe(own);
    expect(url(vercelComment({ a: "https://a.vercel.app", b: "https://b.vercel.app" }))).toBe(own);
    expect(url(vercelComment({ site: "https://evil.example" }, "someone"))).toBe(own);
    expect(url({ author: { login: "vercel" }, body: "[vc]: #abc:bm90IGpzb24=" })).toBe(own);
    expect(url({ author: { login: "vercel" }, body: "No data here." })).toBe(own);
  });

  test("leaves production and other hosts alone", () => {
    const comment = vercelComment({ site: "https://site-git-feat-team.vercel.app" });
    for (const [environment, own] of [
      ["Production", "https://site-abc123-team.vercel.app"],
      ["Preview", "https://preview.example.com"],
    ]) {
      expect(deployments([deployment(environment, own)], comment)?.[0].url).toBe(own);
    }
  });
});

describe("readinessQuery", () => {
  test("asks about every pull request, against its own head", () => {
    const query = readinessQuery([pull(1), pull(23)]);
    expect(query).toContain("p1: pullRequest(number: 1)");
    expect(query).toContain("p23: pullRequest(number: 23)");
    expect(query).toContain(`compare(headRef: "${pull(23).head.sha}")`);
  });

  test("refuses anything that could change the query", () => {
    const head = { ref: "x", sha: '") { id }' };
    expect(() => readinessQuery([pull(1, { head })])).toThrow(GitHubError);
    expect(() => readinessQuery([pull(1.5)])).toThrow(GitHubError);
  });
});
