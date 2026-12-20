import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { diagnose } from "@/lib/diagnose";
import { getStack } from "@/lib/github";
import {
  loadBranch,
  loadLayerDiff,
  loadPull,
  loadPullDiff,
  loadStack,
  loadStackDiff,
  loadStackFiles,
  loadStacks,
  stackLines,
} from "@/lib/stack";
import { fixtureUrl, graphqlUrl, RECORDED } from "./github";

/*
 * Records the fixtures: runs the site's own loaders against GitHub and saves
 * every answer they get, so what's recorded is what the code asks for.
 *
 *   GITHUB_TOKEN=$(gh auth token) pnpm fixtures:record
 *
 * Run it again when the code needs something new, or to see in the diff how
 * GitHub's answers have changed.
 */

/** Longer patches are left out, as GitHub does for huge files. */
const MAX_PATCH = 10_000;

/** An answer without what the code never reads: most of it, and it changes daily. */
function slim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slim);
  if (!value || typeof value !== "object") return value;
  const object = value as Record<string, unknown>;
  // A user or a repository, wherever it is.
  if ("login" in object && "avatar_url" in object) return pick(object, ["login", "avatar_url", "html_url"]);
  if ("full_name" in object && "private" in object) return pick(object, ["full_name", "private"]);
  return Object.fromEntries(
    Object.entries(object)
      .filter(([key, v]) => {
        if (key === "patch") return String(v).length <= MAX_PATCH;
        // Commits have their authors' email addresses.
        if (/^(commits|base_commit|merge_base_commit)$/.test(key)) return typeof v !== "object";
        return !/^_links$|_url$/.test(key) || /^(html|avatar)_url$/.test(key);
      })
      .map(([key, v]) => [key, slim(v)]),
  );
}

function pick(object: Record<string, unknown>, keys: string[]) {
  return Object.fromEntries(keys.map((key) => [key, object[key]]));
}

function write(url: URL, value: unknown) {
  writeFileSync(url, `${JSON.stringify(value, null, 2)}\n`);
  console.log(url.pathname.split("/").at(-1));
}

const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const res = await realFetch(input, init);
  const { pathname, search } = new URL(String(input));
  const path = pathname + search;
  const accept = new Headers(init?.headers).get("accept") ?? "";
  const copy = res.clone();
  if (path === "/graphql") {
    const { query } = JSON.parse(String(init?.body));
    const answer = await copy.json();
    if (answer.errors) throw new Error(`GraphQL: ${JSON.stringify(answer.errors)}`);
    const url = graphqlUrl(query);
    const before = existsSync(url) ? JSON.parse(readFileSync(url, "utf8")) : {};
    write(url, { ...before, ...answer.data.repository });
  } else if (res.ok || res.status === 404) {
    const link = res.headers.get("link");
    const body = accept.endsWith(".diff") && res.ok ? await copy.text() : slim(await copy.json());
    write(fixtureUrl(path, accept), { status: res.status, ...(link ? { headers: { link } } : {}), body });
  } else {
    throw new Error(`${res.status} for ${path}: not recorded`);
  }
  return res;
};

const { owner, repo, merged, open, single, missing } = RECORDED;

async function notFound(load: Promise<unknown>) {
  const error = await load.then(() => null, (e) => e);
  if (error?.status !== 404) throw new Error("Expected a 404", { cause: error });
}

await stackLines(await loadStack(owner, repo, String(merged.stack)));
await loadStackFiles(owner, repo, String(merged.stack));
await loadStackDiff(owner, repo, String(merged.stack));
await loadLayerDiff(owner, repo, String(merged.stack), "2");
await loadPull(owner, repo, String(merged.pulls[1]));
await loadBranch(owner, repo, merged.branch);

await loadPull(owner, repo, String(single.pull));
await loadPullDiff(owner, repo, String(single.pull));
await loadBranch(owner, repo, single.branch);

await loadStacks(owner, repo, { state: "all", author: owner });

await notFound(loadStack(owner, repo, String(missing.number)));
await notFound(loadPull(owner, repo, String(missing.number)));
await notFound(loadBranch(owner, repo, missing.branch));
for (const missingIn of [owner, missing.owner]) {
  await notFound(loadPull(missingIn, missing.repo, "1"));
  await notFound(getStack(missingIn, missing.repo, 1));
  await diagnose(missingIn, missing.repo);
}

// Last: an open stack doesn't stay open, and tests need one. Once it's
// merged, what was recorded while it was open is kept. To record another,
// change RECORDED.open.
const before = fixtureUrl(`/repos/${owner}/${repo}/stacks/${open.stack}`, "");
const kept = existsSync(before) && readFileSync(before, "utf8");
if ((await getStack(owner, repo, open.stack)).open) {
  await stackLines(await loadStack(owner, repo, String(open.stack)));
} else if (kept) {
  writeFileSync(before, kept);
  console.log(`Stack ${open.stack} isn't open any more: kept what was recorded.`);
} else {
  throw new Error(`Stack ${open.stack} isn't open: choose another in tests/github.ts`);
}
