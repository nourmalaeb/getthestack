import { describe, expect, test } from "vitest";
import { RECORDED, REPOSITORY } from "../github";

/*
 * Whether the deployed site works: its GitHub App, its cache and Vercel, with
 * real data. Runs after each production deploy and daily (see
 * .github/workflows/smoke.yml). SITE_URL points it at another deployment.
 */

const SITE = process.env.SITE_URL || "https://getthestack.vercel.app";

const { owner, repo, merged } = RECORDED;
const site = `/${REPOSITORY}`;
const STACK = `${site}/stacks/${merged.stack}`;
const [, middle] = merged.pulls;

const request = (path: string, headers?: Record<string, string>) =>
  fetch(SITE + path, { headers, redirect: "manual" });

async function get(path: string, type: string) {
  const res = await request(path);
  expect(res.status, path).toBe(200);
  expect(res.headers.get("content-type"), path).toContain(type);
  return res;
}

const json = async (path: string) => (await get(path, "application/json")).json();

async function expectRedirect(path: string, to: string) {
  const res = await request(path);
  expect(res.status, path).toBe(307);
  expect(new URL(res.headers.get("location") ?? "", SITE).href).toBe(SITE + to);
}

describe("pages", () => {
  // #72: for a day, every one of these said "Not part of a stack".
  test("a pull request goes to its stack", async () => {
    await expectRedirect(`${site}/pull/${middle}`, `${STACK}?focus=${middle}`);
  });

  test("the home page's form finds it too", async () => {
    await expectRedirect(`/go?q=${owner}/${repo}%23${middle}`, `${site}/pull/${middle}`);
  });

  test("a stack shows its layers", async () => {
    const html = await (await get(STACK, "text/html")).text();
    for (const number of merged.pulls) {
      expect(html).toContain(`https://github.com/${owner}/${repo}/pull/${number}`);
    }
  });

  test("a stack's link preview is an image", async () => {
    const html = await (await get(STACK, "text/html")).text();
    const image = html.match(/property="og:image" content="([^"]+)"/)?.[1];
    expect(image).toBeTruthy();
    const { pathname, search } = new URL(image ?? "");
    const bytes = await (await get(pathname + search, "image/png")).arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(10_000);
  });

  test("the other pages load", async () => {
    await get("/", "text/html");
    await get(`${STACK}/files`, "text/html");
    await get(`${site}/stacks?state=all`, "text/html");
  });
});

describe("data", () => {
  const expected = { owner, repo, number: merged.stack, open: false, base: "main" };

  test("a stack and a pull request as JSON", async () => {
    const stack = await json(`${STACK}.json`);
    expect(stack).toMatchObject(expected);
    expect(stack.pull_requests.map((p: { number: number }) => p.number)).toEqual(merged.pulls);
    expect(await json(`${site}/pull/${middle}.json`)).toMatchObject({
      ...expected,
      stacked: true,
      focus: { number: middle, position: 2 },
    });
  });

  test("both as Markdown", async () => {
    for (const path of [`${STACK}.md`, `${site}/pull/${middle}.md`]) {
      expect(await (await get(path, "text/markdown")).text()).toContain(`# Stack #${merged.stack}`);
    }
  });

  test("an ETag, and a 304 for it", async () => {
    // The body says when its data was fetched, so a refetch between the two
    // requests changes the ETag. Then the retry settles it.
    const etag = (await get(`${STACK}.json`, "application/json")).headers.get("etag") ?? "";
    expect(etag).toMatch(/^(W\/)?"/);
    expect((await request(`${STACK}.json`, { "If-None-Match": etag })).status).toBe(304);
  });

  test("diffs", async () => {
    for (const path of [`${STACK}.diff`, `${STACK}/2.diff`, `${site}/pull/${middle}.diff`]) {
      expect(await (await get(path, "text/plain")).text()).toMatch(/^diff --git /);
    }
  });

  test("the list of stacks, with titles", async () => {
    const { stacks } = await json(`${site}/stacks.json`);
    const found = stacks.find((s: { number: number }) => s.number === merged.stack);
    // Titles come from GraphQL, which needs the app's token.
    expect(found).toMatchObject({ status: "merged", title: expect.any(String) });
  });

  test("llms.txt", async () => {
    expect(await (await get("/llms.txt", "text/plain")).text()).toContain("# getthestack");
  });
});

// Without the permission, the site shows no checks rather than an error. Only
// open pull requests have them, so this needs a repository that always has some.
test("the GitHub App can read checks", async () => {
  const { stacks } = await json("/vercel/next.js/stacks.json?state=open");
  expect(stacks.length).toBeGreaterThan(0);
  const query = "checks=1&deployments=1&bodies=none";
  for (const { number } of stacks.slice(0, 5)) {
    const { pull_requests } = await json(`/vercel/next.js/stacks/${number}.json?${query}`);
    if (pull_requests.some((p: { check_runs: unknown[] | null }) => p.check_runs?.length)) return;
  }
  expect.fail("None of vercel/next.js's five newest open stacks has a check");
});
