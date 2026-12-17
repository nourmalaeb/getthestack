import { test as base } from "@playwright/test";
import { RECORDED, REPOSITORY } from "../github";
import { MADE } from "./made";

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

const site = `/${REPOSITORY}`;
const made = `/${MADE.owner}/${MADE.stacks.repo}/stacks`;

/** Where things are. See made.ts for the ones made by hand. */
export const PATHS = {
  repo: site,
  merged: `${site}/stacks/${RECORDED.merged.stack}`,
  open: `${site}/stacks/${RECORDED.open.stack}`,
  list: `${site}/stacks?state=all`,
  files: `${site}/stacks/${RECORDED.merged.stack}/files`,
  busy: `${made}/${MADE.stacks.busy}`,
  tall: `${made}/${MADE.stacks.tall}`,
  brokenStack: `${made}/${MADE.stacks.broken}`,
  old: `/${MADE.owner}/${MADE.old.repo}/stacks/${MADE.old.stack}`,
  missing: `${site}/stacks/${RECORDED.missing.number}`,
};
