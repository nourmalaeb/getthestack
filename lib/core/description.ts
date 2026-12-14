// PR descriptions are free-form Markdown written for GitHub's page. These
// make them safe to embed in a larger document, and short enough to skim.

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
// Lines that can't be the text of a setext heading: blank, indented code, or
// the start of another block (heading, quote, list item, fence).
const NOT_PARAGRAPH =
  /^(\s*$| {4}|\t| {0,3}(#|>|[-*+][ \t]|\d{1,9}[.)][ \t]|`{3}|~{3}))/;

/**
 * Keeps a PR description from breaking the document around it: pushes its
 * headings (ATX and setext) below ours, drops HTML comments the rendered page
 * would hide, and closes a code fence left open. Fenced code is left alone.
 */
export function containDescription(markdown: string, by: number) {
  const out: string[] = [];
  let fence: string | null = null;
  let inComment = false;

  for (const raw of markdown.split("\n")) {
    if (fence) {
      const close = raw.match(FENCE);
      if (
        close &&
        close[1][0] === fence[0] &&
        close[1].length >= fence.length &&
        raw.trim() === close[1]
      ) {
        fence = null;
      }
      out.push(raw);
      continue;
    }

    let line;
    [line, inComment] = stripComments(raw, inComment);
    // Drop lines that held nothing but a comment.
    if (line !== raw && !line.trim()) continue;

    const open = line.match(FENCE);
    if (open) {
      fence = open[1];
      out.push(line);
      continue;
    }

    const underline = line.match(SETEXT_UNDERLINE);
    const prev = out.at(-1);
    if (underline && prev !== undefined && !NOT_PARAGRAPH.test(prev)) {
      const level = underline[1][0] === "=" ? 1 : 2;
      out[out.length - 1] = `${"#".repeat(level + by)} ${prev.trim()}`;
      continue;
    }

    out.push(
      line.replace(/^( {0,3})(#{1,6})(?=\s|$)/, (_, indent, hashes) =>
        indent + "#".repeat(Math.min(6, hashes.length + by)),
      ),
    );
  }

  if (fence) out.push(fence);
  return out.join("\n");
}

/**
 * Removes <!-- … --> from a line, carrying an unclosed comment over to the
 * next. Like GitHub's renderer, an unclosed comment hides everything after it.
 */
function stripComments(line: string, inComment: boolean): [string, boolean] {
  let rest = line;
  let kept = "";
  while (rest) {
    if (inComment) {
      const end = rest.indexOf("-->");
      if (end === -1) return [kept, true];
      rest = rest.slice(end + 3);
      inComment = false;
    } else {
      const start = rest.indexOf("<!--");
      if (start === -1) return [kept + rest, false];
      kept += rest.slice(0, start);
      rest = rest.slice(start + 4);
      inComment = true;
    }
  }
  return [kept, inComment];
}

/** How much of each pull request's description to include. */
export type Bodies = "none" | "first-paragraph" | "full";

export const BODIES: readonly Bodies[] = ["none", "first-paragraph", "full"];

/**
 * A description cut down to `bodies`: null for none (or an empty one), with
 * `trimmed` set when something was left out.
 */
export function selectDescription(
  body: string | null | undefined,
  bodies: Bodies,
): { text: string; trimmed: boolean } | null {
  const full = body?.replace(/\r\n?/g, "\n").trim();
  if (!full || bodies === "none") return null;
  if (bodies === "full") return { text: full, trimmed: false };
  const text = firstParagraph(full);
  return text ? { text, trimmed: text !== full } : null;
}

/**
 * The first block of a description that isn't a heading: a paragraph, list
 * or code block, running to the next blank line outside a code fence.
 * HTML comments are dropped, as GitHub's page hides them.
 */
function firstParagraph(markdown: string) {
  const out: string[] = [];
  let fence: string | null = null;
  let inComment = false;

  for (const raw of markdown.split("\n")) {
    if (fence) {
      out.push(raw);
      const close = raw.match(FENCE);
      if (
        close &&
        close[1][0] === fence[0] &&
        close[1].length >= fence.length &&
        raw.trim() === close[1]
      ) {
        fence = null;
      }
      continue;
    }

    let line;
    [line, inComment] = stripComments(raw, inComment);
    if (line !== raw && !line.trim()) continue;

    if (!line.trim()) {
      if (out.length) break;
      continue;
    }
    // A heading before any text says what follows, not what the PR does.
    if (!out.length && /^ {0,3}#{1,6}(\s|$)/.test(line)) continue;
    // So is plain text underlined with === or ---: a setext heading.
    if (SETEXT_UNDERLINE.test(line) && out.length && !out.some((l) => NOT_PARAGRAPH.test(l))) {
      out.length = 0;
      continue;
    }

    const open = line.match(FENCE);
    if (open) fence = open[1];
    out.push(line);
  }

  if (fence) out.push(fence);
  return out.join("\n").trim();
}
