# Branch Verdict self-review

The original comparison runner could draw a conclusion from one successful check even when the check could fail on a later run. This review compares the original runner with the upgrade using the same external check against both revisions.

```sh
npm run compare -- \
  --repo . --base bcadead \
  --candidate 'Repeated checks=HEAD' \
  --checks examples/self-review/checks.json \
  --output out/self-review.html --gate 'Repeated checks'
```

The contract runs each revision's comparison engine on a disposable Git repository. A checkout-local counter makes a check pass, fail, then pass in a predictable order. The original runner only sees the first success and fails the contract. The upgraded runner preserves all three results, marks the check flaky, and produces an inconclusive comparison for that check.

In the outer self-review report, the contract itself is marked **Fixed** and the CLI syntax check remains passing. The gate evaluates those outer results and allows the selected upgrade.
