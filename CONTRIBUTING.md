# Contributing

Run `npm test` on Node 22+. The tests use in-memory GitHub responses and require neither Docker nor network access. Use `node cli.js --help` to check the installed interface. Serve the report with `python3 -m http.server 8080 -d docs`.

### Browser checks

Run `npm ci --ignore-scripts` followed by `npm run test:browser` with stable Google Chrome installed. Playwright uses an isolated profile, intercepts network requests and exercises the actual worker. The test includes axe-core scans. Check keyboard access and assistive technology separately.

Keep the browser check local. Validate filenames, sizes and digest availability before reading. Only one file should be read at a time. A failed row must not stop later files. Stopping preserves completed rows, while replacing the selection or changing the release must discard stale worker messages.

The Pages site serves the unmodified `sha2.js`, `utils.js`, `_md.js`, `_u64.js` and `LICENSE` from the exact locked version of `@noble/hashes` under `docs/vendor/noble-hashes/`. On updates, review the import graph and license, refresh these files from the pinned package and run both test commands. Browser tests compare every copy with the installed package.

### Contributions

Useful first patches include a fixture for a nonstandard checksum manifest, a clearer error for unsupported asset names and tests for inaccessible Docker mounts. Describe how a user can reproduce the problem. For each parser change, include a passing and a failing fixture. Keep the default path free of code execution. Never submit credentials, signed redirect URLs, package contents or unreviewed execution plans.

For the optional integration test read [the trust model](README.md#trust-boundary-and-limits) first. Do not run an external contributor's commands on a privileged host. Please submit small focused pull requests with the test command and result.
