# Branch Verdict

Branch Verdict compares competing changes to a Git repository. Give it a baseline, candidate commits, and the commands you use to check behavior. It runs the same commands in clean checkouts, then writes a single HTML report with regressions, fixes, logs, and patches. Open the report directly in a browser and export the evidence or a Markdown decision with your reasoning.

## Run the demo

You need Node.js 22 or newer and Git on macOS or Linux. There are no npm dependencies to install.

```sh
npm run demo -- --output out/demo.html
```

Open `out/demo.html`. The demo creates three temporary Git revisions of a webhook receiver and runs five behavioral checks against each revision.

| Revision | Duplicate delivery | Retry after failure |
| --- | --- | --- |
| Baseline | Dispatches concurrent duplicates twice | Passes |
| Mark before dispatch | Fixes the duplicate | Suppresses the retry |
| Track in-flight deliveries | Fixes the duplicate | Passes |

Start with the retry regression. Select its result to read the failing assertion, then inspect each candidate's patch. Choose a candidate and download a Markdown decision that records the commits and check matrix.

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
    { "name": "Payment retry contract", "command": "node", "args": ["{configDir}/retry-contract.mjs"] }
  ]
}
```

- Commands run in the revision root and receive each argument separately. `{configDir}` resolves to the directory containing the configuration. Use this for an external contract harness that stays fixed across revisions, as the webhook demo does.
- The optional `setup` steps run once per checkout. A setup failure skips that revision's checks. Commands default to a 30-second timeout. A timeout, skipped check, or process error makes the comparison inconclusive.
- Exit code zero counts as a pass. A nonzero exit code counts as a failure. Use focused commands for checks you want to review individually. A completed comparison can contain failures and still produce a report successfully.
- Check commands run with your local user permissions. Clean checkouts separate Git state and files for normal development workflows. Run commands and revisions you trust.
- The report includes source patches, command arguments, and captured logs. Review those contents before sharing the HTML or JSON. The report opens offline, and exports stay local.

## How it works

Branch Verdict resolves each ref to a commit, copies the local Git repository into a temporary directory, and checks out each commit into its own working directory. It runs setup and checks in order, records exit status and bounded output, and compares each result with the baseline. It then adds the Git diff and writes a self-contained report. Temporary checkouts are removed when the run ends.

The webhook demo keeps its behavioral checks outside all three revisions. A candidate can change the receiver while every revision is judged against the same contract. This helps distinguish a real fix from a change that only makes its own tests pass.

## Development

```sh
npm test
```

Potential follow-up work includes exporting comparisons to CI, measuring flaky checks across repeated runs, and importing candidate patches directly from code review.
