import { useEffect, useRef } from 'react';

export interface UseBackNavigationOptions {
  isOpen: boolean;
  onClose: () => void;
  modalKey?: string;
}

/**
 * Traps the device or browser back button when a modal/drawer is open,
 * closing the overlay instead of navigating away or exiting the PWA.
 */
export function useBackNavigation({ isOpen, onClose, modalKey = 'modal' }: UseBackNavigationOptions) {
  const onCloseRef = useRef(onClose);
  const isPoppedByBackButtonRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;

    isPoppedByBackButtonRef.current = false;
    const stateKey = `rt_${modalKey}_${Date.now()}_${Math.random()}`;

    try {
      window.history.pushState({ modalOpen: true, modalKey, stateKey }, '');
    } catch {
      // ignore history restrictions in embedded frames
    }

    const handlePopState = () => {
      // Triggered by device/hardware/browser back navigation
      isPoppedByBackButtonRef.current = true;
      onCloseRef.current();
    };

    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('popstate', handlePopState);
      // If modal was closed via on-screen UI (Cancel / X / backdrop) rather than back button,
      // revert the pushed history entry so the history stack remains clean.
      if (!isPoppedByBackButtonRef.current) {
        if (window.history.state?.stateKey === stateKey) {
          try {
            window.history.back();
          } catch {
            // ignore
          }
        }
      }
    };
  }, [isOpen, modalKey]);
}
