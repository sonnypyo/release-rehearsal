import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createDownloader } from '../lib/download.js';
import { check, coordinates, parseSums } from '../lib/release.js';

const repo = 'example/tool';
const sum = createHash('sha256').update('abc').digest('hex');
const probe = { runtime: 'npm', asset: 'app.tgz', sha256: sum, argv: ['node', 'index.js'] };
const plan = { repo, tag: 'v1', probes: [probe] };

function fake({ body = 'abc', sums = sum + '  app.tgz', assets = [], digest, manifestDigest } = {}) {
  return async (url) => {
    const files = [{ name: 'app.tgz', size: 3, digest }, ...assets];
    if (sums) files.push({ name: 'SHA256SUMS', size: sums.length, digest: manifestDigest });
    if (url === 'https://api.github.com/repos/example/tool/releases/tags/v1') {
      return Buffer.from(JSON.stringify({ tag_name: 'v1', assets: files }));
    }
    assert.ok(url.startsWith('https://github.com/example/tool/releases/download/v1/'));
    return Buffer.from(url.endsWith('SHA256SUMS') ? sums : body);
  };
}

async function simulateDownloads(responses, fixture = fake()) {
  const calls = [];
  const waits = [];
  const get = createDownloader({
    now: () => 100_000,
    wait: async (ms) => waits.push(ms),
    request: async (url, options) => {
      calls.push({ url, headers: options.headers });
      const failure = responses[calls.length - 1];
      return failure ? new Response('private error details', failure) : new Response(await fixture(url));
    },
  });
  const report = await check(repo, '1', null, { get, execute: assert.fail });
  return { report, calls, waits };
}

test('retry anonymous metadata once, waiting for both GitHub limits, then verify the bytes', async () => {
  const { report, calls, waits } = await simulateDownloads([
    {
      status: 403,
      headers: { 'retry-after': '2', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '105' },
    },
  ]);
  assert.equal(report.ok, true);
  assert.equal(report.files[0].sha256, sum);
  assert.deepEqual(waits, [5000]);
  assert.equal(calls.length, 4);
  assert.equal(calls[0].url, calls[1].url);
  for (const { headers } of calls) {
    assert.deepEqual(headers, { 'user-agent': 'release-rehearsal', 'accept-encoding': 'identity' });
  }
});

test('ordinary failures identify the request without retrying or exposing response text', async () => {
  for (const [status, headers] of [
    [403, {}],
    [403, { 'x-ratelimit-remaining': '2', 'x-ratelimit-reset': '105' }],
    [403, { 'retry-after': 'invalid' }],
    [404, { 'retry-after': '5' }],
  ]) {
    const { report, calls, waits } = await simulateDownloads([{ status, headers }]);
    assert.equal(report.ok, false);
    assert.equal(report.error, 'GitHub release metadata returned HTTP ' + status);
    assert.equal(calls.length, 1);
    assert.deepEqual(waits, []);
  }
  const { report } = await simulateDownloads([null, { status: 403 }]);
  assert.equal(report.error, 'Release asset SHA256SUMS returned HTTP 403');
});

test('a long reset window fails immediately without shortening the required delay', async () => {
  const { report, calls, waits } = await simulateDownloads([
    { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '221' } },
  ]);
  assert.match(report.error, /rate limit exceeds 120s/);
  assert.equal(calls.length, 1);
  assert.deepEqual(waits, []);
});

test('one retry budget covers metadata and all assets even if another limit is hit', async () => {
  const { report, calls, waits } = await simulateDownloads([
    { status: 429 },
    null,
    null,
    { status: 429, headers: { 'retry-after': '1' } },
  ]);
  assert.equal(report.ok, false);
  assert.match(report.error, /Release asset app\.tgz returned HTTP 429 .*retry already used/);
  assert.equal(calls.length, 4);
  assert.deepEqual(waits, [60_000]);
});

test('a retried asset must still match the published size and checksum', async () => {
  for (const [body, error] of [
    ['abcd', /exceeds declared size/],
    ['ab', /Truncated download/],
    ['bad', /SHA-256 mismatch for app\.tgz/],
  ]) {
    const { report, waits } = await simulateDownloads(
      [null, null, { status: 403, headers: { 'retry-after': '3' } }],
      fake({ body }),
    );
    assert.deepEqual(waits, [3000]);
    assert.equal(report.ok, false);
    assert.match(report.error, error);
    assert.deepEqual(report.files, []);
  }
});

test('default check never invokes a command', async () => {
  const report = await check(repo, '1', undefined, { get: fake(), execute: assert.fail });
  assert.equal(report.ok, true);
  assert.equal(report.files[0].sha256, sum);
  assert.deepEqual(report.runs, []);
});
test('accept GitHub digest when a manifest is absent', async () => {
  const report = await check(repo, 'v1', null, { get: fake({ sums: '', digest: 'sha256:' + sum }) });
  assert.equal(report.files[0].source, 'GitHub');
});
test('verify SHA256SUMS as published, including line endings, without counting it as a package', async () => {
  const sums = sum + ' *app.tgz\r\n';
  const digest = createHash('sha256').update(sums).digest('hex');
  const report = await check(repo, '1', null, {
    get: fake({ sums, manifestDigest: 'sha256:' + digest }),
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.manifest, { name: 'SHA256SUMS', sha256: digest, verified: true });
  assert.equal(report.files.length, 1);
});
test('parse plain and singly prefixed SHA256SUMS filenames with either marker', () => {
  for (const name of ['app.tgz', './app.tgz']) {
    for (const marker of [' ', '*']) {
      const sums = parseSums(sum.toUpperCase() + ' ' + marker + name + '\r\n');
      assert.deepEqual([...sums], [['app.tgz', sum]]);
    }
  }
});
test('reject duplicate SHA256SUMS filenames after removing one prefix', () => {
  for (const names of [
    ['app.tgz', './app.tgz'],
    ['./app.tgz', 'app.tgz'],
    ['./app.tgz', './app.tgz'],
  ]) {
    assert.throws(
      () => parseSums(names.map((name) => sum + '  ' + name).join('\n')),
      /Malformed or duplicate SHA256SUMS entry/,
    );
  }
});
test('reject paths, repeated prefixes and empty SHA256SUMS filenames', () => {
  for (const name of [
    'dir/app.tgz',
    './dir/app.tgz',
    '././app.tgz',
    '../app.tgz',
    './../app.tgz',
    '',
    './',
  ]) {
    assert.throws(() => parseSums(sum + '  ' + name), /Malformed or duplicate SHA256SUMS entry/);
  }
});
test('verify a prefixed manifest using its original bytes and flat download names', async () => {
  const sums = sum + ' *./app.tgz\r\n';
  const digest = createHash('sha256').update(sums).digest('hex');
  const get = fake({ sums, manifestDigest: 'sha256:' + digest });
  const calls = [];
  const report = await check(repo, '1', null, {
    get: async (url) => {
      calls.push(url);
      return get(url);
    },
    execute: assert.fail,
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.manifest, { name: 'SHA256SUMS', sha256: digest, verified: true });
  assert.deepEqual(report.files, [{ name: 'app.tgz', bytes: 3, sha256: sum, source: 'SHA256SUMS' }]);
  assert.deepEqual(calls, [
    'https://api.github.com/repos/example/tool/releases/tags/v1',
    'https://github.com/example/tool/releases/download/v1/SHA256SUMS',
    'https://github.com/example/tool/releases/download/v1/app.tgz',
  ]);
});
test('a legacy release with no API digest is distinguished from a verified manifest', async () => {
  const r = await check(repo, '1', null, { get: fake({ manifestDigest: null }) });
  assert.equal(r.ok, true);
  assert.equal(r.manifest.verified, false);
});
test('reject a conflicting manifest before parsing it or downloading any payload', async () => {
  const get = fake({ sums: 'not a checksum', manifestDigest: 'sha256:' + '0'.repeat(64) });
  const calls = [];
  const report = await check(repo, '1', plan, {
    get: async (url) => {
      calls.push(url);
      return get(url);
    },
    execute: assert.fail,
  });
  assert.equal(report.ok, false);
  assert.match(report.error, /mismatch for SHA256SUMS/);
  assert.equal(calls.length, 2);
  assert.deepEqual(report.files, []);
});
test('stage only pinned data and clean it up', async () => {
  let dir;
  const result = await check(repo, 'v1', plan, {
    get: fake(),
    execute: async (p, path) => {
      dir = path;
      assert.equal(await readFile(path + '/' + p.asset, 'utf8'), 'abc');
    },
  });
  assert.equal(result.runs.length, 1);
  await assert.rejects(stat(dir), { code: 'ENOENT' });
});
for (const [reason, options, match] of [
  ['corruption', { body: 'bad' }, /mismatch/],
  ['truncation', { body: 'ab' }, /Truncated/],
  ['no digest', { sums: '' }, /Missing SHA/],
  ['conflicting sources', { digest: 'sha256:' + '0'.repeat(64) }, /mismatch/],
  ['conflicting manifest', { manifestDigest: 'sha256:' + '0'.repeat(64) }, /mismatch for SHA256SUMS/],
  ['malformed manifest digest', { manifestDigest: 'sha256:broken' }, /Invalid.*SHA256SUMS/],
  ['malformed asset digest', { digest: 'broken' }, /Invalid.*app.tgz/],
  ['partial release', { sums: sum + '  missing.jar' }, /Missing release/],
  ['path traversal', { assets: [{ name: '../file', size: 3 }] }, /Unsupported/],
  ['case collision', { assets: [{ name: 'APP.tgz', size: 3 }] }, /duplicate/],
  ['size cap', { assets: [{ name: 'big', size: 2 ** 30 }] }, /size/],
]) {
  test('fail closed on ' + reason, async () => {
    let calls = 0;
    const r = await check(repo, '1', plan, { get: fake(options), execute: () => calls++ });
    assert.match(r.error, match);
    assert.equal(calls, 0);
  });
}
test('validate all pins before execution', async () => {
  const bad = { ...plan, probes: [probe, { ...probe, sha256: '0'.repeat(64) }] };
  let called = false;
  const r = await check(repo, '1', bad, {
    get: fake(),
    execute: () => {
      called = true;
    },
  });
  assert.match(r.error, /digest/);
  assert.equal(called, false);
});
test('refuse unbound or malformed configuration', async () => {
  for (const p of [
    { ...plan, repo: 'a/b' },
    { ...plan, tag: 'v2' },
    { ...plan, probes: [] },
    { ...plan, probes: [{ ...probe, argv: ['--privileged'] }] },
  ]) {
    const r = await check(repo, '1', p, { get: fake(), execute: assert.fail });
    assert.equal(r.ok, false);
  }
  assert.throws(() => coordinates('../bad', '1'));
  assert.throws(() => coordinates('org/app', 'v1/redirect'));
  assert.throws(() => parseSums(sum + '  a\n' + sum + ' *a'));
});
test('CLI emits machine-readable download failure and nonzero exit', () => {
  assert.throws(
    () =>
      execFileSync(
        process.execPath,
        [
          'cli.js',
          'check',
          repo,
          '--version',
          '1',
          '--format',
          'json',
          '--trusted-plan',
          'examples/caniglass.json',
        ],
        { stdio: 'pipe' },
      ),
    (e) => e.status === 1 && JSON.parse(e.stdout).ok === false,
  );
});
