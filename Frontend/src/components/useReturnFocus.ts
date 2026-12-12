import { useCallback, useRef } from "react";

interface ReturnFocusHandlers {
  onOpenAutoFocus: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

export const useReturnFocus = (): ReturnFocusHandlers => {
  const previous = useRef<HTMLElement | null>(null);

  const onOpenAutoFocus = useCallback(() => {
    previous.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);

  const onCloseAutoFocus = useCallback((event: Event) => {
    event.preventDefault();
    previous.current?.focus();
    previous.current = null;
  }, []);

  return { onOpenAutoFocus, onCloseAutoFocus };
};
