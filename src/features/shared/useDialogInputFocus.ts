import { useCallback, useRef } from 'react';

/** MUI's focus trap can claim focus after a field mounts. Respect any focus the user has already moved. */
export function useDialogInputFocus() {
  const inputRef = useRef<HTMLInputElement>(null);
  const onEntered = useCallback(() => {
    const input = inputRef.current;
    if (input && input.ownerDocument.activeElement === input.closest('[role="dialog"]')) input.focus();
  }, []);

  return { inputRef, onEntered };
}
