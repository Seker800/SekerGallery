import { useEffect, useEffectEvent } from 'react';
import type { EagleSelectionGesture } from './eagle-selection';

interface LibraryShortcuts {
  enabled: boolean;
  readOnly: boolean;
  hasSelection: boolean;
  selectionMode: boolean;
  menuOpen: boolean;
  closeMenu(): void;
  clearSelection(): void;
  showHelp(): void;
  selectAll(): void;
  selectAsset(id: string, gesture: EagleSelectionGesture): void;
  preview(): void;
  trash(): void;
  tag(): void;
  favorite(): void;
  rate(value: number | null): void;
}

// Masonry rows need spatial navigation. Only measure the mounted cards.
function adjacentCard(key: string) {
  const cards = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button[data-asset-id]:enabled'),
  );
  const current = document.activeElement?.closest<HTMLButtonElement>('[data-asset-id]');
  if (!current) return cards[0];
  const rect = current.getBoundingClientRect();
  const horizontal = key === 'ArrowRight' || key === 'ArrowLeft';
  const direction = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
  let best: HTMLButtonElement | undefined;
  let bestScore = Infinity;
  for (const card of cards) {
    if (card === current) continue;
    const candidate = card.getBoundingClientRect();
    const dx = candidate.left + candidate.width / 2 - (rect.left + rect.width / 2);
    const dy = candidate.top + candidate.height / 2 - (rect.top + rect.height / 2);
    const distance = direction * (horizontal ? dx : dy);
    if (distance <= 0) continue;
    const score = distance + 2 * Math.abs(horizontal ? dy : dx);
    if (score < bestScore) {
      best = card;
      bestScore = score;
    }
  }
  return best ?? cards[cards.indexOf(current) + direction];
}

export function useLibraryShortcuts(actions: LibraryShortcuts) {
  const handle = useEffectEvent((event: KeyboardEvent) => {
    if (
      !actions.enabled ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.altKey
    )
      return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return;
    const key = event.key.toLowerCase();
    const command = event.metaKey || event.ctrlKey;
    if (command && (key !== 'a' || event.shiftKey)) return;
    // Native cancel, viewer navigation and filter menus own the whole key event.
    if (document.querySelector('dialog[open], [aria-modal="true"], [role="alertdialog"]')) return;
    if (actions.menuOpen) {
      if (key === 'escape') actions.closeMenu();
      return;
    }
    if (document.querySelector('[role="menu"], [role="dialog"]')) return;
    if (command) {
      event.preventDefault();
      if (!event.repeat) actions.selectAll();
      return;
    }
    if (key === 'escape') {
      if (!actions.hasSelection && !actions.selectionMode) return;
      event.preventDefault();
      actions.clearSelection();
      return;
    }
    if (key === '?' || (key === '/' && event.shiftKey)) {
      event.preventDefault();
      actions.showHelp();
      return;
    }
    if (target?.closest('[role="slider"], [role="treeitem"]')) return;
    if (
      target?.closest('button:not([data-asset-id]), a, summary') &&
      (!target.closest('[role="toolbar"]') || key === ' ' || event.key.startsWith('Arrow'))
    )
      return;
    if (event.key.startsWith('Arrow')) {
      event.preventDefault();
      const next = adjacentCard(event.key);
      next?.focus();
      if (next?.dataset.assetId && (!actions.selectionMode || event.shiftKey))
        actions.selectAsset(next.dataset.assetId, event.shiftKey ? 'range' : 'single');
      return;
    }
    if (!actions.hasSelection || event.repeat || event.shiftKey) return;
    if (key === ' ') {
      event.preventDefault();
      actions.preview();
      return;
    }
    if (actions.readOnly) return;
    if (key === 'delete' || key === 'backspace') {
      event.preventDefault();
      actions.trash();
    } else if (key === 't') {
      event.preventDefault();
      actions.tag();
    } else if (key === 'f') {
      event.preventDefault();
      actions.favorite();
    } else if (/^[0-5]$/u.test(key)) {
      event.preventDefault();
      actions.rate(Number(key) || null);
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, []);
}
