import type { Page } from "@playwright/test";
import { RECORDED } from "../github";
import { expect, PATHS, test } from "./test";

const { merged, open } = RECORDED;
const [, middle] = merged.pulls;

/** Each layer's card, as listed. */
const cards = (page: Page) => page.getByRole("main").locator("ol > li[id^=layer-]");
const ids = (page: Page) => cards(page).evaluateAll((all) => all.map((card) => card.id));

test("a card for each layer, top first, then the base branch", async ({ page }) => {
  await page.goto(PATHS.merged);
  await expect(page).toHaveTitle(`Stack #${merged.stack} · ${RECORDED.owner}/${RECORDED.repo}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Stack #${merged.stack}`);
  expect(await ids(page)).toEqual(["layer-3", "layer-2", "layer-1"]);
  const bottom = cards(page).last();
  await expect(bottom).toContainText("Fit the stack page's header into one stats line");
  await expect(bottom).toContainText(`#${merged.pulls[0]}`);
  await expect(bottom).toContainText("Merged");
});

test("reversing the order is remembered", async ({ page }) => {
  await page.goto(PATHS.merged);
  await page.getByRole("button", { name: "Reverse order" }).click();
  const upwards = ["layer-1", "layer-2", "layer-3"];
  expect(await ids(page)).toEqual(upwards);
  await expect(page.getByText("Bottom of the stack first")).toBeVisible();
  await page.goto(PATHS.open);
  await expect.poll(() => ids(page)).toEqual(["layer-1", "layer-2"]);
  await page.getByRole("button", { name: "Reverse order" }).click();
  expect(await ids(page)).toEqual(["layer-2", "layer-1"]);
});

test("the saved order is right before React loads", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stack-order", "bottom-up"));
  // Without its scripts, the page stays as the server sent it.
  await page.route("**/_next/static/**/*.js", (route) => route.abort());
  await page.goto(PATHS.merged);
  const top = async (n: number) => (await page.locator(`#layer-${n}`).boundingBox())?.y ?? 0;
  expect(await top(1)).toBeLessThan(await top(3));
});

test("a pull request's URL marks its card", async ({ page }) => {
  await page.goto(`${PATHS.repo}/pull/${middle}`);
  await expect(page).toHaveURL(`${PATHS.merged}?focus=${middle}`);
  const marked = page.locator("[aria-current=true]");
  await expect(marked).toHaveCount(1);
  await expect(marked).toContainText(`#${middle}`);
  await expect(marked).toContainText("You came from here");
});

test("the copy buttons", async ({ page }) => {
  await page.goto(`${PATHS.merged}?focus=${middle}`);
  const copy = async (name: string) => {
    await page.getByRole("button", { name }).click();
    await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    await expect(page.getByRole("button", { name })).toBeVisible();
    return text;
  };
  const markdown = new URL(`${PATHS.merged}.md?focus=${middle}`, page.url()).href;
  expect(await copy("Copy link")).toBe(markdown);
  expect(await copy("Copy markdown")).toContain(`You are looking at #${middle}, layer 2 of 3.`);
  expect(await copy("Copy checkout")).toBe(
    `gh stack checkout https://github.com/${RECORDED.owner}/${RECORDED.repo}/pull/${merged.pulls[2]}`,
  );
});

test("refreshing fetches from GitHub again", async ({ page }) => {
  await page.goto(PATHS.old);
  await expect(page.getByText("1 h ago")).toBeVisible();
  const title = page.getByRole("heading", { level: 2 });
  const before = (await title.textContent()) ?? "";
  expect(before).toMatch(/^Request \d+$/);
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(title).not.toHaveText(before);
  await expect(title).toHaveText(/^Request \d+$/);
  await expect(page.getByRole("button", { name: "Refresh" })).toBeEnabled();
});

test.describe("card tabs", () => {
  const tabs = (page: Page, layer: number) =>
    page.locator(`#layer-${layer}`).getByRole("group", { name: "Details" });

  test("open, switch and close", async ({ page }) => {
    await page.goto(PATHS.open);
    const card = page.locator("#layer-1");
    const description = tabs(page, 1).getByRole("button", { name: "Description" });
    const previews = tabs(page, 1).getByRole("button", { name: /^Previews/ });
    const heading = card.getByText("First layer of the");
    const link = card.getByRole("link", { name: "getthestack-git-tests-runner-nrmlb.vercel.app" });

    await expect(description).toHaveAttribute("aria-expanded", "false");
    await expect(heading).toBeHidden();
    await description.click();
    await expect(description).toHaveAttribute("aria-expanded", "true");
    await expect(heading).toBeVisible();

    await previews.click();
    await expect(description).toHaveAttribute("aria-expanded", "false");
    await expect(heading).toBeHidden();
    await expect(link).toBeVisible();
    await expect(card.getByRole("link", { name: "This commit" })).toBeVisible();

    await previews.click();
    await expect(previews).toHaveAttribute("aria-expanded", "false");
    await expect(link).toBeHidden();
    expect(open.pulls).toHaveLength(await cards(page).count());
  });

  test("show only what there is", async ({ page }) => {
    await page.goto(PATHS.busy);
    const names = (layer: number) => tabs(page, layer).getByRole("button").allTextContents();
    expect(await names(1)).toEqual(["Description"]);
    expect(await names(2)).toEqual(["Description", "Previews1", "Checks1201 failing", "Threads1"]);
    await expect(tabs(page, 3)).toHaveCount(0);
  });

  test("list what needs attention", async ({ page }) => {
    await page.goto(PATHS.busy);
    const card = page.locator("#layer-2");
    await tabs(page, 2).getByRole("button", { name: /^Checks/ }).click();
    await expect(card.getByRole("listitem").first()).toContainText("Failed");
    await expect(card.getByRole("link", { name: "117 more on GitHub" })).toBeVisible();
    await tabs(page, 2).getByRole("button", { name: /^Threads/ }).click();
    await expect(card.getByRole("listitem")).toContainText("Rename this?\n[Code]");
    await tabs(page, 2).getByRole("button", { name: /^Previews/ }).click();
    await expect(card.getByRole("listitem")).toContainText("Failed");
    await expect(card.getByRole("link", { name: "Log" })).toBeVisible();
  });
});

test("a blocked stack says why, and links to the layer", async ({ page }) => {
  await page.goto(PATHS.busy);
  await page.getByRole("link", { name: /^#2, layer 2, can't merge yet: CI is failing/ }).click();
  await expect(page).toHaveURL(/#layer-2$/);
  const card = page.locator("#layer-2");
  for (const state of ["CI failing", "Changes requested", "1 open thread", "Conflicts", "Needs rebase"]) {
    await expect(card.getByText(state, { exact: true })).toBeVisible();
  }
});
