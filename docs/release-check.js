const maxFile = 128 * 1024 * 1024;
const cliTag = /^v[0-9][\w.+-]*$/;
const safeTag = /^[A-Za-z0-9][\w.+-]{0,127}$/;
const invalid = 'Enter owner/repo or a public GitHub release URL with a simple tag.';

export function parseRelease(input) {
  // Accept only known GitHub routes. Never fetch a user-supplied URL.
  const match =
    /^(?:https:\/\/github\.com\/)?([a-z\d][a-z\d-]{0,38})\/([\w.-]{1,100})(?:\/releases(?:\/latest|\/tag\/([^/]+))?|@([^/]+))?\/?$/i.exec(
      input.trim(),
    );
  if (!match || /^\.{1,2}$/.test(match[2])) throw Error(invalid);
  const tag = match[3] ?? match[4];
  if (tag && !safeTag.test(tag)) throw Error(invalid);
  return { repo: match[1] + '/' + match[2], tag };
}

export function releaseURL({ repo, tag }) {
  return (
    `https://github.com/${repo}/releases/` + (tag ? 'tag/' + encodeURIComponent(tag) : 'latest')
  );
}

export function toReport(request, data) {
  const tag = data?.tag_name;
  if (
    data?.draft ||
    typeof tag !== 'string' ||
    !safeTag.test(tag) ||
    (request.tag && request.tag !== tag) ||
    !Array.isArray(data.assets)
  ) {
    throw Error('GitHub did not return the requested public release with a supported tag.');
  }
  if (data.assets.length > 100)
    throw Error('More than 100 files. Open the release on GitHub to inspect it.');
  const names = new Set();
  const files = data.assets.map(({ name, size, digest, state }) => {
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 255 ||
      /[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(name) ||
      name === '.' ||
      name === '..' ||
      names.has(name) ||
      !Number.isSafeInteger(size) ||
      size < 0 ||
      state !== 'uploaded'
    ) {
      throw Error(
        'A release file has invalid or incomplete metadata. Check the release on GitHub.',
      );
    }
    names.add(name);
    const sha256 =
      typeof digest === 'string'
        ? /^sha256:([a-f\d]{64})$/i.exec(digest)?.[1].toLowerCase()
        : undefined;
    return { name, bytes: size, sha256, source: 'GitHub' };
  });
  return { repo: request.repo, tag, files };
}

export async function lookup(input, signal, request = fetch) {
  const target = parseRelease(input);
  const route = target.tag ? 'tags/' + encodeURIComponent(target.tag) : 'latest';
  const response = await request(`https://api.github.com/repos/${target.repo}/releases/${route}`, {
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    signal,
    headers: { Accept: 'application/vnd.github+json' },
  });
  if (response.status === 404)
    throw Error('No public release found. Check the repository and tag, or try an example.');
  if (
    response.status === 429 ||
    (response.status === 403 &&
      (response.headers.get('x-ratelimit-remaining') === '0' ||
        response.headers.has('retry-after')))
  ) {
    throw Error('GitHub rate limit reached. Try again later or open the recorded example.');
  }
  if (!response.ok)
    throw Error(`GitHub returned HTTP ${response.status}. Check public access or try later.`);
  return toReport(target, await response.json());
}

export function canCompare(asset) {
  return !!asset.sha256 && asset.bytes <= maxFile;
}

export async function compareFile(report, file) {
  const manifest = report.manifest;
  const match =
    manifest?.name === file.name ? manifest : report.files.find((f) => f.name === file.name);
  if (!match) throw Error('No asset with that filename. Choose a file listed for this release.');
  if (!match.sha256) throw Error('GitHub has no SHA-256 for this file. No comparison was made.');
  if (match === manifest ? file.size > 65536 : file.size !== match.bytes)
    throw Error('Size mismatch. Do not install this file.');
  if (file.size > maxFile)
    throw Error('The browser limit is 128 MiB. Check the digest with a local utility.');
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== match.sha256) throw Error('SHA-256 mismatch. Do not install this file.');
  return `SHA-256 matches ${report.repo} ${report.tag} · ${file.name}`;
}

export function commands({ repo, tag, files }) {
  // Keep the generated commands within the pinned CLI's supported coordinates and limits.
  const parsed = parseRelease(repo + '@' + tag);
  if (parsed.repo !== repo || !cliTag.test(tag) || !/^[\w-]+\/[\w-][\w.-]*$/.test(repo))
    return { reason: 'The v0.1.2 CLI requires a tag such as v1.2.3 and a supported owner/repo.' };
  if (
    !files.some((f) => f.name !== 'SHA256SUMS') ||
    files.some(
      (f) =>
        !/^\w[\w.+-]{0,199}$/.test(f.name) ||
        !f.bytes ||
        f.bytes > maxFile ||
        (f.name === 'SHA256SUMS' && f.bytes > 65536),
    ) ||
    new Set(files.map((f) => f.name.toLowerCase())).size !== files.length ||
    files.reduce((n, f) => n + f.bytes, 0) > 4 * maxFile
  )
    return { reason: 'This release is outside the CLI’s file name, count or size limits.' };
  return {
    cli: `npm install --ignore-scripts https://github.com/sonnypyo/release-rehearsal/releases/download/v0.1.2/release-rehearsal-0.1.2.tgz
npx --no-install release-rehearsal check ${repo} --version ${tag}`,
    workflow: `name: Check public release
on: workflow_dispatch
permissions:
  contents: read
jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/setup-node@v7
        with:
          node-version: 22
      - uses: sonnypyo/release-rehearsal@4c97a84451247baa90ebd55d4d05f75e322340db # v0.1.2
        with:
          repository: '${repo}'
          version: '${tag}'`,
  };
}
