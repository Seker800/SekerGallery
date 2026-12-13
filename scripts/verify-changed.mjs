import console from 'node:console';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

export function changedFiles(base) {
  const commit = base
    ? git('rev-parse', '--verify', '--end-of-options', base + '^{commit}').trim()
    : 'HEAD';
  const from = base ? git('merge-base', commit, 'HEAD').trim() : commit;
  const files = [
    git('diff', '--no-renames', '--name-only', '-z', from, '--'),
    git('diff', '--cached', '--no-renames', '--name-only', '-z', 'HEAD', '--'),
    git('diff', '--no-renames', '--name-only', '-z', '--'),
    git('ls-files', '--others', '--exclude-standard', '-z'),
  ];
  return [...new Set(files.flatMap((list) => list.split('\0').filter(Boolean)))].sort();
}

function loadWorkspaces() {
  const manifest = (path) => JSON.parse(readFileSync(path + '/package.json', 'utf8'));
  return manifest('.').workspaces.flatMap((pattern) => {
    const root = pattern.replace(/\/\*$/, '');
    return readdirSync(root)
      .sort()
      .map((name) => root + '/' + name)
      .filter((path) => existsSync(path + '/package.json'))
      .map((path) => {
        const pkg = manifest(path);
        return {
          path,
          name: pkg.name,
          dependencies: Object.keys({
            ...pkg.dependencies,
            ...pkg.devDependencies,
            ...pkg.peerDependencies,
          }),
        };
      });
  });
}

export function verificationPlan(files, workspaces = loadWorkspaces()) {
  const affected = new Set();
  let full = false;
  for (const file of files) {
    if (/^(?:docs\/.*|[^/]+)\.md$/i.test(file)) continue;
    const workspace = workspaces.find((item) => file.startsWith(item.path + '/'));
    if (workspace) affected.add(workspace.name);
    else full = true;
  }
  const tasks = [];
  const run = (name, workspace) =>
    tasks.push(['run', name, ...(workspace ? ['--workspace', workspace] : [])]);
  if (!full && !affected.size) return tasks;
  run('build', '@sekereagle/config');
  run('db:guard');
  run('architecture:check');
  if (full) {
    for (const name of ['lint', 'typecheck', 'test', 'build']) run(name);
    if (affected.has('@sekereagle/android')) run('android:check');
    return tasks;
  }
  // Include transitive consumers. An imported package must be built first even
  // when it was not itself edited (a fresh checkout has no dist files).
  for (const name of affected)
    for (const workspace of workspaces)
      if (workspace.dependencies.includes(name)) affected.add(workspace.name);
  const built = new Set(['@sekereagle/config']);
  const visiting = new Set();
  const byName = new Map(workspaces.map((item) => [item.name, item]));
  function build(name) {
    if (built.has(name) || !byName.has(name)) return;
    if (visiting.has(name)) throw new Error('工作区依赖出现循环 ' + name);
    visiting.add(name);
    for (const dependency of byName.get(name).dependencies) build(dependency);
    visiting.delete(name);
    run('build', name);
    built.add(name);
  }
  const targets = workspaces.filter((item) => affected.has(item.name));
  if (affected.has('@sekereagle/android')) build('@sekereagle/library-core');
  for (const { name } of targets) build(name);
  const lintPaths = targets.map((item) => item.path).filter((path) => path !== 'apps/android');
  if (lintPaths.length) tasks.push(['run', 'lint:paths', '--', ...lintPaths]);
  for (const { name } of targets) {
    if (name === '@sekereagle/android') run('lint', name);
    run('typecheck', name);
    run('test', name);
  }
  return tasks;
}

function main(args) {
  let base,
    planOnly = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--plan') planOnly = true;
    else if (args[i] === '--base' && args[i + 1] && !args[i + 1].startsWith('-')) base = args[++i];
    else throw new Error('用法 npm run verify:changed -- [--base <commit>] [--plan]');
  }
  const files = changedFiles(base);
  const tasks = verificationPlan(files);
  console.log('变更文件', files.length, '验证步骤', tasks.length);
  if (!tasks.length)
    console.log(
      files.length ? '仅文档变更，无代码验证任务' : '没有未提交改动，可用 --base 指定比较起点',
    );
  const env = { ...process.env };
  if (!['DATABASE_URL', 'S3_ENDPOINT', 'S3_BUCKET'].some((key) => key in env)) {
    env.DATABASE_URL = 'postgresql://localhost:5432/sekereagle_test';
    env.S3_ENDPOINT = 'http://127.0.0.1:9000';
    env.S3_BUCKET = 'sekereagle-test';
  }
  for (const task of tasks) {
    console.log('npm', ...task);
    if (planOnly) continue;
    const start = performance.now();
    const result = process.env.npm_execpath
      ? spawnSync(process.execPath, [process.env.npm_execpath, ...task], { stdio: 'inherit', env })
      : spawnSync('npm', task, { stdio: 'inherit', env });
    if (result.error) throw result.error;
    console.log(task.join(' '), Math.round(performance.now() - start), 'ms');
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main(process.argv.slice(2));
