import { answer, bodyText } from "../github.ts";

/*
 * gh, as far as the CLI uses it, answering from the fixtures. Like the real
 * one, it prints GitHub's answer even when it's an error, then says what went
 * wrong on stderr and exits 1.
 *
 * FAKE_GH_REPO is the repository of the folder it's run in, if any.
 * FAKE_GH_LOGGED_OUT is set if nobody is logged in. FAKE_GH_OVERRIDES is
 * answers to give instead of the recorded ones, as JSON.
 */

const [command, ...args] = process.argv.slice(2);

/** Every value given for a flag, e.g. -f. */
const flags = (name) => args.flatMap((arg, i) => (arg === name ? [args[i + 1]] : []));

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}

if (process.env.FAKE_GH_LOGGED_OUT) {
  fail("To get started with GitHub CLI, please run:  gh auth login");
} else if (command === "repo") {
  if (process.env.FAKE_GH_REPO) process.stdout.write(`${process.env.FAKE_GH_REPO}\n`);
  else fail("failed to run git: fatal: not a git repository");
} else if (command === "api") {
  const accept = flags("-H").join().replace("Accept: ", "");
  const query = flags("-f").find((f) => f.startsWith("query=")) ?? "";
  const overrides = JSON.parse(process.env.FAKE_GH_OVERRIDES);
  const found = answer(args[0] === "graphql" ? "/graphql" : args[0], { accept, query, overrides });
  process.stdout.write(bodyText(found));
  if (found.status >= 400) fail(`gh: ${found.body.message} (HTTP ${found.status})`);
  else if (found.body.errors) fail(`gh: ${found.body.errors[0].message}`);
} else {
  fail(`unknown command "${command}" for "gh"`);
}
