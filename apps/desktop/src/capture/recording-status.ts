export {};

declare global {
  interface Window {
    recordingStatus: {
      stop(): void;
      onStart(listener: () => void): void;
      onStopping(listener: () => void): void;
    };
  }
}

const query = new URLSearchParams(location.search);
if (query.get('mode') === 'outline') {
  const outline = document.getElementById('outline')!;
  const edges = new Set(query.get('edges')?.split(','));
  for (const side of ['top', 'right', 'bottom', 'left']) {
    outline.style.setProperty(side, `${Number(query.get(side))}px`);
    if (!edges.has(side)) outline.style.setProperty(`border-${side}-width`, '0');
  }
  outline.hidden = false;
} else {
  const english = query.get('lang') === 'en';
  const status = document.getElementById('status')!;
  const timer = document.getElementById('timer')!;
  const stop = document.getElementById('stop') as HTMLButtonElement;
  if (english) document.documentElement.lang = 'en';
  status.textContent = english ? 'Recording' : '录屏中';
  stop.textContent = english ? 'Stop & Save' : '停止并保存';
  document.getElementById('controls')!.hidden = false;

  let clock: ReturnType<typeof setInterval> | undefined;
  window.recordingStatus.onStart(() => {
    const started = performance.now();
    clock = setInterval(() => {
      const seconds = Math.floor((performance.now() - started) / 1000);
      timer.textContent = [Math.floor(seconds / 60), seconds % 60]
        .map((value) => String(value).padStart(2, '0'))
        .join(':');
    }, 1000);
  });
  window.recordingStatus.onStopping(() => {
    clearInterval(clock);
    stop.disabled = true;
    stop.textContent = english ? 'Saving…' : '正在保存…';
  });
  stop.addEventListener('click', () => window.recordingStatus.stop(), { once: true });
}
