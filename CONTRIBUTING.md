# Contributing

Run `npm test` on Node 22+. The tests use in-memory GitHub responses and require neither Docker nor network access. Use `node cli.js --help` to check the installed interface. Serve the report with `python3 -m http.server 8080 -d docs`.

Useful first patches include a fixture for a nonstandard checksum manifest, a clearer error for unsupported asset names and tests for inaccessible Docker mounts. Describe how a user can reproduce the problem. For each parser change, include a passing and a failing fixture. Keep the default path free of code execution. Never submit credentials, signed redirect URLs, package contents or unreviewed execution plans.

For the optional integration test read [the trust model](README.md#trust-boundary-and-limits) first. Do not run an external contributor's commands on a privileged host. Please submit small focused pull requests with the test command and result.
