import { describe, expect, test } from "vitest";
import type { PullRequest } from "@/lib/core/types";
import { BAR_GAP, BAR_WIDTH, runs } from "@/lib/og";
import { closed, merged, pull } from "../build";

const STATUSES: Partial<PullRequest>[] = [merged, closed, { draft: true }, {}];

/** The bar's whole width, gaps included. */
function width(segments: { width: number }[]) {
  return segments.reduce((n, s) => n + s.width, 0) + BAR_GAP * (segments.length - 1);
}

/** `count` pull requests, each with the status `pick` chooses for it. */
const layers = (count: number, pick: (i: number) => number) =>
  Array.from({ length: count }, (_, i) => pull(i + 1, STATUSES[pick(i) % STATUSES.length]));

describe("the merge bar's runs", () => {
  test.each<[string, (i: number) => number]>([
    ["one status", () => 0],
    ["two halves", (i) => (i < 9 ? 0 : 3)],
    ["alternating statuses", (i) => i],
    ["uneven statuses", (i) => (i * i) % 7],
  ])("fill the bar exactly, at any height: %s", (_, pick) => {
    for (let count = 1; count <= 250; count++) {
      const segments = runs(layers(count, pick));
      expect(width(segments), `${count} layers`).toBe(BAR_WIDTH);
      expect(Math.min(...segments.map((s) => s.width)), `${count} layers`).toBeGreaterThanOrEqual(4);
    }
  });

  test("join neighbours of one status, sized by how many", () => {
    const segments = runs(layers(40, (i) => (i < 30 ? 0 : 3)));
    expect(segments.map((s) => s.status)).toEqual(["merged", "open"]);
    expect(segments[0].width).toBeGreaterThan(segments[1].width);
  });

  test("are one per status when they'd be too many to see", () => {
    expect(runs(layers(100, (i) => i)).map((s) => s.status)).toEqual(["merged", "closed", "draft", "open"]);
  });
});
