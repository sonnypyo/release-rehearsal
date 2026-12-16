import { checkBatch } from './file-hash.js';

self.onmessage = async ({ data }) => {
  try {
    await checkBatch(data.report, data.files, (event) => self.postMessage(event));
    self.postMessage({ done: true });
  } catch {
    self.postMessage({ failed: true });
  }
};
