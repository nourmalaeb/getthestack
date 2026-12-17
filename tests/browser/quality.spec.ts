import AxeBuilder from "@axe-core/playwright";
import { RECORDED } from "../github";
import { expect, PATHS, test } from "./test";

/** What axe finds wrong, as text: each rule and the elements that break it. */
async function problems(axe: AxeBuilder) {
  const { violations } = await axe.analyze();
  return violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join("\n")}`);
}

/** Every kind of page, and the stack page with each state a card can show. */
const PAGES = {
  home: "/",
  "home with an error": "/?error=x",
  "a merged stack": `${PATHS.merged}?focus=${RECORDED.merged.pulls[1]}`,
  "an open stack": PATHS.open,
  "a blocked stack": PATHS.busy,
  "a tall stack": PATHS.tall,
  "a stack's files": PATHS.files,
  "a list of stacks": PATHS.list,
  "a missing stack": PATHS.missing,
};

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`accessibility, ${colorScheme}`, () => {
    test.use({ colorScheme });

    for (const [name, path] of Object.entries(PAGES)) {
      test(name, async ({ page }) => {
        await page.goto(path);
        expect(await problems(new AxeBuilder({ page }))).toEqual([]);
      });
    }

    test("every tab of a card", async ({ page }) => {
      await page.goto(PATHS.busy);
      const card = page.locator("#layer-2");
      for (const name of ["Description", "Previews", "Checks", "Threads"]) {
        await card.getByRole("button", { name }).click();
        expect(await problems(new AxeBuilder({ page }).include("#layer-2")), name).toEqual([]);
      }
    });
  });
}

for (const width of [320, 390, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const [name, path] of Object.entries(PAGES)) {
      test(`${name} doesn't scroll sideways`, async ({ page }) => {
        await page.goto(path);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      });
    }

    test("neither does any tab of a card", async ({ page }) => {
      await page.goto(PATHS.busy);
      for (const name of ["Description", "Previews", "Checks", "Threads"]) {
        await page.locator("#layer-2").getByRole("button", { name }).click();
        const scrolled = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrolled, name).toBeLessThanOrEqual(width);
      }
    });

    test("sixty layers all show in the merge bar", async ({ page }) => {
      await page.goto(PATHS.tall);
      const segments = page.getByText("merged", { exact: false }).locator("span.h-1");
      await expect(segments).toHaveCount(60);
      const widths = await segments.evaluateAll((all) => all.map((s) => s.getBoundingClientRect().width));
      expect(Math.min(...widths)).toBeGreaterThanOrEqual(4);
      expect(Math.max(...widths)).toBeLessThanOrEqual(10);
    });
  });
}
