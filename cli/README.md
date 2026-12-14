# getthestack

A GitHub stack of pull requests as Markdown or JSON, for reading, reviewing
or handing to an agent. The same output as [getthestack](https://getthestack.vercel.app)'s
`.md` and `.json` URLs, but through your own `gh` login, so private
repositories work and your token never leaves your machine.

Needs Node 20+ and the [GitHub CLI](https://cli.github.com), logged in.

```bash
getthestack                                # the current branch's stack
getthestack https://github.com/o/r/pull/12 # a pull request's stack, focused on it
getthestack o/r/stacks/3 --json            # a stack, as JSON
getthestack my-branch --threads            # with unresolved review threads
```

Run `getthestack --help` for every target and option.
