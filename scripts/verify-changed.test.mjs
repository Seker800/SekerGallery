import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { changedFiles, verificationPlan } from './verify-changed.mjs';

const plan = (files) => verificationPlan(files).map((step) => step.join(' '));
test('library dependencies propagate to every declared consumer but not unrelated applications', () => {
  const tasks = plan(['packages/library-core/src/index.ts']);
  for (const name of [
    'api',
    'worker',
    'web',
    'desktop',
    'library-persistence',
    'photo-render-core',
  ])
    assert.ok(tasks.includes('run test --workspace @sekereagle/' + name), name);
  assert.ok(!tasks.some((task) => task.includes('android')));
  assert.equal(new Set(tasks).size, tasks.length);
});
test('a web-only change builds dependencies first and verifies only web', () => {
  const tasks = plan(['apps/web/src/App.tsx']);
  assert.ok(tasks.indexOf('run db:guard') === 1);
  assert.ok(tasks.includes('run architecture:check'));
  assert.ok(tasks.includes('run build --workspace @sekereagle/contracts'));
  assert.ok(
    tasks.indexOf('run build --workspace @sekereagle/library-core') <
      tasks.indexOf('run build --workspace @sekereagle/web'),
  );
  assert.deepEqual(
    tasks.filter((task) => task.startsWith('run test')),
    ['run test --workspace @sekereagle/web'],
  );
});
test('unknown paths trigger full checks, docs alone do not trigger a build', () => {
  assert.deepEqual(plan(['docs/architecture.md']), []);
  for (const file of [
    'package-lock.json',
    'apps/removed/src/index.ts',
    'scripts/testing/runtime.mjs',
  ]) {
    const tasks = plan([file, 'apps/web/src/App.tsx']);
    for (const step of ['lint', 'typecheck', 'test', 'build'])
      assert.ok(tasks.includes('run ' + step));
  }
});
test('tracks deletions, both sides of a rename, committed and untracked work with spaces', (t) => {
  const before = process.cwd();
  const gitEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => key.startsWith('GIT_')),
  );
  for (const key of Object.keys(gitEnv)) delete process.env[key];
  const dir = mkdtempSync(join(tmpdir(), 'verify-changed-'));
  t.after(() => {
    process.chdir(before);
    Object.assign(process.env, gitEnv);
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=fixture',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { stdio: 'pipe' },
    );
  git('init', '-q');
  writeFileSync('old file', 'first');
  git('add', 'old file');
  git('commit', '-qm', 'base');
  writeFileSync('committed', 'second');
  git('add', 'committed');
  git('commit', '-qm', 'next');
  renameSync('old file', 'new file');
  git('add', '-A');
  writeFileSync('extra', 'untracked');
  assert.deepEqual(changedFiles(), ['extra', 'new file', 'old file']);
  assert.deepEqual(changedFiles('HEAD^'), ['committed', 'extra', 'new file', 'old file']);
  assert.throws(() => changedFiles('--help'));
});
