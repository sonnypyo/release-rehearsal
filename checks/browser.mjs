import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import axe from 'axe-core';

const docs = new URL('../docs/', import.meta.url);
const vendor = ['sha2.js', '_md.js', '_u64.js', 'utils.js', 'LICENSE'];
for (const name of vendor) {
  const pinned = new URL('../node_modules/@noble/hashes/' + name, import.meta.url);
  assert.deepEqual(
    await readFile(new URL('vendor/noble-hashes/' + name, docs)),
    await readFile(pinned),
    name,
  );
}

const origin = 'https://checks.test/';
const site = new Set([
  'index.html',
  'style.css',
  'report.js',
  'report.json',
  'release-check.js',
  'file-panel.js',
  'file-hash.js',
  'hash-worker.js',
  ...vendor.map((name) => 'vendor/noble-hashes/' + name),
]);
const digest = 'sha256:' + createHash('sha256').update('abc').digest('hex');
const file = { name: 'archive.zip', size: 3, digest, state: 'uploaded' };
const metadata = {
  tag_name: 'v1.0.0',
  assets: [
    file,
    { ...file, name: 'legacy.zip', digest: null },
    {
      ...file,
      name: 'large.bin',
      size: 134217729,
      digest: 'sha256:7ea6ce492b9f2e83db0190808df466a16da53a11f25ba786f46c26821243c687',
    },
  ],
};

async function exercise(browser) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 920 },
    serviceWorkers: 'block',
  });
  const requests = [],
    unexpected = [],
    errors = [];
  await context.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    requests.push(url);
    if (req.method() === 'GET' && url.startsWith(origin)) {
      const name = url.slice(origin.length).split('#')[0] || 'index.html';
      if (site.has(name)) return route.fulfill({ path: fileURLToPath(new URL(name, docs)) });
      if (name === 'favicon.ico') return route.fulfill({ status: 204 });
    }
    if (
      req.method() === 'GET' &&
      url === 'https://api.github.com/repos/sample/tool/releases/tags/v1.0.0'
    )
      return route.fulfill({ json: metadata, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (
      req.method() === 'GET' &&
      url === 'https://api.github.com/repos/sample/tool/releases/tags/v1.0.0%2Bbuild'
    )
      return route.fulfill({
        json: { ...metadata, tag_name: 'v1.0.0+build' },
        headers: { 'Access-Control-Allow-Origin': '*' },
      });
    unexpected.push(url);
    return route.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (error) => errors.push(error.message));
  const el = (id) => page.locator('#' + id);
  const has = (id, pattern) => el(id).filter({ hasText: pattern }).waitFor();
  const states = () => page.locator('#queue .badge').allTextContents();
  const choose = (items) =>
    el('local').setInputFiles(
      items.map(([name, text]) => ({
        name,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(text),
      })),
    );
  const checkLayout = async (width) => {
    await page.setViewportSize({ width, height: 900 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'layout at ' + width,
    );
  };
  const audit = async () => {
    const violations = await page.evaluate(async () => {
      const { violations } = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      });
      return violations.map((v) => [v.id, v.nodes.map((n) => n.target)]);
    });
    assert.deepEqual(violations, []);
  };
  await page.goto(origin);
  await has('status', 'All checks passed');
  await page.evaluate(axe.source);
  await audit();
  await el('scenario').selectOption('hash');
  assert.equal(await el('compare').isVisible(), false);
  await el('repo').fill('sample/tool@v1.0.0');
  await el('inspect').click();
  await has('status', '2 of 3');
  assert.equal(page.url(), origin + '#release=sample/tool@v1.0.0');
  assert.equal(await el('snippets').isVisible(), false);
  await choose([[file.name, 'abc']]);
  await has('out', '1 file matched');
  const initial = requests.length;
  const long = 'x'.repeat(180) + '.zip';
  await choose([
    [file.name, 'abc'],
    [file.name, 'bad'],
    ['legacy.zip', 'abc'],
    [long, 'abc'],
    [file.name, 'ab'],
  ]);
  await has('out', 'Review 4 files');
  assert.deepEqual(await states(), [
    'Matched',
    'Mismatch',
    'No digest',
    'Unknown file',
    'Size mismatch',
  ]);
  assert.equal(requests.length, initial);
  for (const width of [1280, 768, 390, 320]) await checkLayout(width);
  await audit();
  await el('clear').focus();
  await page.keyboard.press('Enter');
  assert.equal(await el('queue').locator('li').count(), 0);
  assert.ok(await el('local').evaluate((input) => input === document.activeElement));
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['abc'], 'archive.zip'));
    dataTransfer.items.add(new File(['abc'], 'archive.zip'));
    document
      .querySelector('#drop')
      .dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  });
  await has('out', 'All 2 files matched');
  assert.equal(requests.length, initial);
  console.log(
    'Verified vendor files, reports, selections, drag and drop, privacy, layout and axe scans',
  );

  const largeBatch = () =>
    page.evaluate(() => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['abc'], 'archive.zip'));
      const chunk = new Blob([new Uint8Array(1024 * 1024)]);
      dataTransfer.items.add(new File([...Array(128).fill(chunk), new Uint8Array(1)], 'large.bin'));
      const input = document.querySelector('#local');
      input.files = dataTransfer.files;
      input.dispatchEvent(new Event('change'));
    });
  // Stop at the first progress update, even on a fast runner.
  await page.evaluate(() => {
    const queue = document.querySelector('#queue');
    const observer = new MutationObserver(() => {
      if (queue.querySelector('li:last-child progress')?.value > 0) {
        observer.disconnect();
        document.querySelector('#stop').click();
      }
    });
    observer.observe(queue, { attributes: true, attributeFilter: ['value'], subtree: true });
  });
  await largeBatch();
  await has('out', 'Stopped');
  assert.deepEqual(await states(), ['Matched', 'Not checked']);
  await largeBatch();
  await has('out', 'All 2 files matched');
  assert.deepEqual(await states(), ['Matched', 'Matched']);
  await page.evaluate(() => {
    const dataTransfer = new DataTransfer();
    for (let i = 0; i < 101; i++) dataTransfer.items.add(new File(['abc'], 'archive.zip'));
    document
      .querySelector('#drop')
      .dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
  });
  await has('file-warning', '100 files');
  assert.deepEqual(await states(), ['Matched', 'Matched']);
  await largeBatch();
  await el('demo').click();
  await has('status', 'All checks passed');
  assert.equal(await el('batch').isVisible(), false);
  assert.equal(await el('queue').innerText(), '');
  // A worker that makes no progress must time out and allow a fresh check.
  await page.clock.install();
  await page.evaluate(() => {
    const worker = window.Worker;
    window.Worker = class {
      constructor() {
        window.Worker = worker;
      }
      postMessage() {}
      terminate() {}
    };
  });
  await page.evaluate(() => {
    const el = document.querySelector('#local');
    const data = new DataTransfer();
    data.items.add(new File(['abc'], 'archive.zip'));
    el.files = data.files;
    el.dispatchEvent(new Event('change'));
    document.querySelector('#stop').click();
  });
  await choose([[file.name, 'abc']]);
  await page.clock.fastForward(31000);
  await has('out', 'timed out');
  await el('repo').fill('sample/tool@v1.0.0');
  await el('inspect').click();
  await has('status', '2 of 3');
  await choose([[file.name, 'abc']]);
  await has('out', '1 file matched');
  const buildLink = 'https://github.com/sample/tool/releases/tag/v1.0.0%2Bbuild';
  await el('repo').fill(buildLink);
  await el('inspect').click();
  await has('tag', 'v1.0.0+build');
  assert.equal(await el('target').getAttribute('href'), buildLink);
  assert.equal(page.url(), origin + '#release=sample/tool@v1.0.0+build');
  assert.deepEqual(unexpected, []);
  assert.deepEqual(errors, []);
  console.log('Verified cancellation, retry, 128 MiB + 1 byte and switching releases');
}

const browser = await chromium.launch({ channel: 'chrome', chromiumSandbox: true, headless: true });
try {
  await exercise(browser);
} finally {
  await browser.close();
}
