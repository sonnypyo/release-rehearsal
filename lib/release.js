import { createHash } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validatePlan, runProbe } from './probe.js';

const limit = 128 * 1024 * 1024;
const safeName = /^[\w][\w.+-]{0,199}$/;
const sha = /^[0-9a-f]{64}$/i;
const hash = (data) => createHash('sha256').update(data).digest('hex');

function publishedHash({ name, digest }) {
  if (digest == null) return undefined;
  if (typeof digest !== 'string' || !digest.startsWith('sha256:') || !sha.test(digest.slice(7))) {
    throw Error('Invalid GitHub SHA-256 digest for ' + name);
  }
  return digest.slice(7).toLowerCase();
}

export function coordinates(repo, version) {
  if (!/^[\w-]+\/[\w-][\w.-]*$/.test(repo) || !/^v?\d[\w.+-]*$/.test(version)) {
    throw Error('Expected owner/repo and a numeric version such as 2.0.0');
  }
  return { repo, tag: version.startsWith('v') ? version : 'v' + version };
}

export function parseSums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const match = /^([a-f0-9]{64}) [ *](?:\.\/)?(.+)$/i.exec(line);
    if (!match || !safeName.test(match[2]) || sums.has(match[2])) {
      throw Error('Malformed or duplicate SHA256SUMS entry');
    }
    sums.set(match[2], match[1].toLowerCase());
  }
  if (!sums.size) throw Error('Empty SHA256SUMS');
  return sums;
}

async function download(url, max) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(60000),
    headers: { 'user-agent': 'release-rehearsal', 'accept-encoding': 'identity' },
  });
  if (!response.ok) throw Error('Public download returned HTTP ' + response.status);
  const chunks = [];
  let count = 0;
  for await (const chunk of response.body) {
    count += chunk.length;
    if (count > max) throw Error('Download exceeds declared size or limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function verify(report, get, directory, plan) {
  const { repo, tag, files } = report;
  const url = `https://api.github.com/repos/${repo}/releases/tags/${tag}`;
  const metadata = JSON.parse((await get(url, 4 * 1024 * 1024)).toString());
  const assets = metadata.assets;
  if (
    metadata.tag_name !== tag ||
    metadata.draft ||
    !Array.isArray(assets) ||
    !assets.length ||
    assets.length > 100
  ) {
    throw Error('Expected a published release with 1–100 assets');
  }
  const names = new Set();
  let size = 0;
  for (const asset of assets) {
    if (
      typeof asset.name !== 'string' ||
      !safeName.test(asset.name) ||
      names.has(asset.name.toLowerCase()) ||
      !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 ||
      asset.size > limit
    ) {
      throw Error('Unsupported asset name, duplicate or invalid size');
    }
    size += asset.size;
    names.add(asset.name.toLowerCase());
  }
  if (size > 4 * limit) throw Error('Release exceeds 512 MiB');
  const base = `https://github.com/${repo}/releases/download/${tag}/`;
  async function read(asset) {
    const data = await get(base + encodeURIComponent(asset.name), asset.size);
    if (data.length !== asset.size) throw Error('Truncated download of ' + asset.name);
    return data;
  }
  const manifest = assets.find((a) => a.name === 'SHA256SUMS');
  if (manifest && manifest.size > 65536) throw Error('Oversized SHA256SUMS');
  let sums = new Map();
  if (manifest) {
    const expected = publishedHash(manifest);
    const bytes = await read(manifest);
    // Check the original bytes before decoding or interpreting any entries.
    const actual = hash(bytes);
    if (expected && actual !== expected) throw Error('SHA-256 mismatch for SHA256SUMS');
    report.manifest = { name: manifest.name, sha256: actual, verified: expected !== undefined };
    sums = parseSums(bytes.toString());
  }
  for (const name of sums.keys()) {
    if (!assets.some((a) => a.name === name && a !== manifest))
      throw Error('Missing release asset ' + name);
  }
  for (const asset of assets) {
    if (asset === manifest) continue;
    const { name } = asset;
    const fromApi = publishedHash(asset);
    const expected = [sums.get(name), fromApi].filter((v) => v !== undefined);
    if (!expected.length) throw Error('Missing SHA-256 for ' + name);
    const data = await read(asset);
    const actual = hash(data);
    if (expected.some((v) => v !== actual)) {
      throw Error('SHA-256 mismatch for ' + name);
    }
    files.push({
      name,
      bytes: data.length,
      sha256: actual,
      source: sums.has(name) ? 'SHA256SUMS' : 'GitHub',
    });
    if (plan?.probes.some((p) => p.asset === name)) {
      await writeFile(join(directory, name), data, { flag: 'wx', mode: 0o644 });
      await chmod(join(directory, name), 0o644);
    }
  }
  if (!files.length) throw Error('No downloadable packages');
}

export async function check(repo, version, plan, { get = download, execute = runProbe } = {}) {
  const report = {
    ...coordinates(repo, version),
    checkedAt: new Date().toISOString(),
    files: [],
    runs: [],
    ok: false,
  };
  let directory;
  try {
    if (plan) {
      validatePlan(plan, report);
      directory = await mkdtemp(join(tmpdir(), 'release-rehearsal-'));
    }
    await verify(report, get, directory, plan);
    for (const probe of plan?.probes ?? []) {
      if (!report.files.some((f) => f.name === probe.asset && f.sha256 === probe.sha256)) {
        throw Error('Trusted digest or asset does not match ' + probe.asset);
      }
    }
    for (const probe of plan?.probes ?? []) {
      await execute(probe, directory);
      report.runs.push({ runtime: probe.runtime, asset: probe.asset, result: 'passed' });
    }
    report.ok = true;
  } catch (error) {
    report.error = error.message;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true });
  }
  return report;
}
