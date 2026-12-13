import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectStatus, saveStatus } from './runtime-status.mjs';

const names = [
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
const containers = names.map((name) =>
  [name, 'image:v1', 'sha256:' + '1'.repeat(64), 'running', 'healthy', 0].join('|'),
);
function simulate(rows, api = '200') {
  return collectStatus((command, args) => {
    if (command === 'git')
      return args[0] === 'status'
        ? ''
        : args[0] === 'ls-remote'
          ? 'b'.repeat(40) + '\trefs/heads/main'
          : 'a'.repeat(40);
    assert.equal(command, 'ssh');
    assert.equal(args.at(-2), '2080nas');
    assert.doesNotMatch(args.at(-1), /\.Env|docker compose|\.Log/);
    return args.at(-1).includes('docker inspect') ? rows : api;
  });
}

test('distinguishes origin, local revision, running images and one-shot migrations', () => {
  const report = simulate([...containers, 'migrate|ignored'].join('\n'));
  assert.deepEqual(report.issues, []);
  assert.equal(report.services.length, 9);
  assert.notEqual(report.originMain, report.local);
  assert.equal(report.services[0].id, 'sha256:' + '1'.repeat(64));
});

test('missing, duplicate, stopped or malformed services and failed probes cannot pass', () => {
  for (const rows of [
    null,
    containers.slice(1).join('\n'),
    [...containers, containers[0]].join('\n'),
    containers.join('\n').replace('running', 'exited'),
    containers.join('\n').replace('healthy', 'unhealthy'),
    containers.join('\n').replace('image:v1', 'unexpected|sensitive'),
  ]) {
    const report = simulate(rows);
    assert.ok(report.issues.length);
    assert.doesNotMatch(JSON.stringify(report), /sensitive/);
  }
  assert.ok(simulate(containers.join('\n'), '503').issues.length);
});

test('a failed observation replaces the last summary without erasing historical evidence', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'gallery-status-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const ok = simulate(containers.join('\n'));
  saveStatus(ok, directory);
  const failed = { ...simulate(null), checkedAt: '2030-01-01T00:00:00.000Z' };
  saveStatus(failed, directory);
  assert.deepEqual(JSON.parse(readFileSync(join(directory, 'latest.json'), 'utf8')), failed);
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        join(directory, ok.checkedAt.replaceAll(':', '-') + '-' + process.pid + '.json'),
        'utf8',
      ),
    ),
    ok,
  );
});
