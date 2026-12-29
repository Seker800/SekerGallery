import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export function useLibraryMenu(open: boolean, onClose: () => void) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    menu.current
      ?.querySelector<HTMLElement>(':is([role="menuitem"],[role="menuitemradio"]):not(:disabled)')
      ?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [open]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // A portalled confirmation is in the React tree but owns its own keyboard handling.
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === 'Tab') {
      onClose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const items = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>(
        ':is([role="menuitem"],[role="menuitemradio"]):not(:disabled)',
      ),
    );
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  }
  return { ref: menu, onKeyDown };
}
