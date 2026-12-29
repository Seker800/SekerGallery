import {
  buildServerCandidates,
  normalizePublicServerUrl,
  normalizeServerUrl,
} from './connection-config.js';

import { modifiers } from './capture-interaction.js';

const modifier = document.querySelector('#modifier');
const shortcutStatus = document.querySelector('#shortcutStatus');
const detect = document.querySelector('#detect');
for (const [key, label] of Object.entries(modifiers))
  modifier.add(new window.Option(label + ' + 右键', key));
const { captureModifier } = await chrome.storage.local.get({ captureModifier: 'altKey' });
modifier.value = Object.hasOwn(modifiers, captureModifier) ? captureModifier : 'altKey';
modifier.disabled = false;
modifier.addEventListener('change', () => void saveModifier(modifier.value));
detect.addEventListener('contextmenu', (event) => event.preventDefault());
detect.addEventListener('mousedown', (event) => {
  if (event.button !== 2 || modifier.disabled) return;
  event.preventDefault();
  const keys = Object.keys(modifiers).filter((key) => event[key]);
  if (keys.length !== 1) {
    shortcutStatus.textContent = '请只按住一个修饰键，再点击鼠标右键。';
    return;
  }
  void saveModifier(keys[0]);
});
async function saveModifier(key) {
  modifier.disabled = true;
  try {
    await chrome.storage.local.set({ captureModifier: key });
    modifier.value = key;
    shortcutStatus.textContent = '已保存 · ' + modifiers[key] + ' + 右键';
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(
      tabs.map((tab) =>
        chrome.tabs.sendMessage(tab.id, { type: 'shortcut:changed', modifier: key }),
      ),
    );
  } catch {
    shortcutStatus.textContent = '快捷键设置失败，请刷新后重试。';
  } finally {
    modifier.disabled = false;
  }
}

const form = document.querySelector('form');
const connectionMode = document.querySelector('#connectionMode');
const localServerUrl = document.querySelector('#localServerUrl');
const allowInsecureLocalHttp = document.querySelector('#allowInsecureLocalHttp');
const publicServerUrl = document.querySelector('#publicServerUrl');
const allowInsecurePublicHttp = document.querySelector('#allowInsecurePublicHttp');
const pat = document.querySelector('#pat');
const concurrency = document.querySelector('#concurrency');
const status = document.querySelector('#status');

const saved = await chrome.storage.local.get({
  connectionMode: 'auto',
  localServerUrl: '',
  allowInsecureLocalHttp: false,
  publicServerUrl: '',
  allowInsecurePublicHttp: false,
  serverUrl: 'http://localhost:8180',
  concurrency: 3,
});
connectionMode.value = saved.connectionMode;
localServerUrl.value = saved.localServerUrl || saved.serverUrl;
allowInsecureLocalHttp.checked = saved.allowInsecureLocalHttp;
publicServerUrl.value = saved.publicServerUrl;
allowInsecurePublicHttp.checked = saved.allowInsecurePublicHttp;
concurrency.value = String(saved.concurrency);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = '';
  try {
    const nextConfig = {
      connectionMode: connectionMode.value,
      localServerUrl: localServerUrl.value.trim()
        ? normalizeServerUrl(localServerUrl.value, {
            allowRemoteHttp: allowInsecureLocalHttp.checked,
          })
        : '',
      allowInsecureLocalHttp: allowInsecureLocalHttp.checked,
      publicServerUrl: publicServerUrl.value.trim()
        ? normalizePublicServerUrl(publicServerUrl.value, {
            allowInsecureHttp: allowInsecurePublicHttp.checked,
          })
        : '',
      allowInsecurePublicHttp: allowInsecurePublicHttp.checked,
    };
    buildServerCandidates(nextConfig);
    const existing = await chrome.storage.local.get({ pat: '' });
    const nextPat = pat.value.trim() || existing.pat;
    if (!nextPat.startsWith('sea_pat_')) throw new Error('请输入具有 capture:write 权限的 PAT。');
    await chrome.storage.local.set({
      ...nextConfig,
      pat: nextPat,
      concurrency: Math.min(6, Math.max(1, Number(concurrency.value) || 3)),
    });
    await chrome.storage.local.remove('serverUrl');
    pat.value = '';
    pat.placeholder = '已保存；留空表示不更换';
    status.textContent = '配置已保存，队列正在继续。';
    await chrome.runtime.sendMessage({ type: 'config:changed' });
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : '保存失败。';
  }
});
