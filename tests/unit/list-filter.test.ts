import { describe, expect, test } from "vitest";
import { listFilter } from "@/lib/api";
import { InvalidOption } from "@/lib/core/types";

const params = (query: string) => new URLSearchParams(query);

describe("listFilter", () => {
  test("defaults to every state and author", () => {
    expect(listFilter(params(""))).toEqual({ state: "all", author: undefined });
    expect(listFilter(params("state=&author="))).toEqual({ state: "all", author: undefined });
  });

  test("takes the page's default state", () => {
    expect(listFilter(params(""), { defaultState: "open" }).state).toBe("open");
    expect(listFilter(params("state=all"), { defaultState: "open" }).state).toBe("all");
  });

  test("takes a login with or without its @", () => {
    expect(listFilter(params("author=ann")).author).toBe("ann");
    expect(listFilter(params("author=%20@ann%20")).author).toBe("ann");
  });

  test("throws for a bad value", () => {
    expect(() => listFilter(params("state=merged"))).toThrow(InvalidOption);
    expect(() => listFilter(params("author=a/b"))).toThrow(InvalidOption);
  });

  test("ignores a bad value when lenient", () => {
    expect(listFilter(params("state=merged&author=a/b"), { defaultState: "open", lenient: true })).toEqual({
      state: "open",
      author: undefined,
    });
  });
});
