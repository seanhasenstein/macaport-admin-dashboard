import React from 'react';

// State that is also kept in the browser tab's session storage, so a choice
// such as a tab or a filter is still there after the component is closed and
// opened again. It starts at `initial` and takes the stored value once
// mounted. Anything stored has to survive JSON.
export default function useStoredState<T>(key: string, initial: T) {
  const [value, setValue] = React.useState<T>(initial);
  const initialRef = React.useRef(initial);

  React.useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(key);
      // A key with nothing stored starts over, rather than keeping what
      // the last key had.
      setValue(raw !== null ? (JSON.parse(raw) as T) : initialRef.current);
    } catch {
      // Storage is unavailable or holds something unreadable.
      setValue(initialRef.current);
    }
  }, [key]);

  const store = React.useCallback(
    (next: T) => {
      setValue(next);
      try {
        window.sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        // The choice still applies for now; it just will not be remembered.
      }
    },
    [key]
  );

  return [value, store] as const;
}
