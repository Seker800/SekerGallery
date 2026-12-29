import { IconActivity, IconX } from '@tabler/icons-react';
import { useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { LibraryUploadQueue } from '../../lib/library-upload-queue';
import type { EagleOperationChanges } from './eagle-operation-changes';
import { t } from '../../i18n';
import styles from './EagleTaskCenter.module.css';

export function LibraryTaskButton({
  queue,
  operations,
  children,
}: {
  queue: LibraryUploadQueue;
  operations: EagleOperationChanges;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const uploading = useSyncExternalStore(queue.subscribe, () => queue.getPendingCount() > 0);
  const working = useSyncExternalStore(operations.subscribe, operations.hasPending);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        type="button"
        className={styles.trigger}
        ref={trigger}
        aria-label={t('查看任务进度')}
        title={t('查看任务进度')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const panel = dialog.current!;
          panel.style.top = Math.max(8, Math.min(window.innerHeight - 360, rect.bottom + 8)) + 'px';
          panel.style.right =
            Math.max(8, Math.min(window.innerWidth - 444, window.innerWidth - rect.right)) + 'px';
          setOpen(true);
          panel.showModal();
        }}
      >
        <IconActivity size={18} />
        {(uploading || working) && <i />}
      </button>
      <dialog
        ref={dialog}
        className={styles.popover}
        aria-label={t('查看任务进度')}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <button
          type="button"
          className={styles.close}
          aria-label={t('关闭')}
          onClick={() => dialog.current?.close()}
        >
          <IconX size={16} />
        </button>
        {open && children}
      </dialog>
    </>
  );
}
