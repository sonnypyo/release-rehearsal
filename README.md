# Release Rehearsal

**Did you get the right file from a GitHub release?** Paste a public release URL and drop up to 100 files, each up to 2 GiB. Compare their SHA-256 digests in your browser. Your files stay on your device.

[**Check a release**](https://sonnypyo.github.io/release-rehearsal/) · [Try v0.1.2](https://sonnypyo.github.io/release-rehearsal/#release=sonnypyo/release-rehearsal@v0.1.2) · [한국어](README.ko.md) · [Download](https://github.com/sonnypyo/release-rehearsal/releases/tag/v0.1.2) · [Contribute](CONTRIBUTING.md)

[![Release Rehearsal matching both the v0.1.2 archive and SHA256SUMS on the device](https://raw.githubusercontent.com/sonnypyo/release-rehearsal/main/docs/checker.png)](https://sonnypyo.github.io/release-rehearsal/#release=sonnypyo/release-rehearsal@v0.1.2)

## Try it with a real download

1. [Download the v0.1.2 archive](https://github.com/sonnypyo/release-rehearsal/releases/download/v0.1.2/release-rehearsal-0.1.2.tgz). Leave it compressed. You can also download [SHA256SUMS](https://github.com/sonnypyo/release-rehearsal/releases/download/v0.1.2/SHA256SUMS) to check both files together.
2. [Open its release](https://sonnypyo.github.io/release-rehearsal/#release=sonnypyo/release-rehearsal@v0.1.2) and drop the files or click **Choose files**. Keep the original filenames. Each file is checked separately against its published size and SHA-256.
3. Try your own public `owner/repo` for the latest release or paste a GitHub release URL. **Copy Markdown** gives you a link for your README. It opens that tag and never includes your file or your local result.

### Local verification

The browser requests public metadata from GitHub. Only submit public repository names and tags. If the API is unavailable, **Recorded example** opens the saved caniglass report.

- The page lists up to 100 uploaded assets. A local check needs a published SHA-256. A match confirms the bytes agree with the digest. It cannot establish the publisher’s identity or the safety of the program.
- The checker reads one file at a time in 1 MiB chunks in a Web Worker. Progress is per file. A missing digest, unexpected filename, read error or mismatch leaves the other files in the queue. Never install a mismatched file.
- **Stop** preserves completed rows and marks the rest as unchecked. **Clear** removes the results. Selecting again, changing releases or reloading starts fresh. If a check stalls for 30 seconds, select the files again.
- The page ships a local copy of the SHA-256 modules from [@noble/hashes](https://github.com/paulmillr/noble-hashes) under its [MIT license](https://github.com/sonnypyo/release-rehearsal/blob/main/docs/vendor/noble-hashes/LICENSE).

## Check a release

The CLI downloads all assets anonymously, checks their bytes and can optionally test npm and Python installations. Use Node.js 22 or newer. The CLI has no runtime dependencies and uses no GitHub token.

```sh
git clone --depth 1 --branch v0.1.2 https://github.com/sonnypyo/release-rehearsal.git
cd release-rehearsal
node cli.js check sonnypyo/caniglass --version 2.0.0
```

Or install directly from the public tarball in an empty project.

```sh
npm install --ignore-scripts https://github.com/sonnypyo/release-rehearsal/releases/download/v0.1.2/release-rehearsal-0.1.2.tgz
npx --no-install release-rehearsal check sonnypyo/caniglass --version 2.0.0 --format markdown
```

Use `--format json` for automation. Exit codes are 0 for success, 1 for a failed check and 2 for invalid invocation or setup. The default command only reads metadata and downloads. It never starts Docker or runs downloaded code.

### Test the first run

Review [the example plan](examples/caniglass.json) before running it. Use a disposable Linux Docker environment with access to the temporary directory. Docker Desktop with Linux containers also works.

```sh
node cli.js check sonnypyo/caniglass --version 2.0.0 --trusted-plan examples/caniglass.json --format json
```

The example checks that both the [Can I Glass?](https://github.com/sonnypyo/caniglass) CLI and Python API return three exact matches for a display plus microphone request. See the [recorded result](https://github.com/sonnypyo/release-rehearsal/blob/main/docs/report.json). The web report includes two explicitly simulated failures and can check a local download entirely in your browser.

For your project, pin `repo`, `tag` and an independently verified `sha256` for every probe. Set `runtime` to `npm` (a .tgz) or `python` (a compatible .whl). Supply `argv` as an executable and arguments. Each command runs in /tmp inside a fresh container and must exit zero within 30 seconds. Use `./node_modules/.bin/your-tool` or `python -c` with your assertion. A plan can have up to eight probes.

### GitHub Actions

```yaml
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - uses: sonnypyo/release-rehearsal@v0.1.2
        with:
          repository: sonnypyo/caniglass
          version: '2.0.0'
```

For install checks, check out your own reviewed plan with persisted credentials disabled, pin this action to a reviewed commit and set the optional `trusted-plan` input to the local path. See [our CI](https://github.com/sonnypyo/release-rehearsal/blob/main/.github/workflows/test.yml). Use trusted branches and runners. The action blocks execution on pull request events.

## Trust boundary and limits

- The CLI and Action require public GitHub releases with tags like `v2.0.0`. They accept 1–100 simple ASCII asset names, at most 128 MiB per file and 512 MiB total. GitHub's anonymous request limits apply.
- HTTP errors identify the metadata request or asset. A check retries at most once for HTTP 429 or HTTP 403 with a numeric `Retry-After` or exhausted quota. It honors GitHub's delay and reset time, waiting up to 120 seconds. Longer waits fail immediately. A plain 403 is never retried.
- Assets need a GNU-style `SHA256SUMS` line or GitHub SHA-256 digest. When both exist, both must match. These checks detect inconsistent bytes. Authenticity requires an independent trust source.
- The manifest itself is hashed before parsing. If GitHub supplies its digest, a mismatch stops the run before package downloads. Older releases with no manifest digest show `manifest.verified: false` in JSON. The separate `files` list counts only the other assets.
- Only pass a plan you wrote or audited. Containers use pinned images, non-root users, a read-only system, resource limits and a disposable volume. The installer sees one read-only package. npm may fetch dependencies from the public registry with lifecycle scripts disabled. Transitive dependencies may change. Python uses no index and installs no dependencies.
- Both first runs have networking disabled. No host credentials are passed by the tool. Container isolation has limits. Keep Docker and host proxy configuration free of secrets. Do not execute untrusted pull requests or package code.
- Output from commands stays out of the published report. To debug, reproduce the indicated install or first-run stage on an isolated host.

[MIT](LICENSE) · Also building [XR Session Lab](https://github.com/sonnypyo/xr-session-lab)
