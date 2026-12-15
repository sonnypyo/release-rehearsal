import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const images = {
  npm: 'node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070',
  python:
    'python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64',
};

export function validatePlan(plan, { repo, tag }) {
  if (
    plan.repo !== repo ||
    plan.tag !== tag ||
    !Array.isArray(plan.probes) ||
    !plan.probes.length ||
    plan.probes.length > 8
  )
    throw Error('Plan must pin this repository and tag with 1–8 probes');
  for (const p of plan.probes) {
    const ext = p.runtime === 'npm' ? '.tgz' : '.whl';
    if (
      !Object.hasOwn(images, p.runtime) ||
      !/^[\w][\w.+-]*$/.test(p.asset) ||
      !p.asset.endsWith(ext) ||
      !/^[a-f0-9]{64}$/.test(p.sha256) ||
      !Array.isArray(p.argv) ||
      !p.argv.length ||
      !p.argv.every((a) => typeof a === 'string' && !a.includes('\0')) ||
      !p.argv[0] ||
      p.argv[0].startsWith('-')
    )
      throw Error('Invalid probe. Check runtime, asset, SHA-256 and argv');
  }
}

async function docker(args, stage, timeout = 150000) {
  try {
    await exec('docker', args, { timeout, maxBuffer: 1024 * 1024 });
  } catch (error) {
    const code = error.killed ? 'timeout' : error.code;
    throw Error(`${stage} failed (${code}). Check Docker, the selected package and the probe command.`);
  }
}

export async function runProbe({ asset, runtime, argv }, directory) {
  const volume = 'rehearsal-' + randomUUID();
  const image = images[runtime];
  const input = '/input/' + asset;
  const install =
    runtime === 'npm'
      ? [
          'npm',
          'install',
          '--prefix',
          '/tmp',
          '--ignore-scripts',
          '--no-audit',
          '--no-fund',
          '--fetch-retries=1',
          input,
        ]
      : [
          'python',
          '-m',
          'pip',
          '--isolated',
          'install',
          '--no-index',
          '--no-deps',
          '--target=/tmp/packages',
          input,
        ];
  const common = [
    'run',
    '--rm',
    '--name',
    volume,
    '--user=1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges',
    '--read-only',
    '--pids-limit=128',
    '--cpus=1',
    '--memory=512m',
    '--workdir=/tmp',
    '--env=HOME=/tmp',
    '--env=PYTHONPATH=/tmp/packages',
    '--env=PYTHONDONTWRITEBYTECODE=1',
    '--volume',
    volume + ':/tmp',
  ];
  await docker(['volume', 'create', volume], 'Creating temporary volume');
  try {
    const network = runtime === 'npm' ? 'bridge' : 'none';
    if (directory.includes(',')) throw Error('Docker mount paths cannot contain commas');
    await docker(
      [
        ...common,
        '--network',
        network,
        '--mount',
        `type=bind,source=${directory}/${asset},target=${input},readonly`,
        image,
        ...install,
      ],
      runtime + ' install',
    );
    await docker([...common, '--network=none', image, ...argv], runtime + ' first run', 30000);
  } catch (error) {
    await docker(['rm', '-f', volume], 'Removing container', 15000).catch(() => {});
    throw error;
  } finally {
    await docker(['volume', 'rm', volume], 'Removing temporary volume', 15000);
  }
}
