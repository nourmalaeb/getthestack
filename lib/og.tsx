import "server-only";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import type { PullRequest } from "@/lib/github";
import { type LoadedStack, pullStatus } from "@/lib/stack";

// Link preview images. These are drawn by Satori, not a browser: inline styles
// only, and every element with more than one child needs display: flex.

export const ogSize = { width: 1200, height: 630 };

// next/og only bundles Geist Regular, and can't read next/font's woff2 files.
const [regular, semibold, mono] = await Promise.all([
  readFile(join(process.cwd(), "assets/fonts/Geist-Regular.ttf")),
  readFile(join(process.cwd(), "assets/fonts/Geist-SemiBold.ttf")),
  readFile(join(process.cwd(), "assets/fonts/GeistMono-Regular.ttf")),
]);

// The site's light theme.
const FOREGROUND = "#171717";
const SECONDARY = "#555555";
const BORDER = "#d4d4d4";
const MUTED = "#f5f5f5";
const TOP_GRADIENT = "linear-gradient(to right, #d946ef, #fbbf24, #0ea5e9)";

const STATUS = {
  merged: { label: "Merged", background: "#f3e8ff", color: "#6b21a8" },
  closed: { label: "Closed", background: "#fee2e2", color: "#991b1b" },
  draft: { label: "Draft", background: MUTED, color: SECONDARY },
  open: { label: "Open", background: "#dcfce7", color: "#166534" },
};

/** Most rows that fit under the stack image's header. */
const MAX_ROWS = 4;

function render(children: React.ReactNode, headers?: Record<string, string>) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: "52px 64px",
          background: "#ffffff",
          color: FOREGROUND,
          fontFamily: "Geist",
        }}
      >
        {children}
      </div>
    ),
    {
      ...ogSize,
      headers,
      fonts: [
        { name: "Geist", data: regular, weight: 400, style: "normal" },
        { name: "Geist", data: semibold, weight: 600, style: "normal" },
        { name: "Geist Mono", data: mono, weight: 400, style: "normal" },
      ],
    },
  );
}

/** The site's own image, also used for a stack that can't be loaded. */
export function siteImage(headers?: Record<string, string>) {
  return render(
    <div style={{ display: "flex", flex: 1, alignItems: "center", gap: 72 }}>
      <div style={{ display: "flex", flexDirection: "column", width: 540 }}>
        <div style={{ fontSize: 80, fontWeight: 600, letterSpacing: -3 }}>Get the stack</div>
        <div style={{ marginTop: 20, fontSize: 36, lineHeight: 1.35, color: SECONDARY }}>
          Shareable links for GitHub stacked pull requests
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", flex: 1, gap: 16 }}>
        {[250, 190, 280].map((width, i) => (
          <Card key={width} isTop={i === 0} height={96}>
            <Position isTop={i === 0}>{3 - i}</Position>
            <div style={{ width, height: 16, borderRadius: 8, background: "#e5e5e5" }} />
          </Card>
        ))}
        <Base name="main" />
      </div>
    </div>,
    headers,
  );
}

export function stackImage(
  { owner, repo, stack, pulls }: LoadedStack,
  lines: { additions: number; deletions: number },
  headers?: Record<string, string>,
) {
  // GitHub's casing, not whatever was typed in the URL.
  const name = pulls[0]?.base.repo.full_name ?? `${owner}/${repo}`;
  const merged = pulls.filter((p) => p.merged_at).length;
  // Top of the stack first, like the page. The last row makes way for a count
  // when they don't all fit.
  const rows = pulls.map((pr, i) => ({ pr, position: i + 1 })).reverse();
  const shown = rows.length > MAX_ROWS ? rows.slice(0, MAX_ROWS - 1) : rows;
  const hidden = rows.length - shown.length;
  // Short stacks get taller rows, to fill more of the image.
  const rowHeight = rows.length >= MAX_ROWS ? 72 : rows.length === 3 ? 98 : 112;
  // Wide enough for the longest "#123", so the titles line up. Geist Mono's
  // characters are 0.6em wide, and these are 24px.
  const numberWidth = Math.ceil(
    Math.max(...shown.map(({ pr }) => `#${pr.number}`.length)) * 24 * 0.6,
  );

  return render(
    // Not a fragment: Satori would lay its children out in a row.
    <div style={{ display: "flex", flexDirection: "column", width: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 40, fontSize: 28 }}>
        <Truncated style={{ flex: 1, color: SECONDARY }}>{name}</Truncated>
        <div style={{ fontFamily: "Geist Mono", fontSize: 24, color: SECONDARY }}>getthestack</div>
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
          marginTop: 4,
          marginBottom: 28,
        }}
      >
        <div style={{ fontSize: 51, fontWeight: 600, letterSpacing: -1.6 }}>
          {`Stack #${stack.number}`}
        </div>
        {/* Satori's "baseline" lines up the boxes, not the text. The margin
            puts the text on the title's baseline; it depends on both font sizes. */}
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 24,
            marginBottom: 7,
            fontSize: 28,
          }}
        >
          <div style={{ color: SECONDARY }}>
            {`${pulls.length} pull request${pulls.length === 1 ? "" : "s"} · ${merged} merged`}
          </div>
          <div style={{ display: "flex", gap: 12, fontFamily: "Geist Mono", fontSize: 26 }}>
            <div style={{ color: "#16a34a" }}>{`+${lines.additions.toLocaleString("en-US")}`}</div>
            <div style={{ color: "#dc2626" }}>{`−${lines.deletions.toLocaleString("en-US")}`}</div>
          </div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {shown.map(({ pr, position }) => (
          <PullRow
            key={pr.number}
            pr={pr}
            position={position}
            height={rowHeight}
            numberWidth={numberWidth}
            isTop={pulls.length > 1 && position === pulls.length}
          />
        ))}
        {hidden > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              height: rowHeight,
              padding: "0 24px",
              border: `2px dashed ${BORDER}`,
              borderRadius: 14,
              fontSize: 26,
              color: SECONDARY,
            }}
          >
            {`+ ${hidden} more below`}
          </div>
        )}
        <Base name={stack.base.ref} />
      </div>
    </div>,
    headers,
  );
}

function PullRow({
  pr,
  position,
  height,
  numberWidth,
  isTop,
}: {
  pr: PullRequest;
  position: number;
  height: number;
  numberWidth: number;
  isTop: boolean;
}) {
  const { label, ...colors } = STATUS[pullStatus(pr)];
  return (
    <Card isTop={isTop} height={height}>
      <Position isTop={isTop}>{position}</Position>
      <div
        style={{
          width: numberWidth,
          flexShrink: 0,
          fontFamily: "Geist Mono",
          fontSize: 24,
          color: SECONDARY,
        }}
      >
        {`#${pr.number}`}
      </div>
      <Truncated style={{ flex: 1, fontSize: 28 }}>{pr.title}</Truncated>
      <div
        style={{
          padding: "4px 16px",
          borderRadius: 999,
          fontSize: 22,
          fontWeight: 600,
          ...colors,
        }}
      >
        {label}
      </div>
    </Card>
  );
}

function Card({
  isTop,
  height,
  children,
}: {
  isTop: boolean;
  height: number;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        gap: 20,
        height,
        padding: "0 24px",
        border: `2px solid ${BORDER}`,
        borderRadius: 14,
        overflow: "hidden",
      }}
    >
      {isTop && (
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 4,
            backgroundImage: TOP_GRADIENT,
          }}
        />
      )}
      {children}
    </div>
  );
}

function Position({ isTop, children }: { isTop: boolean; children: number }) {
  return (
    <div
      style={{
        minWidth: 32,
        fontFamily: "Geist Mono",
        fontSize: 26,
        color: isTop ? "#c026d3" : SECONDARY,
      }}
    >
      {/* Satori wants strings, not numbers. */}
      {String(children)}
    </div>
  );
}

function Base({ name }: { name: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 20,
        padding: "0 26px",
        fontFamily: "Geist Mono",
        fontSize: 24,
        color: SECONDARY,
      }}
    >
      <div style={{ width: 32 }}>└</div>
      <Truncated style={{ maxWidth: 900, padding: "4px 14px", borderRadius: 10, background: MUTED }}>
        {name}
      </Truncated>
    </div>
  );
}

function Truncated({ style, children }: { style: React.CSSProperties; children: string }) {
  return (
    <div
      style={{
        display: "block",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </div>
  );
}
