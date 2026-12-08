# Design and operational boundaries

## Execution lifecycle

The runner reads and validates the check configuration, resolves refs to commit hashes, and creates a temporary clone. Worktrees are created serially before the workers start. Each worker runs one revision's setup, checks, and repeated attempts in order. Results occupy the original revision's index so parallel completion cannot reorder the report.

Every command receives its arguments directly through Node's process API. On macOS and Linux, each command has a process group. Finishing, timing out, or cancelling a command terminates its remaining group members. On cancellation, the comparison waits for started workers to settle before removing the clone and worktrees. Processes that deliberately create a separate session are outside that group.

## Evidence and decisions

Repeated attempts preserve each run's status, output, exit code, and duration. Mixed pass and fail results become flaky. A process error or timeout makes the aggregate inconclusive even if another attempt passes. Comparison requires a conclusive result on both the baseline and candidate to claim a fix or regression.

The gate blocks regressions and inconclusive comparisons. An existing baseline failure can remain. JUnit represents an existing failure as skipped to match that policy. A gated JUnit export includes the selected candidate. The HTML and Markdown retain the other candidates for review.

HTML embeds serialized evidence with escaped script delimiters and renders values with text nodes. It makes no external requests. Markdown and JUnit export outcome summaries. Each artifact is written through a temporary file and renamed into place. If a later artifact fails to write, completed artifacts may remain and the command exits with an error.

## Supported workflows

The CLI requires Node.js 22 or newer and Git on macOS or Linux. Revisions must be available in the local repository. Checks execute with the user's environment, filesystem access, network access, and credentials. Use a disposable CI runner with suitable permissions when evaluating contributed code.

The check configuration stays fixed for a comparison. Test files inside each revision can still change. External contract tests, such as the webhook and self-review examples, let a reviewer hold expected behavior constant.

Attempts reuse the same checkout. Tests should reset their own state when that is required for meaningful repetition. Parallel revisions need independent external resources, including ports and databases. Clone creation does not initialize submodules or provision external services.

Output capture is bounded per stream and attempt. Large diffs and file lists are truncated and labeled in the report. Passing checks establish behavior covered by those checks. Human review still evaluates the requirements, test coverage, and engineering trade-offs.

## Verification

`npm test` exercises real Git repositories and processes, including regression classification, flaky checks, blocked setup, output limits, parallel execution, cancellation, and CI reports. `npm run verify:package` packs the project, installs it offline into a fresh directory, and runs the installed demo. The repository's GitHub Actions matrix is configured for Node 22 and 24 on Linux and macOS.
