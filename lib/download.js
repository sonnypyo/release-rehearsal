import { setTimeout as delay } from 'node:timers/promises';

const maxWait = 120_000;

function retryDelay({ status, headers }, now) {
  if (status !== 403 && status !== 429) return;
  const after = headers.get('retry-after');
  const exhausted = headers.get('x-ratelimit-remaining') === '0';
  if (status === 403 && after === null && !exhausted) return;

  const reset = exhausted ? headers.get('x-ratelimit-reset') : null;
  if (after === null && reset === null) return 60_000;
  // GitHub supplies seconds for Retry-After and Unix seconds for the reset.
  // Never guess a shorter delay when a header is malformed.
  if (after !== null && !/^\d+$/.test(after)) return;
  if (reset !== null && !/^\d+$/.test(reset)) return;
  const afterMs = after === null ? 0 : Number(after) * 1000;
  const resetMs = reset === null ? 0 : Number(reset) * 1000 - now();
  return Math.max(afterMs, resetMs);
}

async function readBytes(body, max, label) {
  const chunks = [];
  let count = 0;
  for await (const chunk of body ?? []) {
    count += chunk.length;
    if (count > max) throw Error(label + ' exceeds declared size or limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createDownloader({ request = fetch, wait = delay, now = Date.now } = {}) {
  // One retry for the entire check, including the manifest and all packages.
  let retried = false;
  return async function download(url, max, label) {
    for (;;) {
      const response = await request(url, {
        signal: AbortSignal.timeout(60_000),
        headers: { 'user-agent': 'release-rehearsal', 'accept-encoding': 'identity' },
      });
      if (response.ok) return readBytes(response.body, max, label);

      await response.body?.cancel();
      const message = label + ' returned HTTP ' + response.status;
      const ms = retryDelay(response, now);
      if (ms === undefined) throw Error(message);
      if (retried) throw Error(message + ' (rate limit, retry already used)');
      if (ms > maxWait) throw Error(message + ' (rate limit exceeds 120s wait budget)');
      retried = true;
      await wait(ms);
    }
  };
}
