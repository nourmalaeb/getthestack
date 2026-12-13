# getthestack

Shareable pages for GitHub [stacked pull requests](https://docs.github.com/en/pull-requests/get-started/about-stacked-prs).
GitHub's own stack page (`/{owner}/{repo}/stack/{n}`) is a 404 when signed out;
this renders a public one.

## URLs

| Path | What it does |
| --- | --- |
| `/{owner}/{repo}/stacks/{n}` | The stack page. Returns Markdown instead if the request's `Accept` header asks for `text/markdown` |
| `/{owner}/{repo}/stacks/{n}.md` | The stack as Markdown, for LLMs and agents |
| `/{owner}/{repo}/stacks/{n}.json` | The stack as JSON |
| `/{owner}/{repo}/stack/{n}` | Redirects to the stack page, with or without `.md`/`.json`. You can swap `github.com` for this site in a stack link |
| `/{owner}/{repo}/pull/{n}` | Redirects to the stack that PR belongs to, focused on it. `.md`/`.json` return that stack directly, or `stacked: false` for a PR that isn't in one. You can swap `github.com` for this site in a PR link |
| `/{owner}/{repo}/branch/{name}` | The same, for the PR from that branch. `/tree/{name}` redirects here, mirroring github.com |
| `/go?q=…` | Accepts a pasted PR/stack/branch URL or `owner/repo#123` |
| `/llms.txt` | Describes these URLs, their parameters, the JSON schema and errors, for LLMs and agents |

The `.md` and `.json` URLs take `?focus={pr}`, `?bodies=none|first-paragraph|full`,
`?fields=…` (JSON) and `?fresh=1`, send ETags and CORS headers, and return
errors with a `code`. See [`public/llms.txt`](public/llms.txt) for the details.

## Development

```bash
cp .env.example .env.local   # add a GITHUB_TOKEN (e.g. `gh auth token`)
pnpm install
pnpm dev
```

In production, set the `GITHUB_APP_*` variables instead (see `.env.example`).
The site then mints its own short-lived installation tokens, so there's no
personal token to expire. Without any credentials you get GitHub's
unauthenticated limit of 60 requests/hour.
A stack page costs 2 + (number of PRs) requests, cached for 60s. The `.md` and
`.json` versions skip the line total, so they cost one less. Starting from a PR
adds one request, and from a branch one or two. `?fresh=1` and the page's
Refresh button skip the cache only for data over 10 seconds old. Only public
repos are supported for now.
