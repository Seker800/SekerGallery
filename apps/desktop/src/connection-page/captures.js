const bridge = window.sekerDesktop;
const captures = document.querySelector('#captures');
const status = document.querySelector('#status');
const preview = document.querySelector('#preview');
const media = document.querySelector('#media');
const english = !window.navigator.language.toLowerCase().startsWith('zh');
const message = (zh, en) => (english ? en : zh);
const title = message('临时', 'Temporary');
document.documentElement.lang = english ? 'en' : 'zh-CN';
document.title = title;
document.querySelector('#heading').textContent = title;
document.querySelector('#close').textContent = message('关闭', 'Close');

function presentation(item) {
  const node = document.createElement(item.mimeType === 'video/mp4' ? 'video' : 'img');
  node.src = item.mediaUrl;
  node.draggable = false;
  if (item.mimeType === 'video/mp4') node.preload = 'metadata';
  else {
    node.alt = '';
    node.loading = 'lazy';
  }
  return node;
}

let request = 0;
async function refresh() {
  const current = ++request;
  try {
    const items = await bridge.listLocalCaptures();
    if (current !== request) return;
    if (preview.open && !items.some((item) => item.id === preview.dataset.captureId))
      preview.close();
    status.textContent = items.length
      ? ''
      : message('暂无本机截图或录屏。', 'No captures saved on this computer.');
    captures.replaceChildren(
      ...items.map((item) => {
        const button = document.createElement('button');
        button.className = 'capture';
        button.draggable = true;
        button.title = item.name;
        const name = document.createElement('span');
        name.textContent = item.name;
        const sync = document.createElement('small');
        if (item.localOnly) sync.textContent = message('仅本机', 'On this computer only');
        else if (item.failed) sync.textContent = message('待重试', 'Waiting to retry');
        button.append(presentation(item), name, sync);
        button.addEventListener('dragstart', (event) => {
          event.preventDefault();
          bridge.dragLocalCapture(item.id);
        });
        button.addEventListener('click', () => {
          const node = presentation(item);
          if (item.mimeType === 'video/mp4') node.controls = true;
          media.replaceChildren(node);
          preview.dataset.captureId = item.id;
          preview.showModal();
        });
        const tile = document.createElement('div');
        tile.className = 'tile';
        tile.append(button);
        if (item.assetId || item.localOnly) {
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.textContent = message('移除本机文件', 'Remove local file');
          remove.addEventListener('click', () => {
            void bridge.removeLocalCaptureCopy(item.id).catch(() => {
              status.textContent = message(
                '无法移除本机文件。',
                'Could not remove the local file.',
              );
            });
          });
          tile.append(remove);
        }
        return tile;
      }),
    );
  } catch {
    if (current === request)
      status.textContent = message('无法读取本机截图。', 'Could not read local captures.');
  }
}
preview.addEventListener('close', () => media.replaceChildren());
bridge.onLocalCapturesChanged(() => void refresh());
void refresh();
