import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { pullField } from "@/lib/core/graphql";
import { version } from "../../cli/package.json";
import { answer, NOT_FOUND, type Overrides, RECORDED, REPO, REPOSITORY } from "../github";

const CLI = fileURLToPath(new URL("../../cli/dist/getthestack.mjs", import.meta.url));
const FAKE_GH = fileURLToPath(new URL("./bin", import.meta.url));

const { merged, open, single, missing } = RECORDED;
const [, middle] = merged.pulls;

/** A git repository to run in. It starts on the merged stack's branch. */
let folder: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: folder });

beforeAll(() => {
  execFileSync("pnpm", ["build:cli"], { stdio: "ignore" });
  folder = mkdtempSync(join(tmpdir(), "getthestack-"));
  git("init", "--quiet", "--initial-branch", merged.branch);
  const as = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
  git(...as, "commit", "--quiet", "--allow-empty", "--message", "First");
});

afterAll(() => rmSync(folder, { recursive: true, force: true }));

type Setup = {
  /** Whether the folder is in the recorded repository, as gh sees it. */
  inRepo?: boolean;
  loggedIn?: boolean;
  overrides?: Overrides;
  cwd?: string;
  path?: string;
};

/** Runs the built CLI with the fake gh first on PATH. */
function run(
  args: string[],
  {
    inRepo = true,
    loggedIn = true,
    overrides = {},
    cwd = folder,
    path = `${FAKE_GH}:${process.env.PATH}`,
  }: Setup = {},
) {
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: path,
    NODE: process.execPath,
    // Most of a run is starting the fake gh: this saves compiling it each time.
    NODE_COMPILE_CACHE: join(folder, ".git", "compile-cache"),
    FAKE_GH_REPO: inRepo ? REPOSITORY : "",
    FAKE_GH_LOGGED_OUT: loggedIn ? "" : "1",
    FAKE_GH_OVERRIDES: JSON.stringify(overrides),
  };
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd, env }, (error, stdout, stderr) => {
      resolve({ code: Number(error?.code ?? 0), stdout, stderr });
    });
  });
}

async function json(args: string[], setup?: Setup) {
  const { code, stdout, stderr } = await run([...args, "--json"], setup);
  expect(stderr).toBe("");
  expect(code).toBe(0);
  return JSON.parse(stdout);
}

/** A failure: one line on stderr, nothing on stdout, and exit code 1. */
async function failure(args: string[], setup?: Setup) {
  const { code, stdout, stderr } = await run(args, setup);
  expect(code).toBe(1);
  expect(stdout).toBe("");
  expect(stderr).toMatch(/^getthestack: .+\n$/);
  return stderr.slice("getthestack: ".length, -1);
}

// Each run starts a process for the CLI and one for every gh call.
vi.setConfig({ testTimeout: 30_000 });

describe.concurrent("targets", () => {
  const focused = { stacked: true, number: merged.stack, focus: { number: middle, position: 2 } };

  test.each([
    `https://github.com/${REPOSITORY}/pull/${middle}`,
    `https://getthestack.vercel.app/${REPOSITORY}/pull/${middle}`,
    `${REPOSITORY}#${middle}`,
    `https://github.com/${REPOSITORY}/tree/${merged.branch}`,
  ])("%s, from anywhere", async (target) => {
    expect(await json([target], { inRepo: false })).toMatchObject(focused);
  });

  test.each([
    `https://github.com/${REPOSITORY}/stack/${merged.stack}`,
    `${REPOSITORY}/stacks/${merged.stack}`,
  ])("%s", async (target) => {
    const stack = await json([target], { inRepo: false });
    expect(stack).toMatchObject({ number: merged.stack, focus: null });
    expect(stack).not.toHaveProperty("stacked");
  });

  test.each([String(middle), `#${middle}`, merged.branch])(
    "%s, in this repository or --repo",
    async (target) => {
      expect(await json([target])).toMatchObject(focused);
      expect(await json([target, "-R", REPOSITORY], { inRepo: false })).toMatchObject(focused);
    },
  );

  test("the current branch", async () => {
    expect(await json([])).toMatchObject(focused);
  });

  test("a pull request that isn't in a stack", async () => {
    expect(await json([String(single.pull)])).toMatchObject({
      stacked: false,
      pull_request: { number: single.pull },
    });
  });
});

describe.concurrent("options", () => {
  const OPEN = `${REPOSITORY}/stacks/${open.stack}`;

  test("Markdown by default", async () => {
    const { code, stdout } = await run([OPEN]);
    expect(code).toBe(0);
    expect(stdout).toMatch(`# Stack #${open.stack} · ${REPOSITORY}`);
    expect(stdout).toContain("### Description");
    expect(stdout).not.toContain("### Checks");
    expect(stdout).not.toContain("### Deployments");
  });

  test("--focus, --bodies, --checks and --deployments", async () => {
    const args = ["--focus", String(open.pulls[0]), "--bodies", "none", "--checks", "--deployments"];
    const { stdout } = await run([OPEN, ...args]);
    expect(stdout).toContain(`You are looking at #${open.pulls[0]}, layer 1 of 2 (bottom).`);
    expect(stdout).not.toContain("### Description");
    expect(stdout).toContain("### Checks");
    expect(stdout).toContain(`- Preview (live): https://${open.preview}`);
  });

  test("--fields and --threads", async () => {
    const { pull_requests } = await json([OPEN, "--fields", "number, threads", "--threads"]);
    expect(pull_requests).toEqual(open.pulls.map((number) => ({ number, threads: [] })));
  });

  test("--help and --version", async () => {
    expect((await run(["--help"])).stdout).toContain("Usage: getthestack [target] [options]");
    expect((await run(["--version"])).stdout).toBe(`${version}\n`);
  });
});

describe("GraphQL errors", () => {
  test("lose only the pull request they're about", async () => {
    const [bottom, top] = open.pulls;
    const query = open.pulls.map((n) => `${pullField(n)} { reviewThreads }`).join();
    const body = {
      ...(answer("/graphql", { query }).body as object),
      errors: [{ message: "Something went wrong", path: ["repository", `p${top}`] }],
    };
    const stack = await json([`${REPOSITORY}/stacks/${open.stack}`, "--fields", "number,checks"], {
      overrides: { "/graphql": { status: 200, body } },
    });
    expect(stack.pull_requests).toEqual([
      { number: bottom, checks: "success" },
      { number: top, checks: null },
    ]);
  });
});

describe("errors", () => {
  const unseen = "not found, or your gh login can't see it";

  test("a missing stack, pull request or branch", async () => {
    const number = missing.number;
    expect(await failure([`${REPOSITORY}/stacks/${number}`])).toBe(`Stack ${REPOSITORY}#${number} ${unseen}`);
    expect(await failure([String(number)])).toBe(`Pull request ${REPOSITORY}#${number} ${unseen}`);
    expect(await failure([missing.branch])).toBe(`No pull request from branch ${missing.branch}`);
  });

  test("a pull request missing from a stack is named", async () => {
    const overrides = { [`${REPO}/pulls/${middle}`]: NOT_FOUND };
    expect(await failure([`${REPOSITORY}/stacks/${merged.stack}`], { overrides })).toBe(
      `Pull request #${middle} in the stack not found`,
    );
  });

  test.each([
    [["--focus", "x"], 'focus must be a pull request number, not "x"'],
    [["--focus", "1"], "Pull request #1 isn't in this stack"],
    [["--bodies", "some"], "bodies must be one of none, first-paragraph, full"],
    [["--json", "--fields", "nope"], 'Unknown field "nope". Fields: position, number'],
    [["--nope"], "Unknown option '--nope'"],
    [["another"], "Give one target at most"],
  ])("%j", async (args, message) => {
    expect(await failure([`${REPOSITORY}/stacks/${merged.stack}`, ...args])).toContain(message);
  });

  test("not in a GitHub repository", async () => {
    expect(await failure(["12"], { inRepo: false })).toBe(
      "Not in a GitHub repository: give a URL or --repo owner/repo",
    );
    expect(await failure(["12", "--repo", "nope"])).toBe("--repo must be owner/repo");
  });

  test("not logged in, in gh's words", async () => {
    expect(await failure(["12"], { loggedIn: false })).toBe(
      "To get started with GitHub CLI, please run:  gh auth login",
    );
  });

  test("not on a branch", async () => {
    const message = "Not on a branch: give a pull request, stack or branch";
    expect(await failure([], { cwd: tmpdir() })).toBe(message);
    git("checkout", "--quiet", "--detach");
    expect(await failure([])).toBe(message);
    git("checkout", "--quiet", merged.branch);
  });

  test("no gh", async () => {
    const message = "Needs the GitHub CLI (gh): https://cli.github.com";
    expect(await failure([`${REPOSITORY}#1`], { path: "/nonexistent" })).toBe(message);
    expect(await failure(["12"], { path: "/nonexistent" })).toBe(message);
  });
});
