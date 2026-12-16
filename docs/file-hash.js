import { bytesToHex } from './vendor/noble-hashes/utils.js';
import { sha256 } from './vendor/noble-hashes/sha2.js';
import { fileCountLimit, localFileLimit } from './release-check.js';

export const chunkSize = 1024 * 1024;

class FileIssue extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function expectedDigest(report, file) {
  const manifest = report.manifest;
  const match =
    manifest?.name === file.name ? manifest : report.files.find((f) => f.name === file.name);
  if (!match)
    throw new FileIssue('Unknown file', 'No matching filename. Choose an original release asset.');
  if (!match.sha256) throw new FileIssue('No digest', 'GitHub has no SHA-256 for this file.');
  if (match === manifest ? file.size > 65536 : file.size !== match.bytes)
    throw new FileIssue('Size mismatch', 'Size mismatch. Do not install this file.');
  if (!Number.isSafeInteger(file.size) || file.size < 0 || file.size > localFileLimit)
    throw new FileIssue('Too large', 'The browser limit is 2 GiB per file.');
  return match.sha256;
}

export async function compareFile(report, file, onProgress = () => {}) {
  const expected = expectedDigest(report, file);
  const hasher = sha256.create();
  try {
    let previous = -1;
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const end = Math.min(offset + chunkSize, file.size);
      const bytes = await file.slice(offset, end).arrayBuffer();
      if (bytes.byteLength !== end - offset) throw Error('Incomplete read');
      hasher.update(new Uint8Array(bytes));
      const percent = Math.floor((100 * end) / file.size);
      if (percent !== previous) onProgress(percent);
      previous = percent;
    }
    const hex = bytesToHex(hasher.digest());
    if (hex !== expected)
      throw new FileIssue('Mismatch', 'SHA-256 mismatch. Do not install this file.');
    return `SHA-256 matches ${report.repo} ${report.tag} · ${file.name}`;
  } finally {
    hasher.destroy();
  }
}

export async function checkBatch(report, files, emit) {
  if (!files.length || files.length > fileCountLimit) throw RangeError('Select 1–100 files.');
  for (const [index, file] of files.entries()) {
    emit({ index, progress: 0 });
    let result;
    try {
      await compareFile(report, file, (progress) => emit({ index, progress }));
      result = {
        matched: true,
        status: 'Matched',
        detail: 'SHA-256 matches the published digest.',
      };
    } catch (error) {
      result =
        error instanceof FileIssue
          ? { matched: false, status: error.status, detail: error.message }
          : {
              matched: false,
              status: 'Read error',
              detail: 'Cannot read this file. Select it again.',
            };
    }
    emit({ index, result });
  }
}
