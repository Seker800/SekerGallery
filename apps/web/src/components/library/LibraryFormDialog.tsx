import { useLayoutEffect, useRef, type ReactNode } from 'react';
import styles from './LibraryFormDialog.module.css';

/** Keep form controls inside the native modal layer, including when launched from another dialog. */
export function LibraryFormDialog({
  label,
  descriptionId,
  children,
  onClose,
  dismissOnBackdrop = true,
}: {
  label: string;
  descriptionId?: string;
  children: ReactNode;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement;
    if (element.showModal) element.showModal();
    else element.setAttribute('open', '');
    element.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => {
      element.close?.();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      className={styles.modal}
      ref={dialog}
      aria-modal="true"
      aria-label={label}
      aria-describedby={descriptionId}
      onClick={(event) => {
        if (dismissOnBackdrop && event.target === event.currentTarget) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      {children}
    </dialog>
  );
}
