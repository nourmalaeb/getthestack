import { describe, expect, test } from "vitest";
import {
  describeBlocker,
  findBlocker,
  findFocus,
  lookupFocus,
  pullStack,
  pullStatus,
  stackFetchedAt,
  stackStatus,
  withPullStack,
} from "@/lib/core/stack";
import { InvalidOption, type PullRequest, type Readiness } from "@/lib/core/types";
import { closed, loaded, merged, pull, readiness, stack } from "../build";

describe("findBlocker", () => {
  const reasons = (...pulls: PullRequest[]) => findBlocker(loaded(pulls)).blocker?.reasons;
  const state = (over: Partial<Readiness>) => ({ readiness: readiness(over) });

  test.each<[string, Partial<PullRequest>]>([
    ["closed", closed],
    ["draft", { draft: true }],
    ["checks_failed", state({ checks: "failure" })],
    ["checks_pending", state({ checks: "pending" })],
    ["changes_requested", state({ review_decision: "changes_requested" })],
    ["review_required", state({ review_decision: "review_required" })],
    ["conflicts", state({ mergeable: "conflicting" })],
  ])("finds %s", (reason, over) => {
    expect(reasons(pull(1, over))).toEqual([reason]);
  });

  test("gives every reason of the lowest blocked layer", () => {
    const found = findBlocker(
      loaded([
        pull(1, merged),
        pull(2),
        pull(3, { draft: true, readiness: readiness({ checks: "failure", needs_rebase: true }) }),
        pull(4, closed),
      ]),
    );
    expect(found).toEqual({
      ready: false,
      blocker: {
        number: 3,
        position: 3,
        base: "branch-2",
        reasons: ["draft", "checks_failed", "needs_rebase"],
      },
    });
  });

  test("being behind blocks every layer but the bottom", () => {
    const behind = state({ needs_rebase: true });
    expect(reasons(pull(1, behind))).toBeUndefined();
    expect(reasons(pull(1), pull(2, behind))).toEqual(["needs_rebase"]);
  });

  test("is ready only when GitHub has said so for every open layer", () => {
    const ready = (...pulls: PullRequest[]) => findBlocker(loaded(pulls)).ready;
    expect(ready(pull(1, merged), pull(2))).toBe(true);
    expect(ready(pull(1, { readiness: null }))).toBe(false);
    expect(ready(pull(1, state({ mergeable: "unknown" })))).toBe(false);
    // A base that's gone matters only above the bottom.
    expect(ready(pull(1, state({ needs_rebase: null })))).toBe(true);
    expect(ready(pull(1), pull(2, state({ needs_rebase: null })))).toBe(false);
    // Nothing left to merge.
    expect(ready(pull(1, merged))).toBe(false);
  });
});

test("describeBlocker joins its reasons into a sentence", () => {
  const blocker = { number: 50, position: 2, base: "ready/data" };
  expect(describeBlocker({ ...blocker, reasons: ["draft"] })).toBe(
    "#50, layer 2, can't merge yet: it's a draft.",
  );
  expect(
    describeBlocker({ ...blocker, reasons: ["draft", "checks_failed", "needs_rebase"] }, (b) => `<${b}>`),
  ).toBe(
    "#50, layer 2, can't merge yet: it's a draft, CI is failing and it needs a rebase onto <ready/data>.",
  );
});

describe("focus", () => {
  const three = loaded([pull(1), pull(2), pull(3)]);

  test("findFocus gives the position and neighbours", () => {
    expect(findFocus(three, undefined)).toBeNull();
    expect(findFocus(three, 1)).toMatchObject({ position: 1, below: null, above: { number: 2 } });
    expect(findFocus(three, 2)).toMatchObject({ position: 2, below: { number: 1 }, above: { number: 3 } });
    expect(findFocus(three, 3)).toMatchObject({ position: 3, below: { number: 2 }, above: null });
  });

  test("findFocus throws for one that isn't in the stack, lookupFocus doesn't", () => {
    expect(() => findFocus(three, 9)).toThrow(InvalidOption);
    expect(lookupFocus(three, pull(9))).toBeUndefined();
    expect(lookupFocus(three, pull(2))).toBe(2);
  });
});

test("pullStatus", () => {
  expect(pullStatus(pull(1))).toBe("open");
  expect(pullStatus(pull(1, { draft: true }))).toBe("draft");
  expect(pullStatus(pull(1, { ...closed, draft: true }))).toBe("closed");
  expect(pullStatus(pull(1, merged))).toBe("merged");
});

test("stackStatus tells a merged stack from a closed one", () => {
  expect(stackStatus(stack([pull(1, merged), pull(2)]))).toBe("open");
  expect(stackStatus(stack([pull(1, merged), pull(2, merged)]))).toBe("merged");
  expect(stackStatus(stack([pull(1, merged), pull(2, closed)]))).toBe("closed");
});

describe("pullStack", () => {
  const stacks = [stack([pull(1), pull(2)], { number: 4 }), stack([pull(3)], { number: 5 })];

  test("finds the stack that has the pull request", () => {
    expect(pullStack(stacks, 3, "2026-01-01T00:00:00Z")).toEqual({
      number: 5,
      fetched_at: "2026-01-01T00:00:00Z",
    });
  });

  // If GitHub ever ignored ?pull_request=, the first stack would be wrong.
  test("is null when none of them do", () => {
    expect(pullStack(stacks, 9).number).toBeNull();
    expect(pullStack([], 1).number).toBeNull();
  });
});

describe("withPullStack", () => {
  const failed = (message: string) => Promise.reject(new Error(message));
  const found = Promise.resolve({ number: 5 });

  test("reports the pull request's error before the stack's", async () => {
    await expect(withPullStack(failed("pull"), failed("stack"))).rejects.toThrow("pull");
    await expect(withPullStack(failed("pull"), found)).rejects.toThrow("pull");
    await expect(withPullStack(Promise.resolve(1), failed("stack"))).rejects.toThrow("stack");
    await expect(withPullStack(Promise.resolve(1), found)).resolves.toEqual([1, { number: 5 }]);
  });
});

test("stackFetchedAt is the oldest of everything in it", () => {
  const oldest = "2026-01-01T00:00:00.000Z";
  const newer = { fetched_at: "2026-01-01T00:01:00Z" };
  const pulls = [pull(1, newer), pull(2, { ...newer, readiness: readiness({ fetched_at: oldest }) })];
  expect(stackFetchedAt(loaded(pulls, newer))).toBe(oldest);
  expect(stackFetchedAt(loaded([pull(1)]))).toBeUndefined();
});
