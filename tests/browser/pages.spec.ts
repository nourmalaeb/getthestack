import { RECORDED } from "../github";
import { expect, PATHS, test } from "./test";

const { owner, repo, merged, single, missing } = RECORDED;

test.describe("home", () => {
  const REPO_URL = `https://github.com/${owner}/${repo}`;

  for (const [input, path] of [
    [`${REPO_URL}/pull/${merged.pulls[1]}`, `${PATHS.merged}?focus=${merged.pulls[1]}`],
    [`${owner}/${repo}#${merged.pulls[1]}`, `${PATHS.merged}?focus=${merged.pulls[1]}`],
    [`${REPO_URL}/stack/${merged.stack}`, PATHS.merged],
    [`${REPO_URL}/tree/${merged.branch}`, `${PATHS.merged}?focus=${merged.pulls[1]}`],
    [`${owner}/${repo}`, `${PATHS.repo}/stacks`],
  ]) {
    test(`takes ${input}`, async ({ page }) => {
      await page.goto("/");
      await expect(page.getByRole("textbox")).toBeFocused();
      await page.keyboard.type(input);
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(path);
    });
  }

  test("says when it can't read something, and keeps it", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("textbox").fill("two words");
    await page.getByRole("button", { name: "Go" }).click();
    await expect(page.getByText("Couldn't read that.")).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveValue("two words");
  });
});

test("the files page labels each file with its layers", async ({ page }) => {
  await page.goto(PATHS.files);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Files changed");
  const file = page.locator("details").filter({ hasText: "stacks/[number]/page.tsx" }).first();
  for (const [i, number] of merged.pulls.entries()) {
    await expect(file.getByText(`${i + 1} · #${number}`)).toBeVisible();
  }
  const withPatch = page.locator("details:has(pre)").first();
  const patch = withPatch.locator("pre");
  await expect(patch).toBeVisible();
  await withPatch.locator("summary").click();
  await expect(patch).toBeHidden();
});

test("the list of stacks, by state and author", async ({ page }) => {
  await page.goto(PATHS.list);
  const states = page.getByRole("navigation", { name: "Stack status" });
  const stack = page.getByRole("link", { name: "Fit the stack page's header into one stats line" });
  await expect(stack).toHaveAttribute("href", PATHS.merged);

  await states.getByRole("link", { name: "Open" }).click();
  await expect(states.getByRole("link", { name: "Open" })).toHaveAttribute("aria-current", "page");
  await expect(stack).toBeHidden();

  await states.getByRole("link", { name: "Closed" }).click();
  await expect(stack).toBeVisible();

  // The state is kept when filtering by author.
  await page.getByLabel("By").fill("someone-else");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/state=closed&author=someone-else/);
  await expect(page.getByText("No closed stacks with a pull request by @someone-else.")).toBeVisible();
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(stack).toBeVisible();
});

test("a pull request that isn't in a stack", async ({ page }) => {
  await page.goto(`${PATHS.repo}/pull/${single.pull}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Not part of a stack");
});

test.describe("what's missing is named", () => {
  for (const [what, path, message] of [
    [
      "stack",
      PATHS.missing,
      `${owner}/${repo} has no stack #${missing.number}, and no pull request with that number either.`,
    ],
    [
      "pull request",
      `${PATHS.repo}/pull/${missing.number}`,
      `${owner}/${repo} has no pull request #${missing.number}.`,
    ],
    ["repo", `/${owner}/${missing.repo}/stacks/1`, `${owner} has no public repo called ${missing.repo}.`],
    [
      "owner",
      `/${missing.owner}/${missing.repo}/stacks/1`,
      `There's no GitHub user or organization called ${missing.owner}.`,
    ],
    ["layer", PATHS.brokenStack, "Stack #9 exists, but pull request #404 in it couldn't be loaded."],
  ]) {
    test(what, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByText(message)).toBeVisible();
      await expect(page.getByRole("textbox")).toBeVisible();
    });
  }
});
