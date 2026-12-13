import { normalizeCameraMimeType } from '@sekereagle/library-core';

// DataTransfer is protected again after the event. Capture File objects synchronously.
// Some sources expose both lists for the same payload. Never enqueue both.
export function transferFiles(data: DataTransfer): File[] {
  if (data.files.length) return Array.from(data.files);
  return Array.from(data.items ?? []).flatMap((item) => {
    const file = item.kind === 'file' && item.getAsFile();
    return file ? [file] : [];
  });
}

export function pastedImages(event: ClipboardEvent): File[] {
  if (event.defaultPrevented || !event.clipboardData) return [];
  if (
    event
      .composedPath()
      .some(
        (node) =>
          node instanceof HTMLElement &&
          (node.isContentEditable ||
            node.matches(
              'input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"]',
            )),
      ) ||
    document.querySelector('dialog[open], [aria-modal="true"]')
  )
    return [];
  return transferFiles(event.clipboardData).filter((file) =>
    (normalizeCameraMimeType(file.name, file.type) ?? file.type).startsWith('image/'),
  );
}
