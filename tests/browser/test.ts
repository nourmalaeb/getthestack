import { test as base } from "@playwright/test";
import { RECORDED } from "../github";

export { expect } from "@playwright/test";

/** Pages only reach this site: avatars and other outside images are blocked. */
export const test = base.extend({
  page: async ({ page, baseURL }, provide) => {
    await page.route(
      (url) => url.origin !== baseURL,
      (route) => route.abort(),
    );
    await provide(page);
  },
});

const site = `/${RECORDED.owner}/${RECORDED.repo}`;

/** Where things are. See github.mjs for the ones made by hand. */
export const PATHS = {
  repo: site,
  merged: `${site}/stacks/${RECORDED.merged.stack}`,
  open: `${site}/stacks/${RECORDED.open.stack}`,
  list: `${site}/stacks?state=all`,
  files: `${site}/stacks/${RECORDED.merged.stack}/files`,
  busy: "/made/stacks/stacks/7",
  tall: "/made/stacks/stacks/8",
  brokenStack: "/made/stacks/stacks/9",
  old: "/made/old/stacks/1",
  limited: "/made/limited/stacks/1",
  missing: `${site}/stacks/${RECORDED.missing.number}`,
};
