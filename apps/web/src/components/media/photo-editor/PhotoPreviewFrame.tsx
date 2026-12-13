import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { t } from '../../../i18n';
import styles from './PhotoEditor.module.css';

const fit = { zoom: 1, x: 0, y: 0 };

// Keep the fitted rectangle covered and the same image point centred across resizes.
function bounded(zoom: number, x: number, y: number) {
  const limit = (zoom - 1) / 2;
  const clamp = (offset: number) => Math.min(limit, Math.max(-limit, offset));
  return { zoom, x: clamp(x), y: clamp(y) };
}

export function PhotoPreviewFrame({
  width,
  height,
  cropping,
  enabled,
  children,
}: {
  width: number;
  height: number;
  cropping: boolean;
  enabled: boolean;
  children: ReactNode;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const [view, setView] = useState(fit);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  useEffect(() => {
    const area = viewport.current;
    if (!area || !enabled) return;
    function wheel(event: WheelEvent) {
      if (!event.deltaY) return;
      event.preventDefault();
      if (drag.current || event.buttons) return;
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      const factor = Math.exp(-event.deltaY * unit * 0.002);
      const x = (event.clientX - rect.left - rect.width / 2) / width;
      const y = (event.clientY - rect.top - rect.height / 2) / height;
      setView((previous) => {
        // Stop once a single fitted CSS pixel fills the shorter viewport axis.
        const zoom = Math.max(
          1,
          Math.min(previous.zoom * factor, Math.min(rect.width, rect.height)),
        );
        if (zoom === previous.zoom) return previous;
        const ratio = zoom / previous.zoom;
        return bounded(zoom, x + (previous.x - x) * ratio, y + (previous.y - y) * ratio);
      });
    }
    area.addEventListener('wheel', wheel, { passive: false });
    return () => area.removeEventListener('wheel', wheel);
  }, [width, height, enabled]);

  function pan(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!enabled || !start || start.id !== event.pointerId) return;
    const dx = (event.clientX - start.x) / width;
    const dy = (event.clientY - start.y) / height;
    start.x = event.clientX;
    start.y = event.clientY;
    setView((previous) => bounded(previous.zoom, previous.x + dx, previous.y + dy));
  }
  function endDrag(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  const zoomed = view.zoom > 1;
  return (
    <div
      className={styles.previewViewport}
      ref={viewport}
      data-zoomed={zoomed}
      onDoubleClick={(event) => {
        if (enabled && !cropping && event.button === 0) setView(fit);
      }}
      onPointerDownCapture={(event) => {
        if (!enabled || !zoomed || drag.current || (event.button !== 0 && event.button !== 1))
          return;
        if (event.target instanceof Element && event.target.closest('[data-fit-preview]')) return;
        if (cropping && event.button === 0 && !event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={pan}
      onPointerUp={(event) => {
        pan(event);
        endDrag(event);
      }}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
    >
      <div
        className={styles.imageFrame}
        data-cropping={cropping}
        style={{
          width: width * view.zoom,
          height: height * view.zoom,
          transform: `translate(${view.x * width}px, ${view.y * height}px)`,
        }}
      >
        {children}
      </div>
      {zoomed && (
        <button
          type="button"
          data-fit-preview
          className={styles.fitPreview}
          disabled={!enabled}
          title={cropping ? t('按住 Alt 或用鼠标中键拖动查看') : t('双击图片恢复适应窗口')}
          onClick={() => setView(fit)}
        >
          {Number(view.zoom.toFixed(2))}× · {t('适应窗口')}
        </button>
      )}
    </div>
  );
}
