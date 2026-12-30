import console from 'node:console';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

// Only consume the fixed gateway format. Never retain request URLs, IDs or headers.
export async function summarize(lines) {
  const groups = new Map();
  for await (const line of lines) {
    const match =
      /^gallery_timing ([a-z-]+) (GET|HEAD|POST|PATCH|PUT|DELETE) ([1-5]\d\d) (\d+)\.(\d{3})$/.exec(
        line,
      );
    if (!match) continue;
    const [, action, method, status, seconds, fraction] = match;
    const ms = Number(seconds) * 1000 + Number(fraction);
    const key = [action, method, status].join(' ');
    let group = groups.get(key);
    if (!group) {
      group = { count: 0, totalMs: 0, over500ms: 0, over1s: 0, histogram: new Map() };
      groups.set(key, group);
    }
    group.count++;
    group.totalMs += ms;
    if (ms > 500) group.over500ms++;
    if (ms > 1000) group.over1s++;
    group.histogram.set(ms, (group.histogram.get(ms) ?? 0) + 1);
  }
  return [...groups]
    .map(([request, { histogram, ...stats }]) => {
      const sorted = [...histogram].sort(([a], [b]) => a - b);
      function percentile(p) {
        let remaining = Math.ceil(stats.count * p);
        for (const [ms, count] of sorted) if ((remaining -= count) <= 0) return ms;
      }
      return { request, ...stats, p50Ms: percentile(0.5), p95Ms: percentile(0.95) };
    })
    .sort((a, b) => b.totalMs - a.totalMs);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await summarize(createInterface({ input: process.stdin }));
  if (!report.length) {
    console.error('未找到图库计时记录，请检查时间窗和网关配置。');
    process.exitCode = 1;
  } else console.log(JSON.stringify(report, null, 2));
}
