import { useEffect, useEffectEvent, useRef, useState, type FocusEvent } from 'react';
import { usePageVisible } from '../../lib/useRefreshPolicy';

/** Only count time when the notice can be read and is not being interacted with. */
export function useLibraryNoticeTimer(durationMs: number | null, onDismiss: () => void) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const visible = usePageVisible();
  const dismiss = useEffectEvent(onDismiss);
  const remaining = useRef(durationMs);
  useEffect(() => {
    remaining.current = durationMs;
  }, [durationMs]);
  useEffect(() => {
    if (hovered || focused || !visible || remaining.current === null) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => dismiss(), remaining.current);
    return () => {
      window.clearTimeout(timer);
      if (remaining.current !== null)
        remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt));
    };
  }, [durationMs, hovered, focused, visible]);
  return {
    onMouseEnter: () => setHovered(true),
    onMouseLeave: () => setHovered(false),
    onFocus: () => setFocused(true),
    onBlur: (event: FocusEvent<HTMLElement>) => {
      if (!(
        event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)
      ))
        setFocused(false);
    },
  };
}
