import { createServer } from "node:http";
import { checkRun, merged, node, pull, stack, STATUSES } from "../build.ts";
import { answer, askedPulls, bodyText, NOT_FOUND } from "../github.ts";
import { MADE } from "./made.ts";

/*
 * GitHub's API for the browser tests: the recorded fixtures, and for what
 * they don't have, the stacks made by hand that made.ts lists.
 */

const LONG_WORD = "SomeVeryLongGeneratedClassNameFactoryProviderBean".repeat(4);
const HOUR = 60 * 60 * 1000;

const repository = ({ repo }) => ({ full_name: `${MADE.owner}/${repo}`, private: false });
const base = (ref) => ({ ref, repo: repository(MADE.stacks) });

// Pull requests, bottom first.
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
    ...STATUSES[i % STATUSES.length],
    title: `Layer ${i + 1}: ${"a fairly long title ".repeat(6)}`,
    base: base("main"),
  }),
);
const stacks = [
  stack(busy, { number: MADE.stacks.busy }),
  stack(tall, { number: MADE.stacks.tall }),
  stack([pull(404)], { number: MADE.stacks.broken }),
];

/** GraphQL's answers for the pull requests that aren't simply ready to merge. */
const nodes = {
  p2: node({
    mergeable: "CONFLICTING",
    reviewDecision: "CHANGES_REQUESTED",
    baseRef: { compare: { behindBy: 3 } },
    commit: {
      statusCheckRollup: { state: "FAILURE" },
      checkList: {
        contexts: {
          totalCount: 120,
          nodes: [
            checkRun("build", "COMPLETED", "SUCCESS"),
            checkRun(`test ${LONG_WORD}`, "COMPLETED", "FAILURE"),
            checkRun("docs", "COMPLETED", "SKIPPED"),
          ],
        },
      },
      deployments: {
        nodes: [
          {
            environment: "Preview",
            createdAt: "2026-01-01T00:00:00Z",
            latestStatus: {
              state: "FAILURE",
              environmentUrl: `https://${LONG_WORD}.example`,
              logUrl: "https://log.example",
            },
          },
        ],
      },
    },
    reviewThreads: {
      nodes: [
        {
          isResolved: false,
          path: `src/${LONG_WORD}.ts`,
          line: 12,
          comments: {
            nodes: [{ author: { login: "bob" }, body: "Rename this?\n```js\ncode\n```", url: "https://t.example" }],
          },
        },
      ],
    },
  }),
};

const ok = (body) => ({ status: 200, body });
let requests = 0;

/** The answer for a path in a repository made by hand. */
function made(path) {
  const [, repo, kind, number] = path.match(/^\/repos\/[^/]+\/([^/]+)(?:\/(stacks|pulls)\/(\d+))?$/) ?? [];
  if (repo === MADE.old.repo) {
    const old = pull(1, {
      title: `Request ${++requests}`,
      base: { ref: "main", repo: repository(MADE.old) },
    });
    const body = { stacks: stack([old], { number: MADE.old.stack }), pulls: old }[kind] ?? old.base.repo;
    return { ...ok(body), headers: { Date: new Date(Date.now() - HOUR).toUTCString() } };
  }
  if (repo !== MADE.stacks.repo) return NOT_FOUND;
  if (!kind) return ok(repository(MADE.stacks));
  const all = kind === "stacks" ? stacks : [...busy, ...tall];
  const found = all.find((x) => x.number === Number(number));
  return found ? ok(found) : NOT_FOUND;
}

function graphql({ query, variables }) {
  if (variables.owner !== MADE.owner) return answer("/graphql", { query });
  const asked = askedPulls(query).map((p) => [p, nodes[p] ?? node({ commit: { statusCheckRollup: null } })]);
  return ok({ data: { repository: Object.fromEntries(asked) } });
}

createServer(async (req, res) => {
  let found;
  if (req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    found = graphql(JSON.parse(body));
  } else if (req.url.startsWith(`/repos/${MADE.owner}/`)) {
    found = made(req.url);
  } else {
    try {
      found = answer(req.url, { accept: req.headers.accept });
    } catch (e) {
      console.error(e.message);
      found = { status: 501, body: { message: e.message } };
    }
  }
  res.writeHead(found.status, { "Content-Type": "application/json", ...found.headers });
  res.end(bodyText(found));
}).listen(Number(process.env.PORT));
