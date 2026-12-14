import { BODIES, type Bodies } from "./description";
import { InvalidOption } from "./types";

// The data options' values, from a URL's query or the command line. Each is
// undefined when not given, and throws InvalidOption when it can't be used.

/** A pull request number, e.g. ?focus=. */
export function parsePositive(value: string | null | undefined, name: string) {
  if (value == null) return undefined;
  if (!/^\d+$/.test(value) || Number(value) <= 0) {
    throw new InvalidOption(name, `${name} must be a pull request number, not ${JSON.stringify(value)}`);
  }
  return Number(value);
}

/** How much of each description, e.g. ?bodies=. */
export function parseBodies(value: string | null | undefined) {
  if (value == null) return undefined;
  if (!(BODIES as readonly string[]).includes(value)) {
    throw new InvalidOption("bodies", `bodies must be one of ${BODIES.join(", ")}`);
  }
  return value as Bodies;
}

/** A comma-separated list, e.g. ?fields=number,status. Checked when used. */
export function parseList(value: string | null | undefined) {
  if (value == null) return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
