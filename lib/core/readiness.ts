import { pullField, pullNodes, type RepositoryResponse, repositoryQuery } from "./graphql";
import {
  type Check,
  type Deployment,
  GitHubError,
  type PullRequest,
  type Readiness,
} from "./types";

/*
 * The GraphQL query for pull requests' merge state, and what its answer
 * means. Shared by every source: the site sends it with its app token, the
 * CLI through `gh api graphql`.
 */

type GraphQLContext =
  | { __typename: "CheckRun"; name: string; status: string; conclusion: string | null; detailsUrl: string | null }
  | { __typename: "StatusContext"; context: string; state: string; targetUrl: string | null };

type GraphQLCommit = {
  statusCheckRollup: { state: string } | null;
  // The rollup again, for its checks. Its own field, so a token that can't
  // read them still gets the rollup's state (see OPTIONAL).
  checkList: { contexts: { totalCount: number; nodes: (GraphQLContext | null)[] } } | null;
  deployments: {
    nodes: ({
      environment: string | null;
      createdAt: string;
      latestStatus: { state: string; environmentUrl: string | null; logUrl: string | null } | null;
    } | null)[];
  } | null;
};

type GraphQLPull = {
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  commits: { nodes: { commit: GraphQLCommit }[] };
  baseRef: { compare: { behindBy: number } | null } | null;
  comments: { nodes: { author: { login: string } | null; body: string }[] };
  reviewThreads: {
    nodes: {
      isResolved: boolean;
      path: string;
      line: number | null;
      comments: { nodes: { author: { login: string } | null; body: string; url: string }[] };
    }[];
  };
};

const CHECKS: Record<string, Readiness["checks"]> = {
  SUCCESS: "success",
  FAILURE: "failure",
  ERROR: "failure",
  PENDING: "pending",
  EXPECTED: "pending",
};

/** A commit status's state. */
const STATUS: Record<string, Check["result"]> = {
  SUCCESS: "success",
  FAILURE: "failure",
  ERROR: "failure",
  PENDING: "pending",
  EXPECTED: "pending",
};

/** A finished check run's conclusion. */
const CONCLUSION: Record<string, Check["result"]> = {
  SUCCESS: "success",
  FAILURE: "failure",
  TIMED_OUT: "failure",
  STARTUP_FAILURE: "failure",
  ACTION_REQUIRED: "failure",
  CANCELLED: "cancelled",
  SKIPPED: "skipped",
  NEUTRAL: "neutral",
  STALE: "neutral",
};

/** Failing checks first: they're what needs looking at. */
const RESULT_ORDER: Check["result"][] = [
  "failure",
  "pending",
  "cancelled",
  "success",
  "neutral",
  "skipped",
];

const DEPLOYMENT: Record<string, Deployment["state"]> = {
  SUCCESS: "success",
  FAILURE: "failure",
  ERROR: "failure",
  INACTIVE: "inactive",
  DESTROYED: "inactive",
};

const REVIEW: Record<NonNullable<GraphQLPull["reviewDecision"]>, Readiness["review_decision"]> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  REVIEW_REQUIRED: "review_required",
};

const MERGEABLE: Record<GraphQLPull["mergeable"], Readiness["mergeable"]> = {
  MERGEABLE: "mergeable",
  CONFLICTING: "conflicting",
  UNKNOWN: "unknown",
};

/**
 * Fields a token may not be allowed to read (a GitHub App without the checks
 * or deployments permission). Their errors leave them empty rather than
 * losing the pull request's whole merge state.
 */
const OPTIONAL = new Set(["checkList", "deployments"]);

/** The answer to readinessQuery. */
export type ReadinessResponse = RepositoryResponse<GraphQLPull>;

/**
 * One query for CI, review and merge state of all of `pulls`. It takes
 * $owner and $repo as variables.
 */
export function readinessQuery(pulls: PullRequest[]) {
  // Numbers and SHAs come from GitHub, but they're written into the query,
  // so check them.
  const fields = pulls.map(({ number, head: { sha } }) => {
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new GitHubError(502, `Unexpected pull request ${number}`);
    return `${pullField(number)} {
      mergeable
      reviewDecision
      commits(last: 1) {
        nodes {
          commit {
            statusCheckRollup { state }
            checkList: statusCheckRollup {
              contexts(first: 100) {
                totalCount
                nodes {
                  __typename
                  ... on CheckRun { name status conclusion detailsUrl }
                  ... on StatusContext { context state targetUrl }
                }
              }
            }
            deployments(last: 5) {
              nodes { environment createdAt latestStatus { state environmentUrl logUrl } }
            }
          }
        }
      }
      baseRef { compare(headRef: "${sha}") { behindBy } }
      # Vercel's bot comment has the branch's preview URL; it comes early.
      comments(first: 5) { nodes { author { login } body } }
      reviewThreads(first: 100) {
        nodes {
          isResolved
          path
          line
          comments(first: 1) { nodes { author { login } body url } }
        }
      }
    }`;
  });
  return repositoryQuery(fields);
}

/** Readiness for each of `pulls`, by number, from readinessQuery's answer. */
export function parseReadiness(res: ReadinessResponse, pulls: PullRequest[], fetchedAt?: string) {
  const errors = res.errors?.filter((e) => !e.path?.some((key) => OPTIONAL.has(String(key))));
  const node = pullNodes({ ...res, errors });
  const readiness = new Map<number, Readiness>();
  for (const { number } of pulls) {
    const pr = node(number);
    if (!pr) continue;
    const commit = pr.commits.nodes[0]?.commit;
    const rollup = commit?.statusCheckRollup;
    const compare = pr.baseRef?.compare;
    const contexts = commit?.checkList?.contexts;
    readiness.set(number, {
      checks: rollup ? (CHECKS[rollup.state] ?? "pending") : "none",
      review_decision: pr.reviewDecision ? (REVIEW[pr.reviewDecision] ?? null) : null,
      mergeable: MERGEABLE[pr.mergeable] ?? "unknown",
      needs_rebase: compare ? compare.behindBy > 0 : null,
      threads: pr.reviewThreads.nodes.flatMap(({ isResolved, path, line, comments }) => {
        const first = comments.nodes[0];
        if (isResolved || !first) return [];
        return [{ path, line, author: first.author?.login ?? null, body: first.body, url: first.url }];
      }),
      check_runs: sortChecks((contexts?.nodes ?? []).flatMap((c) => (c ? [toCheck(c)] : []))),
      checks_total: contexts?.totalCount ?? 0,
      deployments: latestDeployments(
        commit?.deployments?.nodes ?? [],
        vercelPreviews(pr.comments.nodes),
      ),
      fetched_at: fetchedAt,
    });
  }
  return readiness;
}

function toCheck(context: GraphQLContext): Check {
  if (context.__typename === "StatusContext") {
    const { context: name, state, targetUrl } = context;
    return { name, result: STATUS[state] ?? "pending", url: targetUrl };
  }
  const { name, status, conclusion, detailsUrl } = context;
  const result =
    status === "COMPLETED" && conclusion ? (CONCLUSION[conclusion] ?? "neutral") : "pending";
  return { name, result, url: detailsUrl };
}

/** Failing first, then by name. */
function sortChecks(checks: Check[]) {
  const rank = (c: Check) => RESULT_ORDER.indexOf(c.result);
  return checks.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/**
 * The newest deployment to each environment, newest first. `previews` are
 * Vercel's branch URLs, by project, to use instead of a deployment's own.
 */
function latestDeployments(
  nodes: NonNullable<GraphQLCommit["deployments"]>["nodes"],
  previews: Map<string, string>,
) {
  const byEnvironment = new Map<string, Deployment>();
  // GitHub lists them oldest first.
  for (const d of nodes.toReversed()) {
    if (!d?.environment || byEnvironment.has(d.environment)) continue;
    const status = d.latestStatus;
    const url = status?.environmentUrl || null;
    byEnvironment.set(d.environment, {
      environment: d.environment,
      state: status ? (DEPLOYMENT[status.state] ?? "pending") : "pending",
      url: (url && branchPreview(d.environment, url, previews)) ?? url,
      deployment_url: url,
      log_url: status?.logUrl || null,
      created_at: d.createdAt,
    });
  }
  return [...byEnvironment.values()];
}

/**
 * Vercel's branch preview URLs, by project name, from its bot's comment. The
 * comment carries them as base64 JSON in a hidden `[vc]: #id:data` link
 * definition; deployments only have each deployment's own URL.
 */
function vercelPreviews(comments: GraphQLPull["comments"]["nodes"]) {
  const previews = new Map<string, string>();
  const comment = comments.find((c) => c.author?.login === "vercel");
  const data = comment?.body.match(/^\[vc\]: #[^:\s]*:([A-Za-z0-9+/=]+)/m)?.[1];
  if (!data) return previews;
  try {
    const { projects } = JSON.parse(atob(data)) as {
      projects?: { name?: unknown; previewUrl?: unknown }[];
    };
    for (const { name, previewUrl } of projects ?? []) {
      if (typeof name === "string" && typeof previewUrl === "string" && previewUrl) {
        previews.set(name, previewUrl.startsWith("https://") ? previewUrl : `https://${previewUrl}`);
      }
    }
  } catch {
    // Vercel changed its format: keep the deployments' own URLs.
  }
  return previews;
}

/**
 * The branch URL for a Vercel preview, or null. With several projects in a
 * repo, Vercel names the environment after the project ("Preview – api"), and
 * its comment may list only some of them. Plain "Preview" means there's one.
 */
function branchPreview(environment: string, url: string, previews: Map<string, string>) {
  if (!URL.parse(url)?.hostname.endsWith(".vercel.app")) return null;
  const [kind, project] = environment.split(" – ");
  if (kind !== "Preview") return null;
  if (project) return previews.get(project) ?? null;
  return previews.size === 1 ? [...previews.values()][0] : null;
}
