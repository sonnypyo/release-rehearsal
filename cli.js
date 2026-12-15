#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { check } from './lib/release.js';

const usage =
  'release-rehearsal check owner/repo --version 2.0.0 [--format text|json|markdown] [--trusted-plan local.json]';
try {
  const { values, positionals } = parseArgs({
    options: {
      version: { type: 'string' },
      format: { type: 'string', default: 'text' },
      'trusted-plan': { type: 'string' },
      help: { type: 'boolean' },
    },
    allowPositionals: true,
  });
  if (values.help) {
    console.log(usage);
  } else {
    if (
      positionals.length !== 2 ||
      positionals[0] !== 'check' ||
      !values.version ||
      !['text', 'json', 'markdown'].includes(values.format)
    )
      throw Error(usage);
    const path = values['trusted-plan'];
    const plan = path === undefined ? undefined : JSON.parse(await readFile(path, 'utf8'));
    if (path !== undefined && !plan) throw Error('Empty trusted plan');
    const report = await check(positionals[1], values.version, plan);
    const md = values.format === 'markdown';
    if (values.format === 'json') console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`${md ? '## ' : ''}${report.ok ? 'PASS' : 'FAIL'} ${report.repo} ${report.tag}\n`);
      if (report.manifest) {
        const status = report.manifest.verified ? 'matched GitHub digest' : 'no published digest';
        console.log(`- SHA256SUMS (${status}) SHA-256 ${report.manifest.sha256}`);
      }
      for (const f of report.files) console.log(`- ${f.name} (${f.bytes} bytes) SHA-256 ${f.sha256}`);
      for (const r of report.runs) console.log(`- ${r.runtime} install and offline first run passed`);
      if (!plan) console.log('\nDownload checks only. Package code was not run.');
      if (report.error) console.log('\n' + report.error.replace(/[<>\r\n]/g, ' '));
    }
    if (!report.ok) process.exitCode = 1;
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
