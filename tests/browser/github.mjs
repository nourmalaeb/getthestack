import { createServer } from "node:http";
import { merged, pull, stack } from "../build.ts";
import { answer, bodyText } from "../github.ts";

/*
 * GitHub's API for the browser tests: the recorded fixtures, and for what
 * they don't have, stacks made by hand in repositories under "made":
 *
 *   made/stacks  7: every state a card can show. 8: sixty layers. 9: a layer
 *                that's gone.
 *   made/old     1: always an hour old, its title numbered by each request.
 *   made/limited rate limited
 */

const NOTHING = { status: 404, body: { message: "Not Found" } };
const LONG_WORD = "SomeVeryLongGeneratedClassNameFactoryProviderBean".repeat(4);

/** The GraphQL answer for an open pull request: ready to merge, but for `over`. */
const node = ({ checks = [], checksTotal = checks.length, deployments = [], threads = [], ...over } = {}) => ({
  title: "From GraphQL",
  author: { login: "ann" },
  mergeable: "MERGEABLE",
  reviewDecision: null,
  commits: {
    nodes: [
      {
        commit: {
          statusCheckRollup: checks.length
            ? { state: checks.some((c) => c.conclusion === "FAILURE") ? "FAILURE" : "SUCCESS" }
            : null,
          checkList: { contexts: { totalCount: checksTotal, nodes: checks } },
          deployments: { nodes: deployments },
        },
      },
    ],
  },
  baseRef: { compare: { behindBy: 0 } },
  comments: { nodes: [] },
  reviewThreads: { nodes: threads },
  ...over,
});

const check = (name, conclusion) => ({
  __typename: "CheckRun",
  name,
  status: "COMPLETED",
  conclusion,
  detailsUrl: "https://ci.example/1",
});

/** Pull requests in made/stacks, bottom first. */
const base = (ref) => ({ ref, repo: { full_name: "made/stacks", private: false } });
const busy = [
  pull(1, { ...merged, base: base("main"), body_html: "<p>Merged already.</p>" }),
  pull(2, {
    title: `Rename ${LONG_WORD} and a/b.ts`,
    base: base("branch-1"),
    body_html: [
      `<p>${LONG_WORD}</p>`,
      `<pre><code>${"wide ".repeat(100)}</code></pre>`,
      `<table><tr>${`<td>${LONG_WORD.slice(0, 50)}</td>`.repeat(6)}</tr></table>`,
    ].join(""),
    comments: 1200,
  }),
  pull(3, { base: base("branch-2"), body: null, body_html: null }),
];
const tall = Array.from({ length: 60 }, (_, i) =>
  pull(101 + i, {
    ...[merged, { state: "closed" }, { draft: true }, {}][i % 4],
    title: `Layer ${i + 1}: ${"a fairly long title ".repeat(6)}`,
    base: base("main"),
  }),
);
const nodes = {
  2: node({
    mergeable: "CONFLICTING",
    reviewDecision: "CHANGES_REQUESTED",
    baseRef: { compare: { behindBy: 3 } },
    checks: [check("build", "SUCCESS"), check(`test ${LONG_WORD}`, "FAILURE"), check("docs", "SKIPPED")],
    checksTotal: 120,
    deployments: [
      {
        environment: "Preview",
        createdAt: "2026-01-01T00:00:00Z",
        latestStatus: { state: "FAILURE", environmentUrl: `https://${LONG_WORD}.example`, logUrl: "https://log.example" },
      },
    ],
    threads: [
      {
        isResolved: false,
        path: `src/${LONG_WORD}.ts`,
        line: 12,
        comments: {
          nodes: [{ author: { login: "bob" }, body: "Rename this?\n```js\ncode\n```", url: "https://t.example" }],
        },
      },
    ],
  }),
};

const ok = (body) => ({ status: 200, body });
const repository = (name) => ok({ full_name: `made/${name}`, private: false });
let requests = 0;

function made(path) {
  const [, repo, rest] = path.match(/^\/repos\/made\/([^/]+)\/?(.*)$/) ?? [];
  if (repo === "limited") return { status: 403, headers: { "retry-after": "30" }, body: {} };
  if (repo === "old") {
    const old = pull(1, {
      title: `Request ${++requests}`,
      base: { ref: "main", repo: { full_name: "made/old", private: false } },
    });
    if (!rest) return repository("old");
    if (rest === "stacks/1") return ok(stack([old], { number: 1 }));
    return rest === "pulls/1" ? ok(old) : NOTHING;
  }
  if (repo !== "stacks") return NOTHING;
  if (!rest) return repository("stacks");
  const stacks = [stack(busy), stack(tall, { number: 8 }), stack([pull(404)], { number: 9 })];
  if (rest.startsWith("stacks?per_page")) return ok(stacks);
  const [, kind, number] = rest.match(/^(stacks|pulls)\/(\d+)$/) ?? [];
  const found = (kind === "stacks" ? stacks : [...busy, ...tall]).find((x) => x.number === Number(number));
  return kind && found ? ok(found) : NOTHING;
}

function graphql({ query, variables }) {
  if (variables.owner !== "made") return answer("/graphql", { query });
  const numbers = [...query.matchAll(/pullRequest\(number: (\d+)\)/g)].map((m) => m[1]);
  return ok({
    data: { repository: Object.fromEntries(numbers.map((n) => [`p${n}`, nodes[n] ?? node()])) },
  });
}

createServer(async (req, res) => {
  let found;
  const isMade = req.url.startsWith("/repos/made/");
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    found = graphql(JSON.parse(body));
  } else if (isMade) {
    found = made(req.url);
  } else {
    try {
      found = req.url === "/" ? ok({}) : answer(req.url, { accept: req.headers.accept });
    } catch (e) {
      console.error(e.message);
      found = { status: 501, body: { message: e.message } };
    }
  }
  const hour = req.url.startsWith("/repos/made/old") ? 60 * 60 * 1000 : 0;
  res.writeHead(found.status, {
    "Content-Type": "application/json",
    Date: new Date(Date.now() - hour).toUTCString(),
    ...found.headers,
  });
  res.end(bodyText(found));
}).listen(Number(process.env.PORT));
