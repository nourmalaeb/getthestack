import { execFile } from "node:child_process";
import { parseArgs } from "node:util";
import { pullLookupToMarkdown, stackToMarkdown } from "../lib/core/markdown";
import { parseBodies, parseList, parsePositive } from "../lib/core/options";
import {
  loadBranch,
  loadPull,
  type LoadedStack,
  loadStack,
  type PullLookup,
  pullLookupToJson,
  type StackOptions,
  stackToJson,
} from "../lib/core/stack";
import { GitHubError, InvalidOption } from "../lib/core/types";
import { parseTargetParts, type Target } from "../lib/parse";
import { GhError, gh, ghSource } from "./gh-source";

const VERSION = "0.1.0";

const HELP = `getthestack: a GitHub stack of pull requests as Markdown or JSON, for
reading, reviewing or handing to an agent. Uses your gh login, so private
repositories work.

Usage: getthestack [target] [options]

Target (default: the current branch):
  https://github.com/o/r/pull/12       a pull request: its stack, focused on it
  https://github.com/o/r/stack/3       a stack
  https://github.com/o/r/tree/branch   the pull request from a branch
  o/r#12, o/r/stacks/3                 the same, shorter
  12, my-branch                        in the current repository (or --repo)
  getthestack URLs work too.

Options:
  --json                     JSON instead of Markdown
  --focus <pr>               the pull request you're looking at
  --bodies <none|first-paragraph|full>
                             how much of each description (default full)
  --fields <a,b,...>         JSON: keep only these fields of each pull request
  --threads                  list unresolved review threads
  --checks                   list each check, failing first
  --deployments              list deployments, e.g. preview URLs
  -R, --repo <owner/repo>    the repository for a bare number or branch
  -h, --help, --version
`;

async function main(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      json: { type: "boolean" },
      focus: { type: "string" },
      bodies: { type: "string" },
      fields: { type: "string" },
      threads: { type: "boolean" },
      checks: { type: "boolean" },
      deployments: { type: "boolean" },
      repo: { type: "string", short: "R" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.help) return process.stdout.write(HELP);
  if (values.version) return process.stdout.write(`${VERSION}\n`);
  if (positionals.length > 1) throw new InvalidOption("target", "Give one target at most");

  const options: StackOptions = {
    focus: parsePositive(values.focus, "focus"),
    bodies: parseBodies(values.bodies),
    fields: parseList(values.fields),
    threads: values.threads,
    checks: values.checks,
    deployments: values.deployments,
  };
  const target = await resolve(positionals[0], values.repo);
  const found = await lookUp(target).catch((e) => {
    // gh's own 404, not one of the loaders' (a missing layer, say), which
    // already say what's missing.
    if (e instanceof GhError && e.status === 404) {
      throw new GitHubError(404, `${describe(target)} not found, or your gh login can't see it`);
    }
    throw e;
  });
  const { owner, repo } = target;
  if (values.json) {
    const json =
      "loaded" in found
        ? stackToJson(found.loaded, options)
        : pullLookupToJson(owner, repo, found.lookup, options);
    process.stdout.write(JSON.stringify(json, null, 2) + "\n");
  } else {
    process.stdout.write(
      "loaded" in found
        ? stackToMarkdown(found.loaded, options)
        : pullLookupToMarkdown(owner, repo, found.lookup, options),
    );
  }
}

/** What to look up: a URL or reference, a bare number or branch, or the current branch. */
async function resolve(input: string | undefined, repoFlag: string | undefined): Promise<Target> {
  const parsed = input && parseTargetParts(input);
  if (parsed) return parsed;
  // Both only if needed, and at once.
  const [name, branch] = await Promise.all([
    repoFlag ?? currentRepo(),
    input ?? currentBranch(),
  ]);
  const [owner, repo] = name.split("/");
  if (!owner || !repo) throw new InvalidOption("repo", "--repo must be owner/repo");
  if (/^#?\d+$/.test(branch)) return { kind: "pull", owner, repo, number: branch.replace("#", "") };
  return { kind: "branch", owner, repo, branch };
}

async function currentRepo() {
  try {
    return (await gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"])).trim();
  } catch (e) {
    // Anything else, such as gh not being logged in, is for gh to explain.
    if (!(e instanceof GhError && /not a git repository|git remotes/.test(e.message))) throw e;
    throw new InvalidOption("repo", "Not in a GitHub repository: give a URL or --repo owner/repo");
  }
}

async function currentBranch() {
  const branch = await git(["rev-parse", "--abbrev-ref", "HEAD"]).then(
    (out) => out.trim(),
    () => "",
  );
  if (!branch || branch === "HEAD") {
    throw new InvalidOption("target", "Not on a branch: give a pull request, stack or branch");
  }
  return branch;
}

function git(args: string[]) {
  return new Promise<string>((done, fail) =>
    execFile("git", args, (error, stdout) => (error ? fail(error) : done(stdout))),
  );
}

function describe(target: Target) {
  const where = `${target.owner}/${target.repo}`;
  if (target.kind === "branch") return `Branch ${target.branch} in ${where}`;
  return `${target.kind === "stack" ? "Stack" : "Pull request"} ${where}#${target.number}`;
}

type Found = { loaded: LoadedStack } | { lookup: PullLookup };

/** A stack, or a pull request and its stack if it has one. */
async function lookUp(target: Target): Promise<Found> {
  const { owner, repo } = target;
  if (target.kind === "branch") {
    return { lookup: await loadBranch(ghSource, owner, repo, target.branch) };
  }
  if (target.kind === "pull") {
    return { lookup: await loadPull(ghSource, owner, repo, target.number) };
  }
  return { loaded: await loadStack(ghSource, owner, repo, target.number) };
}

main(process.argv.slice(2)).catch((e: Error & { code?: string }) => {
  // Expected failures get one line; anything else is a bug and keeps its stack.
  if (e instanceof GitHubError || e instanceof InvalidOption || e.code?.startsWith("ERR_PARSE_ARGS")) {
    process.stderr.write(`getthestack: ${e.message}\n`);
    process.exit(1);
  }
  throw e;
});
