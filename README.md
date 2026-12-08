# Branch Verdict

Branch Verdict compares proposed Git changes against a baseline using the same checks. It gives reviewers an interactive, offline report with per-attempt logs and side-by-side evidence. CI can use the same run to block regressions or inconclusive results and produce JUnit XML and a Markdown summary.

![Webhook comparison filtered to a retry regression, with baseline and candidate output side by side](docs/webhook-review.png)

## Run the demo

You need Node.js 22 or newer and Git on macOS or Linux. There are no npm dependencies to install.

```sh
npm run demo -- --output out/demo.html
```

Open `out/demo.html`. The demo creates three temporary Git revisions of a webhook receiver and runs five behavioral checks against each revision, including three runs of the concurrency check.

| Revision | Duplicate delivery | Retry after failure |
| --- | --- | --- |
| Baseline | Dispatches concurrent duplicates twice | Passes |
| Mark before dispatch | Fixes the duplicate | Suppresses the retry |
| Track in-flight deliveries | Fixes the duplicate | Passes |

Select **Needs review** to surface the retry regression, then select **Compare baseline** to read the two runs side by side. Switch to **All checks** and select the concurrency result to inspect its three attempts. After reviewing the patches, download a Markdown decision with your selection, reasoning, and the exact commits.

## Install the CLI from a checkout

Create a tarball and install it on the machine where you run comparisons.

```sh
mkdir -p out
npm pack --pack-destination out
npm install --global ./out/branch-verdict-0.3.1.tgz
branch-verdict --help
```

The package includes the offline report assets and the webhook demo. From a source checkout, the `npm run demo` and `npm run compare` commands work directly.

## Compare your own work

Commit each proposal on a separate branch from the baseline. Branch Verdict accepts local branch names, tags, or commit hashes. It reads committed revisions and leaves the source checkout intact.

```sh
npm run compare -- \
  --repo /path/to/your/repo \
  --base main \
  --candidate 'First proposal=proposal-a' \
  --candidate 'Second proposal=proposal-b' \
  --checks /path/to/checks.json \
  --output out/comparison.html
```

Save this example configuration outside the candidate branches and adapt the commands to your project.

```json
{
  "title": "Checkout change review",
  "description": "Compare payment retry behavior across two proposals.",
  "setup": [
    { "name": "Install dependencies", "command": "npm", "args": ["ci"], "timeoutMs": 120000 }
  ],
  "checks": [
    { "name": "Unit tests", "command": "npm", "args": ["test"] },
    { "name": "Payment retry contract", "command": "node", "args": ["{configDir}/retry-contract.mjs"], "attempts": 3 }
  ]
}
```

- Commands run in the revision root and receive each argument separately. `{configDir}` resolves to the directory containing the configuration. Use this for an external contract harness that stays fixed across revisions, as the webhook demo does.
- The optional `setup` steps run once per checkout. A setup failure skips that revision's checks. Commands default to a 30-second timeout. A timeout, skipped check, or process error makes the comparison inconclusive.
- Background processes in a command's process group are terminated when the command finishes, times out, or is cancelled. Checks that need a local server should start and exercise it within the same command. Configuration validation rejects unknown settings so a spelling error cannot silently disable repeated checks or a timeout.
- Checks run once by default. Set `attempts` from 1 to 20 to repeat a check sequentially in the same checkout. Each attempt starts a fresh process and has its own timeout and logs. A mix of passing and failing runs is marked flaky and makes the comparison inconclusive. A process error or timeout also makes the comparison inconclusive, and the individual results remain available in the report.
- `--jobs 2` runs up to two revision check pipelines at once, with a supported range of 1 to 8. The default is one. Each checkout still runs setup, checks, and attempts in order. Keep the default when your checks require the same external ports or state across revisions.
- Exit code zero counts as a pass. A nonzero exit code counts as a failure. Use focused commands for checks you want to review individually. A completed comparison can contain failures and still produce a report successfully.
- Check commands run with your local user permissions. Clean checkouts separate Git state and files for normal development workflows. Run commands and revisions you trust.
- The report includes source patches, command arguments, and captured logs. Review those contents before sharing the HTML or JSON. The report opens offline, and exports stay local.

## Use as a merge check

Add `--gate 'Second proposal'` to the comparison command to check that candidate by label. Branch Verdict writes all requested reports before returning the gate's exit code. Configure CI to collect those files on failed runs as well.

For example, compare a pull request's merge commit with its base. Fetch both commits before invoking Branch Verdict and set `BASE_SHA` to the pull request's base commit.

```sh
npm run compare -- \
  --repo . --base "$BASE_SHA" --candidate 'PR merge=HEAD' \
  --checks examples/ci/checks.json --jobs 2 --gate 'PR merge' \
  --output out/pr-review.html --summary out/pr-review.md --junit out/pr-review.xml
```

| Output | Purpose |
| --- | --- |
| HTML | Interactive evidence with patches, commands, and captured logs. |
| Markdown | Review summary with commits and outcomes. It omits patches, commands, and captured logs. |
| JUnit XML | CI results for the gated candidate, or for all candidates when there is no gate. Existing baseline failures appear as skipped cases. |

| Exit code | Meaning |
| --- | --- |
| `0` | The selected candidate has no regressions or inconclusive comparisons. Existing baseline failures can remain. |
| `1` | Branch Verdict could not complete the comparison. |
| `2` | At least one check regressed. |
| `3` | At least one comparison was inconclusive and none regressed. |

See the [self-review walkthrough](examples/self-review/README.md) to reproduce the check that drove the repeated-run feature. It uses Branch Verdict to compare the previous version of its own source with the upgraded version against a fixed external test.

## How it works

Branch Verdict resolves each ref to a commit, copies the local Git repository into a temporary directory, and checks out each commit into its own working directory. It records exit status and bounded output, and classifies each result against the baseline. It then adds the Git diff and writes the requested reports. Temporary checkouts are removed when the run ends.

The webhook demo keeps its behavioral checks outside all three revisions. A candidate can change the receiver while every revision is judged against the same contract. This helps distinguish a real fix from a change that only makes its own tests pass.

The [design notes](docs/design.md) explain execution boundaries, result classification, and operational limits.

## Development

```sh
npm test
npm run verify:package
```

The [repository workflow](.github/workflows/ci.yml) runs the tests and offline package installation on macOS and Linux with Node 22 and 24. On pull requests it also runs Branch Verdict against its own base and merge commits, then adds the Markdown result to the workflow summary.

### Roadmap

- Surface the exact blocking checks as CI annotations alongside the full report.
- Compare evidence across revisions to identify checks that repeatedly alternate between passing and failing.
- Import candidate patches directly from code review while keeping the comparison local.
