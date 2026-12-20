/** The stacks github.mjs makes by hand, for what the fixtures don't have. */
export const MADE = {
  owner: "made",
  stacks: {
    repo: "stacks",
    /** Every state a card can show. */
    busy: 7,
    /** Sixty layers. */
    tall: 8,
    /** A layer that's gone. */
    broken: 9,
  },
  /** Always an hour old, its title numbered by each request. */
  old: { repo: "old", stack: 1 },
} as const;
