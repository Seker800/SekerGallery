import console from 'node:console';
import { execFileSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = 'sekereagle-nas-staging';
const required = [
  'api',
  'operations',
  'library-reader',
  'share-renderer',
  'nas-media',
  'web',
  'gateway',
  'postgres',
  'minio',
];
const template = [
  '{{index .Config.Labels "com.docker.compose.service"}}',
  '{{.Config.Image}}',
  '{{.Image}}',
  '{{.State.Status}}',
  '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}',
  '{{.RestartCount}}',
].join('|');
// Keep both the target and the remote commands fixed. Never fetch Env, health logs or compose config.
const inventory = `ids=$(docker ps -aq --filter label=com.docker.compose.project=${project}) && test -n "$ids" && docker inspect --type container --format '${template}' $ids`;
const readiness = `docker exec ${project}-api-1 node -e 'fetch("http://127.0.0.1:3000/api/health/ready",{signal:AbortSignal.timeout(5000),redirect:"manual"}).then(r=>console.log(r.status))'`;

function read(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    }).trim();
  } catch {
    return null;
  }
}

export function collectStatus(run = read) {
  const remote = (command) =>
    run('ssh', [
      '-o',
      'BatchMode=yes',
      '-o',
      'ConnectTimeout=6',
      '-o',
      'HostName=192.168.31.175',
      '2080nas',
      command,
    ]);
  const revision = (value) => (/^[a-f0-9]{40}$/.test(value) ? value : null);
  const local = revision(run('git', ['rev-parse', 'HEAD']));
  const upstream = revision(
    run('git', ['ls-remote', '--exit-code', 'origin', 'refs/heads/main'])?.split('\t')[0],
  );
  const dirty = run('git', ['status', '--porcelain']);
  const rows = remote(inventory);
  const status = remote(readiness);
  const apiStatus = /^[1-5]\d\d$/.test(status) ? Number(status) : null;
  const issues = [];
  const services = [];
  if (!rows) issues.push('无法读取图库容器清单');
  for (const row of rows ? rows.split('\n') : []) {
    const [name, image, id, state, health, restarts, ...extra] = row.split('|');
    if (!required.includes(name)) continue;
    if (
      extra.length ||
      !/^[a-zA-Z0-9_.:/@-]+$/.test(image) ||
      !/^sha256:[a-f0-9]{64}$/.test(id) ||
      !/^(created|restarting|running|removing|paused|exited|dead)$/.test(state) ||
      !/^(none|healthy|starting|unhealthy)$/.test(health) ||
      !/^\d+$/.test(restarts)
    ) {
      issues.push(name + ' 容器信息不完整');
      continue;
    }
    services.push({ name, image, id, state, health, restarts: Number(restarts) });
    if (state !== 'running' || !['healthy', 'none'].includes(health)) issues.push(name + ' 未就绪');
  }
  if (rows)
    for (const name of required) {
      const count = services.filter((item) => item.name === name).length;
      if (count !== 1) issues.push(name + (count ? ' 存在多个实例，请核实' : ' 缺失'));
    }
  if (apiStatus !== 200) issues.push('API 就绪检查失败');
  if (!local || !upstream || dirty === null) issues.push('Git 版本核验不完整');
  services.sort((a, b) => a.name.localeCompare(b.name));
  return {
    checkedAt: new Date().toISOString(),
    local,
    dirty: dirty === null ? null : Boolean(dirty),
    originMain: upstream,
    apiStatus,
    services,
    issues,
  };
}

export function saveStatus(report, directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const data = JSON.stringify(report, null, 2) + '\n';
  const name = report.checkedAt.replaceAll(':', '-') + '-' + process.pid;
  const file = resolve(directory, name + '.json');
  writeFileSync(file, data, { flag: 'wx', mode: 0o600 });
  const temp = file + '.tmp';
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
  renameSync(temp, resolve(directory, 'latest.json'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = collectStatus();
  saveStatus(report, '.local/runtime-status');
  if (process.argv.includes('--json')) console.log(JSON.stringify(report));
  else {
    console.log(
      report.checkedAt,
      '本地',
      report.local?.slice(0, 12) ?? '未知',
      report.dirty ? '有未提交改动' : '',
      'origin/main',
      report.originMain?.slice(0, 12) ?? '未知',
      'API',
      report.apiStatus ?? '未知',
    );
    console.table(report.services.map(({ id, ...item }) => ({ ...item, id: id.slice(7, 19) })));
    console.log('本机报告 .local/runtime-status/latest.json');
    for (const issue of report.issues) console.error(issue);
  }
  if (report.issues.length) process.exitCode = 1;
}
