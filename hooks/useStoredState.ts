import React from 'react';

// State that is also kept in the browser tab's session storage, so a choice
// such as a tab or a filter is still there after the component is closed and
// opened again. It starts at `initial` and takes the stored value once
// mounted. Anything stored has to survive JSON. Kept in 'local' storage
// instead, the choice is still there on the next visit. The third thing
// returned is whether storage has been read yet: until then the value is
// only `initial`, which is worth waiting out before fetching by it.
export default function useStoredState<T>(
  key: string,
  initial: T,
  where: 'session' | 'local' = 'session'
) {
  const [value, setValue] = React.useState<T>(initial);
  const initialRef = React.useRef(initial);
  const [ready, setReady] = React.useState(false);

  React.useEffect(() => {
    try {
      const raw = window[`${where}Storage`].getItem(key);
      // A key with nothing stored starts over, rather than keeping what
      // the last key had.
      setValue(raw !== null ? (JSON.parse(raw) as T) : initialRef.current);
    } catch {
      // Storage is unavailable or holds something unreadable.
      setValue(initialRef.current);
    }
    setReady(true);
  }, [key, where]);

  const store = React.useCallback(
    (next: T) => {
      setValue(next);
      try {
        window[`${where}Storage`].setItem(key, JSON.stringify(next));
      } catch {
        // The choice still applies for now; it just will not be remembered.
      }
    },
    [key, where]
  );

  return [value, store, ready] as const;
}
