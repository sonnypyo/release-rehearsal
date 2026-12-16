import { canCompare, commands, compareFile, lookup, releaseURL } from './release-check.js';

const $ = (id) => document.getElementById(id);
let current;
let request;
let fileCheck = 0;
let copies = 0;
const example = 'sonnypyo/release-rehearsal@v0.1.2';

function element(tag, text, cls = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = cls;
  return el;
}

function recordedStages(report, mode) {
  const corrupt = mode === 'hash';
  const real = mode === 'real';
  $('source').textContent = real
    ? 'Recorded example · ' + report.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC'
    : 'Simulated failure · example';
  $('status').textContent = real
    ? 'All checks passed'
    : corrupt
      ? 'Checksum mismatch'
      : 'First run failed';
  $('detail').textContent = real
    ? 'Both packages returned 3 matches for display and microphone access.'
    : corrupt
      ? 'Example only. The Python wheel differs from its published SHA-256.'
      : 'Example only. The Python package returned no matches instead of 3.';
  const stages = [
    ['Public downloads', report.files.length + ' files · no login', 'pass'],
    ['SHA-256', corrupt ? '1 file rejected' : 'All digests match', corrupt ? 'fail' : 'pass'],
    [
      'Install & run',
      real
        ? report.runs.map((r) => r.runtime).join(' + ')
        : corrupt
          ? 'Skipped'
          : 'Python assertion failed',
      real ? 'pass' : corrupt ? 'skip' : 'fail',
    ],
  ];
  $('pipeline').replaceChildren(
    ...stages.map(([name, note, state]) => {
      const step = element('div', '', 'step ' + state);
      const label = element('strong', name);
      label.prepend(element('b', { pass: '✓', fail: '!', skip: '–' }[state]));
      step.append(label, element('p', note));
      return step;
    }),
  );
}

function assetRow(file, report, mode) {
  const recorded = mode !== 'live';
  const corrupt = mode === 'hash' && file.name.endsWith('.whl');
  const badge = corrupt
    ? 'Mismatch'
    : recorded
      ? 'Verified'
      : file.sha256
        ? 'Published'
        : 'No digest';
  const row = element(
    'details',
    '',
    corrupt ? 'fail' : recorded ? 'pass' : file.sha256 ? 'metadata' : 'skip',
  );
  const summary = element('summary', '');
  summary.append(
    element('span', file.name),
    element('span', file.bytes.toLocaleString('en') + ' B', 'meta'),
    element('span', badge, 'badge'),
  );
  const info = element('div', '');
  if (file.sha256) info.append(element('code', file.source + ' · SHA-256 ' + file.sha256));
  if (!file.sha256)
    info.append(element('p', 'GitHub did not publish a SHA-256 digest for this file.'));
  else if (!canCompare(file))
    info.append(element('p', 'This file exceeds the 128 MiB browser limit.'));
  const link = element('a', 'Download original ↗');
  link.href =
    'https://github.com/' +
    report.repo +
    '/releases/download/' +
    encodeURIComponent(report.tag) +
    '/' +
    encodeURIComponent(file.name);
  info.append(link);
  row.append(summary, info);
  return row;
}

function showCommand(type) {
  const cli = type === 'cli';
  $('cli').setAttribute('aria-pressed', String(cli));
  $('workflow').setAttribute('aria-pressed', String(!cli));
  $('command').textContent = current.snippets[type];
  $('copy').textContent = cli ? 'Copy command' : 'Copy YAML';
  $('instructions').textContent = cli
    ? 'Use an empty directory with Node.js 22+ and npm. These commands run the checker without executing the release packages.'
    : 'Save as .github/workflows/release-check.yml on the default branch. Start it manually in Actions.';
}

function render(report, mode) {
  const live = mode === 'live';
  const sampleFailure = !live && mode !== 'real';
  fileCheck++;
  $('local').value = '';
  $('out').textContent = '';
  $('switch').hidden = live;
  $('sharing').hidden = !live;
  $('json').hidden = live;
  $('pipeline').hidden = live;
  $('target').textContent = report.repo;
  $('target').href = releaseURL(report);
  $('tag').textContent = report.tag;
  $('results').className = live ? 'metadata' : sampleFailure ? 'fail' : 'pass';
  $('count').textContent = report.files.length;
  const available = report.files.filter(canCompare);
  $('compare').hidden = sampleFailure || (!available.length && !report.manifest);
  if (live) {
    const total = report.files.length;
    const hashes = report.files.filter((f) => f.sha256).length;
    $('source').textContent = 'Live GitHub metadata';
    $('status').textContent = total
      ? `${hashes} of ${total} files have SHA-256 digests`
      : 'No uploaded assets';
    $('detail').textContent = total
      ? 'Files have not been downloaded, installed or run.'
      : 'GitHub’s automatic source archives are excluded. Try another release.';
    $('hint').textContent = !total
      ? ''
      : !available.length
        ? 'No comparable files. Local checks require a GitHub SHA-256 and a file up to 128 MiB.'
        : 'Expand a file to see the published digest. A matching digest alone cannot establish who published a file.';
  } else {
    recordedStages(report, mode);
    $('hint').textContent = sampleFailure
      ? 'This simulation links to the original release assets.'
      : 'The recorded run verified SHA256SUMS. Expand a file to view its digest.';
  }
  $('files').replaceChildren(...report.files.map((f) => assetRow(f, report, mode)));
  const snippets = commands(report);
  current = { report, snippets };
  $('automation').hidden = sampleFailure || !report.files.length;
  $('snippets').hidden = !!snippets.reason;
  $('reason').textContent =
    snippets.reason ??
    'Download and verify the release assets anonymously. Installation tests require a separate trusted plan.';
  if (!snippets.reason) showCommand('cli');
  $('results').hidden = false;
}

async function load(input) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  const signal = controller.signal;
  const timeout = setTimeout(() => controller.abort(), 15000);
  current = undefined;
  fileCheck++;
  copies++;
  $('clipboard').replaceChildren();
  $('results').hidden = true;
  $('notice').className = '';
  $('notice').textContent = input
    ? 'Looking up the public release on GitHub…'
    : 'Opening the recorded example…';
  $('lookup').setAttribute('aria-busy', 'true');
  try {
    let report;
    if (input) {
      report = await lookup(input, signal);
    } else {
      report = await (await fetch('./report.json', { signal })).json();
      if (
        !report.ok ||
        report.repo !== 'sonnypyo/caniglass' ||
        report.tag !== 'v2.0.0' ||
        !report.files.length ||
        !report.manifest?.verified ||
        !['npm', 'python'].every((runtime) =>
          report.runs.some((r) => r.runtime === runtime && r.result === 'passed'),
        )
      ) {
        throw Error('Recorded report unavailable. Try the live example.');
      }
    }
    if (request !== controller) return;
    $('scenario').value = 'real';
    render(report, input ? 'live' : 'real');
    if (input || location.hash.startsWith('#release=')) {
      history.replaceState(null, '', input ? sharedURL() : location.pathname);
    }
    $('notice').textContent = '';
  } catch (error) {
    if (request !== controller) return;
    $('notice').className = 'error';
    $('notice').textContent = signal.aborted
      ? 'The request timed out. Try again or open the recorded example.'
      : error instanceof TypeError || error instanceof SyntaxError
        ? 'Cannot load the release. Check your connection or try another example.'
        : error.message;
  } finally {
    clearTimeout(timeout);
    if (request === controller) $('lookup').removeAttribute('aria-busy');
  }
}

async function copy(text, success) {
  const id = ++copies;
  const notice = $('clipboard');
  try {
    await navigator.clipboard.writeText(text);
    if (id !== copies) return;
    notice.textContent = success;
    setTimeout(() => {
      if (id === copies) notice.replaceChildren();
    }, 2600);
  } catch {
    if (id !== copies) return;
    const field = element('textarea', '');
    field.readOnly = true;
    field.setAttribute('aria-label', 'Text to copy manually');
    field.value = text;
    const close = element('button', 'Close');
    close.onclick = () => notice.replaceChildren();
    notice.replaceChildren('Select and copy manually', field, close);
    field.select();
  }
}

$('lookup').onsubmit = (e) => {
  e.preventDefault();
  const input = $('repo').value.trim();
  if (input) load(input);
  else $('repo').focus();
};
$('try').onclick = () => {
  $('repo').value = example;
  load(example);
};
$('demo').onclick = () => {
  $('repo').value = '';
  load();
};
$('scenario').onchange = () => {
  if (current) render(current.report, $('scenario').value);
};
$('local').onchange = async (e) => {
  const file = e.target.files[0];
  const id = ++fileCheck;
  const out = $('out');
  out.className = '';
  if (!file || !current) {
    out.textContent = '';
    return;
  }
  out.textContent = 'Checking…';
  try {
    const result = await compareFile(current.report, file);
    if (id !== fileCheck) return;
    out.textContent = result;
    out.className = 'match';
  } catch (error) {
    if (id !== fileCheck) return;
    out.textContent =
      error instanceof TypeError
        ? 'File check unavailable. Use HTTPS or localhost.'
        : error.message;
    out.className = 'error';
  }
};
$('cli').onclick = () => showCommand('cli');
$('workflow').onclick = () => showCommand('workflow');
$('copy').onclick = () => copy($('command').textContent, 'Copied to clipboard');
function sharedURL() {
  const { repo, tag } = current.report;
  return location.origin + location.pathname + '#release=' + repo + '@' + tag;
}
$('share').onclick = () => copy(sharedURL(), 'Link copied · public release only');
$('markdown').onclick = () =>
  copy(`[Check the download for ${current.report.tag}](${sharedURL()})`, 'Markdown link copied');

function start() {
  const input = location.hash.startsWith('#release=') ? location.hash.slice(9) : '';
  $('repo').value = input;
  load(input);
}
window.addEventListener('hashchange', start);
start();
