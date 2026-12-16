import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  commands,
  compareFile,
  lookup,
  parseRelease,
  releaseURL,
  toReport,
} from '../docs/release-check.js';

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
    [asset.digest, 134217729, /128 MiB/],
  ]) {
    const data = toReport(target, { ...metadata, assets: [{ ...asset, size, digest }] });
    await assert.rejects(
      compareFile(data, { name: asset.name, size, arrayBuffer: assert.fail }),
      error,
    );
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
