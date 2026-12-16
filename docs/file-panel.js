import { fileCountLimit } from './release-check.js';

const $ = (id) => document.getElementById(id);
const idleTimeout = 30000;

function fileRow(file) {
  const row = document.createElement('li');
  const name = document.createElement('bdi');
  name.textContent = file.name;
  const status = document.createElement('span');
  status.className = 'badge';
  status.textContent = 'Waiting';
  const progress = document.createElement('progress');
  progress.max = 100;
  progress.value = 0;
  progress.hidden = true;
  progress.setAttribute('aria-label', 'Checking ' + file.name);
  const detail = document.createElement('p');
  row.className = 'skip';
  row.append(name, status, progress, detail);
  return {
    row,
    update(value) {
      row.className = 'metadata';
      progress.hidden = false;
      progress.value = value;
      status.textContent = 'Checking ' + value + '%';
    },
    finish(label, message, kind) {
      progress.hidden = true;
      row.className = kind;
      status.textContent = label;
      detail.textContent = message;
    },
  };
}

export function createFilePanel() {
  const input = $('local');
  const drop = $('drop');
  const warning = $('file-warning');
  let report;
  let worker;
  let timer;
  let batch;

  function dispose() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
  }

  function finish(message) {
    clearTimeout(timer);
    batch = undefined;
    $('out').textContent = message;
    const restoreFocus = document.activeElement === $('stop');
    $('stop').hidden = true;
    $('clear').hidden = false;
    if (restoreFocus) $('clear').focus();
  }

  function interrupt(reason) {
    dispose();
    if (!batch) return;
    const { rows, completed, matches } = batch;
    for (const row of rows.slice(completed)) row.finish('Not checked', '', 'skip');
    finish(reason + ' · ' + matches + ' matched · ' + (rows.length - completed) + ' not checked');
  }

  function reset() {
    if (batch) dispose();
    batch = undefined;
    input.value = '';
    warning.textContent = '';
    $('out').textContent = '';
    $('queue').replaceChildren();
    $('batch').hidden = true;
    drop.classList.remove('dragging');
  }

  function watch() {
    clearTimeout(timer);
    timer = setTimeout(() => interrupt('Check timed out. Choose files to retry.'), idleTimeout);
  }

  function receive({ data }) {
    if (!batch) return;
    watch();
    const { rows, matches, completed } = batch;
    if (data.done && completed === rows.length) {
      const review = rows.length - matches;
      if (review) {
        finish(matches + ' matched · Review ' + review + (review === 1 ? ' file' : ' files'));
      } else {
        finish(
          matches === 1
            ? '1 file matched · SHA-256'
            : 'All ' + matches + ' files matched · SHA-256',
        );
      }
      return;
    }
    if (data.failed || data.index !== completed || !rows[completed]) {
      interrupt('Check interrupted. Choose files to retry.');
      return;
    }
    if (data.result) {
      const { matched, status, detail } = data.result;
      if (matched) batch.matches++;
      rows[completed].finish(status, matched ? '' : detail, matched ? 'pass' : 'fail');
      batch.completed++;
    } else {
      if (data.progress === 0)
        $('out').textContent = 'Checking file ' + (completed + 1) + ' of ' + rows.length;
      rows[completed].update(data.progress);
    }
  }

  // Preload the same-origin hashing code before selection. Only one worker processes files.
  function prepare() {
    if (worker) return;
    const failed = () => {
      interrupt('Local checker unavailable.');
      warning.textContent =
        'Cannot start the local checker. Reload this page or use a local SHA-256 utility.';
    };
    try {
      const instance = new Worker(new URL('./hash-worker.js', import.meta.url), { type: 'module' });
      worker = instance;
      instance.onmessage = (event) => {
        if (worker === instance) receive(event);
      };
      instance.onerror = instance.onmessageerror = () => {
        if (worker === instance) failed();
      };
    } catch {
      failed();
    }
  }

  function start(selection) {
    if (!report || !selection.length) return;
    if (selection.length > fileCountLimit) {
      warning.textContent =
        'Choose up to ' + fileCountLimit + ' files. This selection was skipped.';
      input.value = '';
      return;
    }
    const files = Array.from(selection);
    reset();
    prepare();
    if (!worker) return;
    const rows = files.map(fileRow);
    batch = { rows, completed: 0, matches: 0 };
    $('queue').replaceChildren(...rows.map((r) => r.row));
    $('batch').hidden = $('stop').hidden = false;
    $('clear').hidden = true;
    $('out').textContent = 'Starting checks…';
    watch();
    try {
      worker.postMessage({ report, files });
    } catch {
      interrupt('Cannot open these files. Choose files to retry.');
    }
  }

  input.onchange = () => start(input.files);
  $('stop').onclick = () => interrupt('Stopped');
  $('clear').onclick = () => {
    reset();
    input.focus();
  };
  drop.ondragover = (event) => {
    event.preventDefault();
    if (event.dataTransfer.types.includes('Files')) {
      event.dataTransfer.dropEffect = 'copy';
      drop.classList.add('dragging');
    }
  };
  drop.ondragleave = (event) => {
    if (!drop.contains(event.relatedTarget)) drop.classList.remove('dragging');
  };
  drop.ondrop = (event) => {
    event.preventDefault();
    drop.classList.remove('dragging');
    const files = event.dataTransfer.files;
    if (files.length) start(files);
    else warning.textContent = 'Drop files from your device or use Choose files.';
  };

  return {
    show(next) {
      reset();
      report = next;
      $('compare').hidden = !report;
      if (report) prepare();
    },
  };
}
