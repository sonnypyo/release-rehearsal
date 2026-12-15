const $ = (id) => document.getElementById(id);
function element(tag, text, cls = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function render(report) {
  const mode = $('scenario').value;
  const corrupt = mode === 'hash';
  const real = mode === 'real';
  document.body.classList.toggle('fail', !real);
  $('source').textContent = real
    ? 'RECORDED  /  ' + report.checkedAt.slice(0, 16).replace('T', ' ') + ' UTC'
    : 'SIMULATED FAILURE';
  $('status').textContent = real
    ? 'All checks passed'
    : corrupt
      ? 'Checksum mismatch'
      : 'First run failed';
  $('detail').textContent = real
    ? 'Both packages returned 3 matches for display and microphone access.'
    : corrupt
      ? 'The wheel differs from its published SHA-256. Stop before installation and verify the build.'
      : 'The Python check expected 3 matches and got 0. Check the packaged dataset and the API response.';
  $('sign').setAttribute('d', real ? 'M175 97l6 6 10-11' : 'M177 92l12 12m0-12l-12 12');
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
  $('files').replaceChildren(
    ...report.files.map((file) => {
      const bad = corrupt && file.name.endsWith('.whl');
      const row = element('details', '', bad ? 'fail' : 'pass');
      const summary = element('summary', '');
      summary.append(element('span', file.name));
      summary.append(
        element('span', file.bytes.toLocaleString('en') + ' B', 'meta'),
        element('span', bad ? 'Mismatch' : 'Verified', 'badge'),
      );
      const info = element('div', '');
      const link = element('a', 'Download original ↗');
      link.href = `https://github.com/${report.repo}/releases/download/${report.tag}/${file.name}`;
      info.append(element('code', file.source + ' · ' + file.sha256), link);
      row.append(summary, info);
      return row;
    }),
  );
}

async function compare(report, file) {
  if (!file) return '';
  const match = report.files.find((f) => f.name === file.name);
  if (!match) return 'No asset with that filename in this release.';
  if (match.bytes !== file.size) return 'Size mismatch. Do not install this file.';
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const hex = [...new Uint8Array(digest)].map((v) => v.toString(16).padStart(2, '0')).join('');
  return hex === match.sha256
    ? 'Verified against the recorded release · ' + file.name
    : 'SHA-256 mismatch. Do not install this file.';
}

try {
  const report = await (await fetch('./report.json')).json();
  if (
    !report.ok ||
    report.repo !== 'sonnypyo/caniglass' ||
    report.tag !== 'v2.0.0' ||
    !report.files.length ||
    !['npm', 'python'].every((runtime) =>
      report.runs.some((run) => run.runtime === runtime && run.result === 'passed'),
    )
  ) {
    throw Error('Expected the successful reference run');
  }
  render(report);
  $('scenario').onchange = () => render(report);
  $('local').onchange = async (event) => {
    $('out').textContent = await compare(report, event.target.files[0]).catch(
      () => 'File check unavailable. Use HTTPS or localhost.',
    );
  };
} catch {
  $('status').textContent = 'Report unavailable';
  $('detail').textContent = 'Reload this page over HTTPS or a local web server.';
  $('scenario').disabled = $('local').disabled = true;
}
