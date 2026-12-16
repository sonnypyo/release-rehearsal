import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  commands,
  canCompare,
  localFileLimit,
  lookup,
  parseRelease,
  releaseURL,
  toReport,
} from '../docs/release-check.js';

import { compareFile, chunkSize, checkBatch } from '../docs/file-hash.js';

const repo = 'sample/tool';
const target = { repo, tag: 'v1.0.0' };
const sha256 = createHash('sha256').update('abc').digest('hex');
const asset = { name: 'demo.tgz', digest: 'sha256:' + sha256, state: 'uploaded', size: 3 };
const metadata = { tag_name: target.tag, draft: false, assets: [asset] };
const report = toReport(target, metadata);

test('latest, tag, copied link and shorthand resolve to one public release', async () => {
  for (const input of [
    repo,
    repo + '/releases',
    'https://github.com/sample/tool/releases/latest/',
    'sample/tool@v1.0.0',
    releaseURL(target),
  ]) {
    const result = await lookup(input, undefined, async (url, init) => {
      const path = input.includes('v1.') ? 'tags/v1.0.0' : 'latest';
      assert.equal(url, 'https://api.github.com/repos/sample/tool/releases/' + path);
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      assert.equal(init.referrerPolicy, 'no-referrer');
      return Response.json(metadata);
    });
    assert.deepEqual(result, report);
  }
});

test('copied release links round-trip tags with build metadata without double encoding', async () => {
  const build = { repo: 'k3s-io/k3s', tag: 'v1.37.3+k3s1' };
  const link = 'https://github.com/k3s-io/k3s/releases/tag/v1.37.3%2Bk3s1';
  assert.equal(releaseURL(build), link);
  assert.deepEqual(parseRelease(link), build);
  assert.deepEqual(parseRelease(link.replace('%2B', '%2b')), build);
  assert.deepEqual(parseRelease(build.repo + '@' + build.tag), build);
  const result = await lookup(link, undefined, async (url) => {
    assert.equal(url, 'https://api.github.com/repos/k3s-io/k3s/releases/tags/v1.37.3%2Bk3s1');
    return Response.json({ ...metadata, tag_name: build.tag });
  });
  assert.equal(result.tag, build.tag);
});

test('invalid origins, traversal, secrets in URLs and shell syntax fail before any network request', async () => {
  let calls = 0;
  for (const input of [
    '',
    'http://github.com/sample/tool',
    'https://github.com.evil.test/sample/tool',
    'https://u:p@github.com/sample/tool',
    'a/..',
    'owner/tool?token=123',
    'a/b@v1;ls',
    'a/b@v1${x}',
    'a/b@v1\nnext',
    'a/b/releases/tag/v1%2F2',
    'a/b/releases/tag/v1%2b%2f2',
    'a/b/releases/tag/v1%252B2',
    'a/b/releases/tag/v1%00',
    'a/b/releases/tag/v1%2',
    'a/b@v1%2B2',
    'a/b/releases/tag/v1/test',
  ]) {
    await assert.rejects(
      lookup(input, undefined, () => {
        calls++;
      }),
      /Enter owner/,
    );
  }
  assert.equal(calls, 0);
});

test('rate limits and permission errors give distinct guidance', async () => {
  for (const [status, headers, error] of [
    [404, {}, /No public/],
    [429, {}, /rate limit/],
    [403, { 'x-ratelimit-remaining': '0' }, /rate limit/],
    [403, {}, /HTTP 403/],
  ]) {
    await assert.rejects(
      lookup(repo, undefined, async () => new Response('secret', { status, headers })),
      error,
    );
  }
});

test('reject drafts, unexpected tags, oversized listings and malformed or ambiguous assets', () => {
  for (const diff of [
    { draft: true },
    { tag_name: 'v9' },
    { tag_name: 'v1 && whoami' },
    { assets: [asset, asset] },
    { assets: Array(101).fill(asset) },
    { assets: [{ ...asset, size: -1 }] },
    { assets: [{ ...asset, state: 'open' }] },
    { assets: [{ ...asset, name: '../asset' }] },
  ]) {
    assert.throws(() => toReport(target, { ...metadata, ...diff }));
  }
  assert.deepEqual(toReport(target, { ...metadata, assets: [] }).files, []);
});

test('never trust a download URL supplied by a response', () => {
  const file = toReport(target, {
    ...metadata,
    assets: [{ ...asset, browser_download_url: 'https://example.org' }],
  }).files[0];
  assert.deepEqual(file, { name: 'demo.tgz', sha256, bytes: 3, source: 'GitHub' });
});

test('file checks distinguish same-size corruption, size, unknown name and a correct hash', async () => {
  assert.match(
    await compareFile(report, new File(['abc'], asset.name)),
    /matches sample\/tool v1.0.0/,
  );
  for (const [name, body, message] of [
    [asset.name, '123', /SHA-256 mismatch/],
    [asset.name, 'a', /Size mismatch/],
    ['other', 'abc', /filename/],
  ]) {
    await assert.rejects(compareFile(report, new File([body], name)), message);
  }
});

test('missing hashes or oversized files cannot trigger a read or a match', async () => {
  for (const [digest, size, error] of [
    [null, 3, /no SHA/],
    ['sha256:abc', 3, /no SHA/],
    [asset.digest, localFileLimit + 1, /2 GiB/],
  ]) {
    const data = toReport(target, { ...metadata, assets: [{ ...asset, size, digest }] });
    await assert.rejects(compareFile(data, { name: asset.name, size, slice: assert.fail }), error);
  }
});

test('recorded checksum manifest comparison is supported and bounded', async () => {
  const recorded = { ...report, manifest: { name: 'SHA256SUMS', sha256 } };
  assert.match(await compareFile(recorded, new File(['abc'], 'SHA256SUMS')), /matches/);
  await assert.rejects(
    compareFile(recorded, { name: 'SHA256SUMS', size: 65537, arrayBuffer: assert.fail }),
    /Size mismatch/,
  );
});

test('only pinned download checks are generated for CLI-compatible releases', () => {
  const { cli, workflow } = commands(report);
  assert.match(cli, /check sample\/tool --version v1\.0\.0$/);
  assert.match(workflow, /sonnypyo\/release-rehearsal@[a-f0-9]{40}/);
  assert.match(workflow, /version: 'v1.0.0'/);
  assert.doesNotMatch(cli + workflow, /trusted-plan|secrets\.|contents: write/);
  for (const tag of ['1.0.0', 'nightly', 'vNext']) assert.ok(commands({ ...report, tag }).reason);
  for (const name of ['SHA256SUMS', 'bad name.tgz', '-a.tgz'])
    assert.ok(commands({ ...report, files: [{ ...report.files[0], name }] }).reason);
  assert.throws(() => commands({ ...report, repo: 'user/name;echo' }));
  assert.deepEqual(parseRelease('user/repo@v1.2.3+dev'), { repo: 'user/repo', tag: 'v1.2.3+dev' });
});

test('the local and CLI size limits stay independent', () => {
  for (const bytes of [128 * 1024 ** 2 + 1, localFileLimit]) {
    const file = { ...report.files[0], bytes };
    assert.ok(canCompare(file));
    assert.match(commands({ ...report, files: [file] }).reason, /size limits/);
  }
  assert.equal(canCompare({ sha256, bytes: localFileLimit + 1 }), false);
  assert.equal(canCompare({ bytes: 3 }), false);
});

test('incremental hashing matches node:crypto for empty and chunk-boundary files', async () => {
  for (const size of [0, 1, 63, 64, 65, chunkSize - 1, chunkSize, chunkSize * 2 + 1]) {
    const data = Buffer.alloc(size, 0x7a);
    if (size) data[size - 1] = 0x21;
    const sum = createHash('sha256').update(data).digest('hex');
    const target = { ...report, files: [{ name: asset.name, bytes: size, sha256: sum }] };
    const progress = [];
    await compareFile(target, new File([data], asset.name), (percent) => progress.push(percent));
    if (size) assert.equal(progress.at(-1), 100);
    assert.deepEqual(
      progress,
      [...new Set(progress)].sort((a, b) => a - b),
    );
  }
});

test('128 MiB plus one byte uses bounded sequential reads and a known digest', async () => {
  const size = 134217729;
  const zeroes = new ArrayBuffer(chunkSize);
  let offset = 0;
  const mock = {
    name: asset.name,
    size,
    slice(start, end) {
      assert.equal(start, offset);
      assert.ok(end > start && end <= size && end - start <= chunkSize);
      return {
        async arrayBuffer() {
          offset = end;
          return end - start === chunkSize ? zeroes : zeroes.slice(0, end - start);
        },
      };
    },
  };
  const file = {
    name: asset.name,
    bytes: size,
    sha256: '7ea6ce492b9f2e83db0190808df466a16da53a11f25ba786f46c26821243c687',
  };
  await compareFile({ ...report, files: [file] }, mock);
  assert.equal(offset, size);
});

test('a bad, unreadable or truncated file never stops the next one or leaks raw errors', async () => {
  const short = {
    name: asset.name,
    size: 3,
    slice() {
      return new Blob(['ab']);
    },
  };
  const broken = {
    ...short,
    slice() {
      throw Error('/private/path-not-for-display');
    },
  };
  const ok = new File(['abc'], asset.name);
  const events = [];
  await checkBatch(
    report,
    [ok, broken, short, new File(['xyz'], asset.name), new File(['xyz'], 'unknown'), ok],
    (e) => events.push(e),
  );
  const results = events.filter((e) => e.result);
  assert.deepEqual(
    results.map((e) => e.index),
    [0, 1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    results.map((e) => e.result.status),
    ['Matched', 'Read error', 'Read error', 'Mismatch', 'Unknown file', 'Matched'],
  );
  assert.doesNotMatch(JSON.stringify(events), /private|path-not-for-display/);
  for (const files of [[], Array(101).fill(ok)])
    await assert.rejects(checkBatch(report, files, assert.fail), RangeError);
  const many = [];
  await checkBatch(report, Array(100).fill(ok), (e) => {
    if (e.result) many.push(e.result.matched);
  });
  assert.equal(many.filter(Boolean).length, 100);
});
