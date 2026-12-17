import { execFile } from "node:child_process";
import { parseReadiness, readinessQuery, type ReadinessResponse } from "../lib/core/readiness";
import { assertRepo } from "../lib/core/repo";
import { pullStack } from "../lib/core/stack";
import {
  GitHubError,
  InvalidOption,
  type PullRequest,
  type Stack,
  type StackSource,
} from "../lib/core/types";

/** Pull request bodies can be long, and a stack has several. */
const MAX_BUFFER = 64 * 1024 * 1024;

/** gh failed. `stdout` is what it printed anyway, e.g. a GraphQL answer with errors. */
export class GhError extends GitHubError {
  constructor(
    status: number,
    message: string,
    public stdout: string,
  ) {
    super(status, message);
  }
}

/** Runs gh, failing with a GhError carrying its HTTP status if it gives one. */
export function gh(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return reject(new InvalidOption("gh", "Needs the GitHub CLI (gh): https://cli.github.com"));
      }
      // gh api: "gh: Not Found (HTTP 404)"
      const status = Number(stderr.match(/\(HTTP (\d{3})\)/)?.[1] ?? 502);
      reject(new GhError(status, stderr.trim().replace(/^gh: /, "") || error.message, stdout));
    });
  });
}

async function api<T>(path: string, accept = "application/vnd.github+json"): Promise<T> {
  return JSON.parse(await gh(["api", path, "-H", `Accept: ${accept}`]));
}

const now = () => new Date().toISOString();

/**
 * GitHub through the user's own gh login, so private repositories work too:
 * the token never leaves their machine.
 */
export const ghSource: StackSource = {
  async getStack(owner, repo, number) {
    assertRepo(owner, repo);
    const stack = await api<Stack>(`/repos/${owner}/${repo}/stacks/${number}`);
    return { ...stack, fetched_at: now() };
  },

  async getPull(owner, repo, number) {
    assertRepo(owner, repo);
    // full+json adds body_html alongside the raw Markdown body.
    const pr = await api<PullRequest>(
      `/repos/${owner}/${repo}/pulls/${number}`,
      "application/vnd.github.full+json",
    );
    return { ...pr, fetched_at: now() };
  },

  async findPullStack(owner, repo, number) {
    assertRepo(owner, repo);
    // The pull request itself doesn't say.
    const path = `/repos/${owner}/${repo}/stacks?pull_request=${number}`;
    try {
      return pullStack(await api<Stack[]>(path), number, now());
    } catch (e) {
      // A repo with no stacks.
      if (e instanceof GhError && e.status === 404) return pullStack([], number);
      throw e;
    }
  },

  async getBranchPulls(owner, repo, branch, state) {
    assertRepo(owner, repo);
    const head = encodeURIComponent(`${owner}:${branch}`);
    const pulls = await api<{ number: number }[]>(
      `/repos/${owner}/${repo}/pulls?head=${head}&state=${state}&sort=created&direction=desc&per_page=10`,
    );
    return { pulls: pulls.map(({ number }) => ({ number })), fetched_at: now() };
  },

  async getReadiness(owner, repo, pulls) {
    assertRepo(owner, repo);
    const args = ["api", "graphql", "-f", `query=${readinessQuery(pulls)}`];
    args.push("-f", `owner=${owner}`, "-f", `repo=${repo}`);
    // gh exits non-zero when the answer has errors, but still prints it, and
    // it can hold partial data worth reading.
    const out = await gh(args).catch((e) => {
      if (e instanceof GhError && e.stdout.trim()) return e.stdout;
      throw e;
    });
    return parseReadiness(JSON.parse(out) as ReadinessResponse, pulls, now());
  },
};
