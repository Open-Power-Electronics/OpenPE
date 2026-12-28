'use client';
import { useCallback, useLayoutEffect, useRef } from 'react';

export default function useRetiringConversationControl(active: boolean, onFocusInput: () => void) {
  const control = useRef<HTMLElement | null>(null);
  const restoreFocus = useRef(false);
  const retain = useCallback((element: HTMLElement | null) => {
    if (!element) restoreFocus.current = document.activeElement === control.current;
    control.current = element;
  }, []);
  useLayoutEffect(() => {
    if (!restoreFocus.current) return;
    restoreFocus.current = false;
    if (active && document.activeElement === document.body) onFocusInput();
  });
  return retain;
}
